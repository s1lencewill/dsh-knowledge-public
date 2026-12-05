"""Streamable HTTP client for the official mineru-open-mcp parse_documents tool."""
import json
from pathlib import Path, PurePosixPath
import re

import httpx

import evidence
from mineru_adapters import Artifact, Refused, canonical, identifier, loopback, pack_artifacts, version
import mineru_results as results
import pdf_original

PROTOCOLS = ('2025-11-25','2025-06-18','2025-03-26')
MAX_RPC_BYTES = 4_000_000


def accepts(schema, kind):
    if not isinstance(schema,dict):
        return False
    if schema.get('type')==kind or isinstance(schema.get('type'),list) and kind in schema['type']:
        return True
    return any(accepts(item,kind) for item in schema.get('anyOf', []))


class Session:
    def __init__(self, client, url):
        self.client, self.url = client, url
        self.headers = {'Accept':'application/json, text/event-stream'}
        self.sequence = 0

    def request(self, method, params, *, notify=False, timeout=6):
        self.sequence += 1
        identity = self.sequence
        payload = {'jsonrpc':'2.0','method':method,'params':params}
        if not notify:
            payload['id'] = identity
        with self.client.stream('POST',self.url,headers=self.headers,json=payload,timeout=timeout) as response:
            if not response.is_success:
                raise Refused('MINERU_MCP_REQUEST_FAILED')
            if method == 'initialize':
                session_id = response.headers.get('mcp-session-id')
                if session_id:
                    if not re.fullmatch(r'[!-~]{1,256}',session_id):
                        raise Refused('MINERU_MCP_PROTOCOL')
                    self.headers['Mcp-Session-Id'] = session_id
            if notify:
                return None
            raw = bytearray()
            seen = 0
            streaming = response.headers.get('content-type','').split(';')[0].strip()=='text/event-stream'
            for part in response.iter_bytes():
                seen += len(part)
                if seen > MAX_RPC_BYTES:
                    raise Refused('MINERU_RESULT_TOO_LARGE')
                raw.extend(part)
                if streaming:
                    while boundary := re.search(rb'\r?\n\r?\n',raw):
                        frame = bytes(raw[:boundary.start()])
                        del raw[:boundary.end()]
                        fields = [line[5:].lstrip(b' ') for line in frame.splitlines() if line.startswith(b'data:')]
                        if fields:
                            value = json.loads(b'\n'.join(fields))
                            if isinstance(value,dict) and value.get('id') == identity:
                                return self.result(value,identity)
            if streaming:
                raise Refused('MINERU_MCP_PROTOCOL')
            return self.result(json.loads(raw),identity)

    @staticmethod
    def result(value, identity):
        if (not isinstance(value,dict) or value.get('jsonrpc')!='2.0' or value.get('id')!=identity
                or 'error' in value or not isinstance(value.get('result'),dict)):
            raise Refused('MINERU_MCP_PROTOCOL')
        return value['result']

    def discover(self):
        response = self.request('initialize',{'protocolVersion':PROTOCOLS[1],'capabilities':{},
                                               'clientInfo':{'name':'DSH Knowledge','version':'1.0'}})
        protocol, info = response.get('protocolVersion'), response.get('serverInfo',{})
        if protocol not in PROTOCOLS or not isinstance(info,dict) or 'mineru' not in str(info.get('name','')).lower():
            raise Refused('MINERU_MCP_PROTOCOL')
        self.headers['MCP-Protocol-Version'] = protocol
        self.request('notifications/initialized',{},notify=True)
        cursor = None
        for _ in range(5):
            listing = self.request('tools/list',{'cursor':cursor} if cursor else {})
            tools = listing.get('tools',[])
            for tool in tools:
                if isinstance(tool,dict) and tool.get('name')=='parse_documents':
                    schema = tool.get('inputSchema',{})
                    props = schema.get('properties',{}) if isinstance(schema,dict) else {}
                    sources = props.get('file_sources',{})
                    if (not accepts(sources,'array') or not accepts(sources.get('items'),'string')
                            or not accepts(props.get('output_dir'),'string') or not accepts(props.get('enable_ocr'),'boolean')
                            or set(schema.get('required',[])) - {'file_sources','output_dir','enable_ocr'}):
                        raise Refused('MINERU_MCP_SCHEMA_INCOMPATIBLE')
                    return version(info.get('version')), evidence.digest(canonical(schema))
            cursor = listing.get('nextCursor')
            if not isinstance(cursor,str) or not cursor:
                break
        raise Refused('MINERU_MCP_TOOL_MISSING')

    def close(self):
        if 'Mcp-Session-Id' in self.headers:
            try:
                self.client.delete(self.url,headers=self.headers,timeout=2)
            except httpx.HTTPError:
                pass


