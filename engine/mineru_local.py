"""MinerU 4.1 V1 Tasks client. Both upload and result download stay on the configured listener."""
import json

import httpx

from mineru_adapters import Artifact, Refused, identifier, loopback, version
from mineru_results import MAX_ARCHIVE


class LocalMinerU:
    revision = 'mineru-4.1-v1-tasks'
    supports_resume = True
    submits_bytes = True

    def __init__(self, config, transport=None):
        self.url = loopback(config.get('url'), '')
        self.tier = config.get('tier', 'standard')
        if self.tier not in ('flash', 'basic', 'standard', 'advanced'):
            raise Refused('MINERU_PROVIDER_CONFIG_INVALID')
        self.inference = config.get('inference', 'unknown')
        if self.inference not in ('local', 'remote', 'unknown'):
            raise Refused('MINERU_PROVIDER_CONFIG_INVALID')
        self.transport = transport

    def client(self):
        return httpx.Client(transport=self.transport, trust_env=False, follow_redirects=False, timeout=20)

    @staticmethod
    def read(response, maximum):
        data = bytearray()
        for chunk in response.iter_bytes(chunk_size=65536):
            data.extend(chunk)
            if len(data) > maximum:
                raise Refused('MINERU_RESULT_TOO_LARGE')
        return bytes(data)

    def send(self, client, method, path, *, expected=(200,), maximum=2_000_000, **kwargs):
        with client.stream(method, self.url+path, **kwargs) as response:
            if response.status_code not in expected:
                if response.status_code < 500 and response.status_code not in (408, 429):
                    raise Refused('MINERU_PROVIDER_REFUSED')
                raise Refused('MINERU_PROVIDER_UNAVAILABLE')
            return self.read(response, maximum)

    def probe(self):
        with self.client() as client:
            try:
                spec = json.loads(self.send(client, 'GET','/openapi.json', timeout=4))
                routes = spec['paths']
                if (spec['info'].get('title')!='MinerU API' or spec['info'].get('version')!='1.0.0'
                        or not all(method in routes.get(path,{}) for path, method in (
                            ('/v1/tasks','post'),('/v1/tasks/{task_id}','get'),('/v1/tiers','get'),('/v1/health','get')))):
                    raise Refused('MINERU_PROVIDER_INCOMPATIBLE')
                with client.stream('GET',self.url+'/v1/health',timeout=4) as response:
                    health = json.loads(self.read(response,2_000_000))
                    if response.status_code==503:
                        raise Refused('MINERU_LOCAL_MODEL_UNAVAILABLE')
                    if response.status_code!=200:
                        raise Refused('MINERU_PROVIDER_UNAVAILABLE')
                service = version(health.get('version'))
                features = health.get('features',{})
                if (not service or not service.lstrip('v').startswith('4.1.')
                        or 'upload' not in features.get('sources',[]) or 'default' not in features.get('task_output_formats',[])):
                    raise Refused('MINERU_PROVIDER_INCOMPATIBLE')
                tiers = json.loads(self.send(client, 'GET','/v1/tiers', timeout=4))
                offered = next((v for v in tiers['data'] if isinstance(v,dict) and v.get('id')==self.tier),None)
                if offered is None or offered.get('ready') is False or health.get('status')!='ok':
                    raise Refused('MINERU_LOCAL_MODEL_UNAVAILABLE')
                inferred = offered.get('inference',health.get('inference'))
                inference = 'remote' if inferred == 'remote' or self.inference == 'remote' else 'unknown'
                if inferred == 'local' and self.inference != 'remote':
                    inference = 'local-reported'
            except (TypeError, ValueError, KeyError, AttributeError):
                raise Refused('MINERU_PROVIDER_INCOMPATIBLE') from None
            except Refused as error:
                if str(error)=='MINERU_PROVIDER_REFUSED':
                    raise Refused('MINERU_PROVIDER_INCOMPATIBLE') from None
                raise
        return {'adapterVersion':self.revision,'serviceVersion':service,'parserVersion':None,
                'destination':self.url,'inference':inference,'tier':self.tier,'directStart':True,
                'capabilities':{'text':'supported','pages':'conditional','images':'conditional','regions':'conditional'}}

    def prepare(self, item, options):
        return {'ocr':options['ocr'], 'tier':self.tier}

    def owned_path(self, url, expected):
        # The current V1 returns URLs with generated IDs. Do not use arbitrary response URLs/headers.
        if url != self.url+expected:
            raise Refused('MINERU_DESTINATION_INVALID')
        return expected

    @staticmethod
    def task_file(value, task=None, file=None):
        task_id = identifier(value.get('task_id'))
        rows = value.get('files')
        if not task_id or (task and task_id!=task) or not isinstance(rows,list) or len(rows)!=1 or not isinstance(rows[0],dict):
            raise Refused('MINERU_RESULT_INVALID')
        row = rows[0]
        file_id = identifier(row.get('file_id'))
        if not file_id or (file and file_id!=file) or row.get('file_name')!='document.pdf':
            raise Refused('MINERU_RESULT_INVALID')
        return task_id, file_id, row

    def execute(self, item, options, original, state, update, stop, work):
        task, file = state.get('taskId'), state.get('fileId')
        with self.client() as client:
            if not task:
                if stop.is_set():
                    update('cancelled')
                    return None
                update('submitting', sent=True)
                payload = {'files':[{'file_name':'document.pdf','bytes':len(original),'sha256sum':item['digest']}],
                           'page_range':'all','tier':self.tier,'ocr_mode':'ocr' if options['ocr'] else 'auto',
                           'output_formats':['default']}
                receipt = json.loads(self.send(client,'POST','/v1/tasks',expected=(202,),json=payload))
                task, file, row = self.task_file(receipt)
                update('processing',taskId=task,fileId=file)
                upload = row.get('upload')
                if upload and not stop.is_set():
                    path = self.owned_path(upload.get('url'),f'/v1/tasks/{task}/uploads/{file}')
                    # A local V1 server uses raw uploads on its own endpoint. Signed remote transports are out of scope.
                    update('uploading')
                    self.send(client,'PUT',path,expected=(200,201,202,204),content=original)
            for _ in range(120):
                if stop.is_set():
                    try:
                        cancelled = json.loads(self.send(client,'POST',f'/v1/tasks/{task}/cancel'))
                        self.task_file(cancelled,task,file)
                        update('cancelled-remote' if cancelled.get('status')=='canceled' else 'stopped-local')
                    except (httpx.HTTPError, Refused, ValueError, AttributeError):
                        update('stopped-local')
                    return None
                response = json.loads(self.send(client,'GET',f'/v1/tasks/{task}'))
                _, _, row = self.task_file(response,task,file)
                status = row.get('status')
                if status == 'completed':
                    if row.get('bytes') != len(original):
                        raise Refused('MINERU_RESULT_INVALID')
                    path = self.owned_path(row.get('result_url'),f'/v1/files/{file}/content')
                    data = self.send(client,'GET',path,maximum=MAX_ARCHIVE)
                    return Artifact(data,'.zip',task_bound=True,parser_version=version(row.get('parse',{}).get('parser_version')))
                if status in ('failed','canceled'):
                    update('failed' if status=='failed' else 'cancelled-remote',code='MINERU_PROVIDER_REFUSED',retryAllowed=True)
                    return None
                if status not in ('waiting-file','pending','running','uploading','processing','prepared'):
                    raise Refused('MINERU_RESULT_INVALID')
                stop.wait(1)
            update('waiting')
            return None
