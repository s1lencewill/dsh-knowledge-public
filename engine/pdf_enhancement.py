"""Human-only enhancement operations for originals already registered in a managed library."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import threading
import time
import uuid

from pypdf import PdfReader

import evidence
import mineru_cloud
import mineru_results
import pdf_original


class Enhancement:
    def __init__(self):
        self.lock = threading.Lock()
        self.plans = {}
        self.pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix='mineru')

    @staticmethod
    def files(lib):
        result = {}
        for relative, digest in lib.get('sourceManifest', {}).items():
            if Path(relative).suffix.lower() == '.pdf':
                result[evidence.digest(relative.encode())[:24]] = (relative, digest)
        return result

    def rows(self, lib, cache, ocr):
        rows = []
        for doc, (relative, digest) in self.files(lib).items():
            path = Path(lib['sourceRoot']) / relative
            key = cache.key(digest, ocr)
            state = cache.state(key)['state']
            if cache.result(key, digest):
                state = 'succeeded'
            try:
                size = path.stat().st_size if not evidence.linked(path) else None
            except OSError:
                size = None
            rows.append({'id':doc, 'name':relative, 'bytes':size, 'state':state,
                         'applied':lib.get('pdfEnhancements', {}).get(relative) == key,
                         'enhancementApplied':relative in lib.get('pdfEnhancements', {})})
        return rows

    def checked(self, lib, ids):
        files = self.files(lib)
        if not ids or len(ids) > 8 or len(ids) != len(set(ids)) or any(i not in files for i in ids):
            raise mineru_cloud.Refused('MINERU_SELECTION_INVALID')
        return [files[i] for i in ids]

    @staticmethod
    def read_pdf(lib, item):
        relative, digest = item
        data = pdf_original.original_bytes(lib['sourceRoot'], relative, digest)
        pages = len(PdfReader(BytesIO(data)).pages)
        if not 1 <= pages <= pdf_original.PAGE_LIMIT:
            raise mineru_cloud.Refused('MINERU_SELECTION_INVALID')
        return data, pages

    def import_local(self, manager, lib, workspace, session, ids, path, ocr):
        (item,) = self.checked(lib, ids) if len(ids)==1 else (None,)
        if item is None:
            raise mineru_cloud.Refused('MINERU_SELECTION_INVALID')
        _, pages = self.read_pdf(lib, item)
        relative, digest = item
        root, archive = Path(workspace), Path(path)
        # The path is a separate human-only import input. It cannot supply an original or preview path.
        if not archive.is_absolute() or not archive.is_relative_to(root):
            raise mineru_cloud.Refused('MINERU_IMPORT_PATH')
        raw = pdf_original.original_bytes(root,archive.relative_to(root).as_posix(),maximum=mineru_results.MAX_ARCHIVE)
        suffix = archive.suffix.lower()
        cache = manager.pdf_cache
        key = cache.key(digest, ocr, evidence.digest(raw))
        output = cache.result(key, digest)
        if output is None:
            output = mineru_results.parse(raw,suffix,digest,pages,ocr=ocr)
            cache.save(key,digest,output,raw,suffix)
        return manager.preview(workspace,session,library_id=lib['id'],enhancements={relative:key})

    def plan(self, lib, cache, workspace, session, ids, ocr):
        items = self.checked(lib, ids)
        rows = []
        for item in items:
            raw, _ = self.read_pdf(lib,item)
            relative, digest = item
            key = cache.key(digest, ocr)
            state = cache.state(key)
            disposition = 'cached' if cache.result(key,digest) else 'resume' if state.get('sent') and state['state']!='provider-failed' else 'upload'
            rows.append({'name':relative, 'bytes':len(raw), 'action':disposition})
        identity = 'km-' + uuid.uuid4().hex
        stop = threading.Event()
        with self.lock:
            self.plans = {k:v for k,v in self.plans.items() if time.monotonic()-v['at']<900 or v.get('running')}
            if len(self.plans) >= 16:
                raise mineru_cloud.Refused('MINERU_BUSY')
            self.plans[identity] = {'at':time.monotonic(),'owner':(workspace,session,lib['id']),
                                    'items':items,'ocr':ocr,'stop':stop,'used':False,'running':False,
                                    'uploads':{item for item,row in zip(items,rows) if row['action']=='upload'}}
        uploads = [v for v in rows if v['action']=='upload']
        return {'planId':identity,'files':rows,'uploadCount':len(uploads),'uploadBytes':sum(v['bytes'] for v in uploads),
                'tokenConfigured':bool(cache.token())}

    def control(self, action, manager, lib, workspace, session, plan_id, consent=False, load_current=None):
        with self.lock:
            plan = self.plans.get(plan_id)
            if not plan or plan['owner'] != (workspace,session,lib['id']):
                raise mineru_cloud.Refused('MINERU_PLAN_INVALID')
            if action == 'mineruCancel':
                plan['stop'].set()
                return {'code':'MINERU_CANCEL_REQUESTED'}
            if consent is not True:
                raise mineru_cloud.Refused('MINERU_UPLOAD_CONSENT_REQUIRED')
            if plan['used'] or plan['stop'].is_set() or time.monotonic()-plan['at']>=900:
                raise mineru_cloud.Refused('MINERU_PLAN_INVALID')
            if not manager.pdf_cache.token():
                raise mineru_cloud.Refused('MINERU_TOKEN_REQUIRED')
            if any(item not in self.files(lib).values() for item in plan['items']):
                raise mineru_cloud.Refused('MINERU_SELECTION_INVALID')
            for item in plan['items']:
                self.read_pdf(lib,item)
            plan.update(used=True,running=True)
            self.pool.submit(self.run, manager.pdf_cache, plan, load_current)
        return {'code':'MINERU_STARTED'}

    def run(self, cache, plan, load_current):
        try:
            for item in plan['items']:
                if plan['stop'].is_set():
                    break
                key = cache.key(item[1],plan['ocr'])
                try:
                    lib = load_current()
                    if not lib or item not in self.files(lib).values():
                        break
                    raw, pages = self.read_pdf(lib,item)
                    cache.run(key,item[1],raw,pages,plan['ocr'],plan['stop'],item in plan['uploads'])
                except (ValueError, OSError, pdf_original.Refused, mineru_cloud.Refused):
                    break
        finally:
            with self.lock:
                plan['running'] = False

    def apply(self, manager, lib, workspace, session, ids, ocr):
        chosen = {}
        for relative, digest in self.checked(lib, ids):
            key = manager.pdf_cache.key(digest,ocr)
            if not manager.pdf_cache.result(key,digest):
                raise mineru_cloud.Refused('MINERU_RESULT_NOT_READY')
            chosen[relative] = key
        return manager.preview(workspace,session,library_id=lib['id'],enhancements=chosen)