class OfficialMcp:
    revision = 'mineru-open-mcp-streamable-http-v1'
    submits_bytes = True
    supports_resume = False

    def __init__(self, config, transport=None):
        self.url = loopback(config.get('url'), '/mcp')
        self.mode = config.get('mode','unknown')
        if self.mode not in ('flash','precision','unknown'):
            raise Refused('MINERU_PROVIDER_CONFIG_INVALID')
        self.transport = transport

    def client(self):
        return httpx.Client(transport=self.transport, trust_env=False, follow_redirects=False)

    def probe(self):
        with self.client() as client:
            session = Session(client,self.url)
            try:
                service, schema = session.discover()
            finally:
                session.close()
        return {'adapterVersion':self.revision,'serviceVersion':service,'parserVersion':None,
                'destination':'mineru.net','transportEndpoint':self.url,'schema':schema,
                'inference':'remote','mode':self.mode,'directStart':True,
                'capabilities':{'text':'supported', **dict.fromkeys(('pages','images','regions'),
                                                                  'unavailable' if self.mode=='flash' else 'conditional')}}

    def prepare(self, item, options):
        max_pages, max_bytes = (200,32_000_000) if self.mode=='precision' else (20,10_000_000)
        if item['pages']>max_pages or item['bytes']>max_bytes:
            raise Refused('MINERU_MCP_INPUT_LIMIT')
        return {'ocr':options['ocr'],'mode':self.mode}

    def execute(self, item, options, original, state, update, stop, work):
        # Stage the authorized bytes ourselves. An MCP endpoint never receives the library path or executable.
        source = work/'document.pdf'
        source.write_bytes(original)
        output = work/'output'
        output.mkdir()
        with self.client() as client:
            session = Session(client,self.url)
            try:
                signature = session.discover()
                if list(signature)!=[item['serviceVersion'],item['schema']]:
                    raise Refused('MINERU_PROVIDER_CHANGED')
                if stop.is_set():
                    update('cancelled')
                    return None
                update('submitting',sent=True)
                value = session.request('tools/call',{'name':'parse_documents','arguments':{
                    'file_sources':[str(source)],'output_dir':str(output),'enable_ocr':options['ocr']}},timeout=90)
                if stop.is_set():
                    update('stopped-local')
                    return None
                return self.read_result(value,output,update)
            finally:
                session.close()

    def read_result(self, value, output, update):
        if value.get('isError') is True:
            raise Refused('MINERU_RESULT_INVALID')
        data = value.get('structuredContent')
        if not isinstance(data,dict):
            texts = [block.get('text') for block in value.get('content',[]) if isinstance(block,dict) and block.get('type')=='text']
            if len(texts)!=1 or not isinstance(texts[0],str):
                raise Refused('MINERU_RESULT_INVALID')
            data = json.loads(texts[0])
        if isinstance(data,dict) and set(data)=={'result'}:
            data = data['result']
        rows = data.get('results',[]) if isinstance(data,dict) else []
        if len(rows)!=1 or not isinstance(rows[0],dict) or rows[0].get('filename')!='document.pdf':
            raise Refused('MINERU_RESULT_INVALID')
        row = rows[0]
        if row.get('status')=='error':
            # An official SDK error does not always establish that the cloud rejected submission.
            update('submission-unknown',code='MINERU_PROVIDER_REFUSED')
            return None
        if row.get('status')!='success':
            raise Refused('MINERU_RESULT_INVALID')
        task_id = identifier(row.get('task_id') or row.get('batch_id'))
        if task_id:
            update('validating',taskId=task_id)
        location = row.get('extract_path')
        if location:
            path = Path(location)
            if not path.is_absolute() or not path.is_relative_to(output):
                raise Refused('MINERU_RESULT_INVALID')
            if path.is_dir() and self.mode!='flash':
                return Artifact(self.read_folder(output,path),'.zip',task_bound=True)
            suffix = path.suffix.lower()
            if suffix=='.zip' and self.mode=='flash' or suffix not in ('.zip','.md'):
                raise Refused('MINERU_RESULT_INVALID')
            raw = pdf_original.original_bytes(output,path.relative_to(output).as_posix(),maximum=results.MAX_ARCHIVE if suffix=='.zip' else results.MAX_TEXT)
            return Artifact(raw,suffix,task_bound=suffix=='.zip')
        content = row.get('content')
        if not isinstance(content,str) or row.get('truncated') is True:
            raise Refused('MINERU_RESULT_INVALID')
        return Artifact(content.encode(),'.md')

    @staticmethod
    def read_folder(output,path):
        if any(evidence.linked(p) for p in [path,*path.parents]):
            raise Refused('MINERU_RESULT_INVALID')
        parts = {}
        files = [item for item in path.iterdir() if item.name in ('full.md','markdown.md','content_list.json','structured_content.json')]
        images = path/'images'
        if images.is_dir() and not evidence.linked(images):
            files.extend(item for item in images.iterdir() if item.suffix.lower() in ('.png','.jpg','.jpeg','.webp'))
        remaining = results.MAX_EXPANDED
        for item in files[:1501]:
            raw = pdf_original.original_bytes(output,item.relative_to(output).as_posix(),maximum=min(results.MAX_MEMBER,remaining))
            remaining -= len(raw)
            parts[PurePosixPath(item.relative_to(path).as_posix()).as_posix()] = raw
        return pack_artifacts(parts)
