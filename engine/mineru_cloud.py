"""MinerU official batch protocol and durable, per-original upload state."""
import json
import os
from pathlib import Path
import re
import threading
import time
from urllib.parse import urlsplit
import uuid

from filelock import FileLock, Timeout
import httpx

import evidence
import mineru_results
import pdf_original

ORIGIN = 'https://mineru.net/api/v4'
OPTIONS = {'model_version': 'vlm', 'enable_formula': True, 'enable_table': True, 'language': 'ch'}
# Include the client-side format revision and requested model/options. v4 does not promise a weights build ID.
REVISION = 'official-v4-vlm:' + mineru_results.VERSION
TRUSTED = {'upload': {'mineru.oss-cn-shanghai.aliyuncs.com'},
           'download': {'cdn-mineru.openxlab.org.cn', 'cdn-mineru.mineru.net', 'mineru.oss-cn-shanghai.aliyuncs.com'}}


class Refused(Exception):
    pass


def valid_token(token):
    return isinstance(token, str) and re.fullmatch(r'[\x21-\x7e]{16,2048}', token) is not None


class Official:
    def __init__(self, token, *, transport=None):
        if not valid_token(token):
            raise Refused('MINERU_TOKEN_REQUIRED')
        self.headers = {'Authorization': 'Bearer ' + token}
        self.client = httpx.Client(timeout=30, follow_redirects=False, trust_env=False, transport=transport)

    def api(self, method, suffix, payload=None):
        raw = self.get_bytes(method, ORIGIN + suffix, 1_000_000, headers=self.headers, json=payload)
        response = json.loads(raw)
        if response.get('code') in (401, 403, 'A0202', 'A0211'):
            raise Refused('MINERU_AUTHENTICATION_FAILED')
        if response.get('code') != 0 or not isinstance(response.get('data'), dict):
            raise Refused('MINERU_PROVIDER_REFUSED')
        return response['data']

    def get_bytes(self, method, url, maximum, **kwargs):
        with self.client.stream(method, url, **kwargs) as response:
            if not response.is_success:
                if url.startswith(ORIGIN + '/') and response.status_code in (401, 403):
                    raise Refused('MINERU_AUTHENTICATION_FAILED')
                if response.status_code >= 500 or response.status_code == 408:
                    # An ambiguous allocation response must not authorize another submission.
                    response.raise_for_status()
                raise Refused('MINERU_PROVIDER_REFUSED')
            result = bytearray()
            for part in response.iter_bytes(chunk_size=65536):
                if len(result) + len(part) > maximum:
                    raise Refused('MINERU_RESULT_TOO_LARGE')
                result.extend(part)
            return bytes(result)

    @staticmethod
    def checked_url(url, kind):
        parsed = urlsplit(url)
        if (parsed.scheme != 'https' or parsed.hostname not in TRUSTED[kind]
                or parsed.username or parsed.password or parsed.port not in (None, 443)):
            raise Refused('MINERU_DESTINATION_INVALID')
        return url

    def allocate(self, identity, ocr):
        data = self.api('POST', '/file-urls/batch', {**OPTIONS, 'files':[
            {'name': 'document.pdf', 'data_id': identity, 'is_ocr': ocr}]})
        batch, urls = data.get('batch_id'), data.get('file_urls')
        if not isinstance(batch, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', batch) or not isinstance(urls, list) or len(urls) != 1:
            raise Refused('MINERU_PROVIDER_RESPONSE_INVALID')
        return batch, self.checked_url(urls[0], 'upload')

    def upload(self, url, content):
        self.get_bytes('PUT', url, 65536, content=content)

    def poll(self, batch, identity):
        data = self.api('GET', '/extract-results/batch/' + batch)
        if 'batch_id' in data and data['batch_id'] != batch:
            raise Refused('MINERU_PROVIDER_RESPONSE_INVALID')
        results = data.get('extract_result')
        matching = [v for v in results if isinstance(v, dict) and v.get('data_id') == identity] if isinstance(results, list) else []
        if not matching:
            return 'waiting', None
        if len(matching) != 1:
            raise Refused('MINERU_PROVIDER_RESPONSE_INVALID')
        item = matching[0]
        if item.get('state') == 'done':
            return 'done', self.checked_url(item.get('full_zip_url'), 'download')
        return ('failed' if item.get('state') == 'failed' else 'waiting'), None

    def download(self, url):
        return self.get_bytes('GET', url, mineru_results.MAX_ARCHIVE)


class Cache:
    def __init__(self, root, provider=Official, poll_limit=24, poll_interval=4):
        self.root, self.provider = Path(root), provider
        self.poll_limit, self.poll_interval = poll_limit, poll_interval

    def token(self):
        token = os.environ.get('DSH_KNOWLEDGE_MINERU_TOKEN')
        if token:
            return token
        path = self.root.parent / 'mineru-token.txt'
        try:
            if not evidence.linked(path) and path.stat().st_size <= 2050:
                return path.read_text(encoding='utf-8-sig').strip()
        except (OSError, UnicodeError):
            pass
        return ''

    def key(self, source_hash, ocr, imported=None):
        basis = [source_hash, REVISION, OPTIONS, ocr, imported]
        return evidence.digest(json.dumps(basis, sort_keys=True).encode())

    def path(self, key, suffix):
        if not isinstance(key,str) or not re.fullmatch(r'[a-f0-9]{64}', key):
            raise Refused('MINERU_REFERENCE_INVALID')
        return self.root / (key + suffix)

    def write(self, key, suffix, data):
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.path(key, suffix)
        temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
        try:
            temporary.write_bytes(data)
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)

    def state(self, key):
        path = self.path(key,'.state.json')
        return json.loads(path.read_bytes()) if path.exists() else {'state':'not-started'}

    def update(self, key, state, **fields):
        result = {'state': state, **fields}
        self.write(key, '.state.json', json.dumps(result).encode())
        return result

    def result(self, key, source_hash):
        path = self.path(key,'.result.json')
        if not path.exists():
            return None
        result = json.loads(path.read_bytes())
        if result['source'] != source_hash:
            return None
        provenance = result.get('provenance')
        if provenance:
            suffix = provenance.get('artifactFormat')
            if suffix not in ('.md','.zip'):
                raise Refused('MINERU_RESULT_INVALID')
            raw = pdf_original.original_bytes(self.root,key+suffix,maximum=mineru_results.MAX_ARCHIVE)
            expected = evidence.digest(json.dumps(result['output'],sort_keys=True,ensure_ascii=False).encode())
            if evidence.digest(raw)!=provenance.get('artifactSHA256') or expected!=provenance.get('outputSHA256'):
                raise Refused('MINERU_RESULT_INVALID')
        return result['output']

    def save(self, key, source_hash, output, raw, suffix, provenance=None):
        self.write(key, suffix, raw)
        record = {'source':source_hash, 'output':output}
        if provenance is not None:
            record['provenance'] = {**provenance,'artifactFormat':suffix,'artifactSHA256':evidence.digest(raw),
                                    'outputSHA256':evidence.digest(json.dumps(output,sort_keys=True,ensure_ascii=False).encode())}
        self.write(key, '.result.json', json.dumps(record,ensure_ascii=False).encode())

    def run(self, key, source_hash, original, pages, ocr, stop, allow_upload):
        self.root.mkdir(parents=True, exist_ok=True)
        try:
            with FileLock(self.path(key,'.lock'), timeout=0):
                self._run(key, source_hash, original, pages, ocr, stop, allow_upload)
        except Timeout:
            return  # Existing operation owns this upload; the UI can poll the same key.

    def _run(self, key, source_hash, original, pages, ocr, stop, allow_upload):
        if self.result(key, source_hash) or stop.is_set():
            return
        current = self.state(key)
        batch = current.get('batch')
        # The only automatically resumable action after a PUT starts is polling. A crashed or timed-out
        # PUT may already have committed at MinerU even when no response was recorded locally.
        started = current.get('sent') is True and current['state'] != 'provider-failed'
        if not started and not allow_upload:
            return
        identity = key[:24]
        api = None
        try:
            api = self.provider(self.token())
            if not started:
                self.update(key,'allocating')
                batch, upload = api.allocate(identity, ocr)
                if stop.is_set():
                    self.update(key,'cancelled')
                    return
                self.update(key,'uploading',batch=batch,sent=True)
                api.upload(upload, original)
            self.update(key,'processing',batch=batch,sent=True)
            for _ in range(self.poll_limit):
                if stop.is_set():
                    self.update(key,'paused',batch=batch,sent=True)
                    return
                state, url = api.poll(batch, identity)
                if state == 'done':
                    archive = api.download(url)
                    output = mineru_results.parse(archive,'.zip',source_hash,pages,uploaded=True,ocr=ocr)
                    if stop.is_set():
                        self.update(key,'paused',batch=batch,sent=True)
                        return
                    self.save(key,source_hash,output,archive,'.zip')
                    self.update(key,'succeeded',batch=batch,sent=True)
                    return
                if state == 'failed':
                    self.update(key,'provider-failed',batch=batch,sent=True)
                    return
                stop.wait(self.poll_interval)
            self.update(key,'paused',batch=batch,sent=True)
        except (Refused, mineru_results.Refused, pdf_original.Refused, httpx.HTTPError, OSError, TypeError, ValueError):
            current = self.state(key)
            self.update(key,'paused' if current.get('sent') else 'retryable',
                        batch=current.get('batch'),sent=bool(current.get('sent')))
        finally:
            if api is not None:
                api.client.close()
