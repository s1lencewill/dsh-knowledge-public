"""Plan, submit, and verify enhanced PDF results without giving adapters library authority."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import tempfile
import threading
import time
import uuid

from filelock import FileLock, Timeout
import httpx

import evidence
import mineru_adapters as adapters
import mineru_cloud
from mineru_direct import DirectMinerU
from mineru_local import LocalMinerU
from mineru_mcp import OfficialMcp
import mineru_results
import pdf_original

PROVIDERS = {
    'mineru-cloud': (DirectMinerU, set()),
    'dsh-pdf-mineru': (adapters.DshPdfCache, {'packagePath','cacheRoot'}),
    'local-mineru': (LocalMinerU, {'url','tier','inference','deploymentId'}),
    'official-mineru-mcp': (OfficialMcp, {'url','mode','deploymentId'}),
}
ERRORS = (adapters.Refused, mineru_cloud.Refused, mineru_results.Refused, pdf_original.Refused)
TRANSIENT = (httpx.HTTPError, OSError, ValueError, TypeError, AttributeError, KeyError)
PENDING = {'queued','submitting','processing','uploading','downloading','validating'}


def matches_registered_original(library, item):
    digest = item.get('digest')
    return bool(digest) and library.get('sourceManifest',{}).get(item['name']) == digest


def is_applied(library, item):
    return (matches_registered_original(library,item)
            and library.get('pdfEnhancements',{}).get(item['name']) == item['key'])


class ProviderJobs:
    def __init__(self, provider_types=None):
        self.types = provider_types or {key:value[0] for key,value in PROVIDERS.items()}
        self.plans, self.live = {}, {}
        self.lock = threading.RLock()
        self.pool = ThreadPoolExecutor(max_workers=2,thread_name_prefix='pdf-provider')

    def adapter(self, cache, provider):
        if provider not in PROVIDERS:
            raise adapters.Refused('MINERU_PROVIDER_CONFIG_INVALID')
        if provider == 'mineru-cloud':
            return self.types[provider](), mineru_cloud.ORIGIN
        path = cache.root.parent/'mineru-providers.json'
        if not path.exists():
            raise adapters.Refused('MINERU_PROVIDER_NOT_CONFIGURED')
        try:
            raw = pdf_original.original_bytes(path.parent,path.name,maximum=32768)
            values = json.loads(raw)
        except (OSError, ValueError, pdf_original.Refused):
            raise adapters.Refused('MINERU_PROVIDER_CONFIG_INVALID') from None
        config = values.get(provider) if isinstance(values,dict) else None
        if config is None:
            raise adapters.Refused('MINERU_PROVIDER_NOT_CONFIGURED')
        if (not isinstance(config,dict) or set(config)-PROVIDERS[provider][1]
                or any(not isinstance(value,str) or len(value)>1024 for value in config.values())
                or ('deploymentId' in config and not adapters.identifier(config['deploymentId']))):
            raise adapters.Refused('MINERU_PROVIDER_CONFIG_INVALID')
        return self.types[provider](config), evidence.digest(adapters.canonical(config))

    def check_provider(self, cache, provider):
        adapter, config = self.adapter(cache,provider)
        try:
            public = adapter.probe()
        except httpx.HTTPError:
            raise adapters.Refused('MINERU_PROVIDER_UNAVAILABLE') from None
        except (ValueError, TypeError, KeyError, AttributeError):
            raise adapters.Refused('MINERU_PROVIDER_INCOMPATIBLE') from None
        stamp = evidence.digest(adapters.canonical([provider,config,public,mineru_results.VERSION]))
        return adapter, public, stamp

    def probe(self, cache, provider):
        try:
            _, public, _ = self.check_provider(cache,provider)
        except adapters.Refused as error:
            return {'providerId':provider,'available':False,'code':str(error),'directStart':False,
                    'parserVersion':None,'inference':'unknown','capabilities':dict.fromkeys(('text','pages','images','regions'),'unknown')}
        return {'providerId':provider,'available':True,**public,
                **({'tokenConfigured':mineru_cloud.valid_token(cache.token())} if provider=='mineru-cloud' else {})}

    def file_state(self, cache, key):
        with self.lock:
            path = cache.path(key,'.provider-state.json')
            return json.loads(path.read_bytes()) if path.exists() else {}

    @staticmethod
    def job_key(job_id):
        return evidence.digest(job_id.encode())

    def write_job(self, cache, job):
        cache.write(self.job_key(job['jobId']),'.provider-job.json',adapters.canonical(job))

    def read_job(self, cache, job_id, owner):
        if not isinstance(job_id,str) or not job_id.startswith('kpjob-'):
            raise adapters.Refused('MINERU_JOB_INVALID')
        path = cache.path(self.job_key(job_id),'.provider-job.json')
        if path.exists():
            job = json.loads(path.read_bytes())
            if job['owner']==owner:
                return job
        raise adapters.Refused('MINERU_JOB_INVALID')

    @staticmethod
    def scoped_index(cache, owner):
        key = evidence.digest(adapters.canonical(owner))
        path = cache.path(key,'.provider-index.json')
        return key, json.loads(path.read_bytes()) if path.exists() else []

    def plan(self, cache, owner, lib, provider, options, selected, read):
        adapter, public, stamp = self.check_provider(cache,provider)
        if provider == 'dsh-pdf-mineru' and options.get('resultKey') is not None and len(selected)!=1:
            raise adapters.Refused('MINERU_DSH_RESULT_REQUIRED')
        items, missing=[], []
        for relative, digest in selected:
            raw, pages = read(lib,(relative,digest))
            item={'name':relative,'digest':digest,'bytes':len(raw),'pages':pages,
                  'serviceVersion':public.get('serviceVersion'),'schema':public.get('schema')}
            try:
                binding = adapter.prepare(item,options)
            except adapters.Refused as error:
                if str(error) != 'MINERU_DSH_SESSION_RESULT_MISSING':
                    raise
                missing.append(relative)
                continue
            key = evidence.digest(adapters.canonical([digest,stamp,binding]))
            state = self.file_state(cache,key)
            if cache.result(key,digest) is not None:
                action = 'cached'
            elif not adapter.submits_bytes:
                action = 'import'
            elif state.get('sent') and state.get('retryAllowed') is not True and state.get('state')!='cancelled-remote':
                action = 'resume' if adapter.supports_resume and state.get('taskId') and state.get('owner')==owner else 'unknown'
            else:
                action = 'submit'
            items.append({**item,'key':key,'binding':binding,'action':action,'attemptId':state.get('attemptId')})
        if missing:
            return {'planId':None,'providerId':provider,'provider':public,'startAvailable':False,
                    'uploadCount':0,'uploadBytes':0,'missingFiles':missing,
                    'matchedFiles':[item['name'] for item in items]}
        plan_id='kpplan-'+uuid.uuid4().hex
        record={'at':time.monotonic(),'planId':plan_id,'owner':owner,'providerId':provider,
                'stamp':stamp,'options':{k:v for k,v in options.items() if k!='dshResults'},
                'items':items,'provider':public,'cancelled':False}
        with self.lock:
            self.plans={k:v for k,v in self.plans.items() if time.monotonic()-v['at']<900}
            if len(self.plans)>=32:
                raise adapters.Refused('MINERU_BUSY')
            self.plans[plan_id]=record
        transfers = [v for v in items if v['action']=='submit']
        return {'planId':plan_id,'providerId':provider,'provider':public,
                'files':[{'name':v['name'],'action':v['action'],'bytes':v['bytes'],'pages':v['pages'],
                          'applied':v['action']=='cached' and is_applied(lib,v),
                          'reusedResult':v['key'][:12] if v['action']=='cached' else None} for v in items],
                'uploadCount':len(transfers),'uploadBytes':sum(v['bytes'] for v in transfers),
                'startAvailable':all(v['action']!='unknown' for v in items)}

    def start(self, cache, owner, plan_id, consent, load_current, read, provider=None, cloud_token=None):
        with self.lock:
            plan=self.plans.get(plan_id)
            if not plan or plan['owner']!=owner or plan['cancelled'] or time.monotonic()-plan['at']>=900:
                raise adapters.Refused('MINERU_PLAN_INVALID')
            if (provider is not None and provider!=plan['providerId']
                    or cloud_token is not None and plan['providerId']!='mineru-cloud'):
                raise adapters.Refused('MINERU_PROVIDER_CHANGED')
            if consent is not True:
                raise adapters.Refused('MINERU_UPLOAD_CONSENT_REQUIRED')
            if plan.get('jobId'):
                return {'jobId':plan['jobId']}
        if any(v['action']=='unknown' for v in plan['items']):
            raise adapters.Refused('MINERU_SUBMISSION_UNKNOWN')
        adapter, _, stamp=self.check_provider(cache,plan['providerId'])
        if stamp!=plan['stamp']:
            raise adapters.Refused('MINERU_PROVIDER_CHANGED')
        if plan['providerId']=='mineru-cloud' and any(item['action']!='cached' for item in plan['items']):
            adapter.use_credential(cloud_token if cloud_token is not None else cache.token())
        lib=load_current()
        for item in plan['items']:
            self.check_input(lib,item,read)
            if adapter.prepare(item,plan['options'])!=item['binding']:
                raise adapters.Refused('MINERU_PROVIDER_CHANGED')
        with self.lock:
            if plan['cancelled']:
                raise adapters.Refused('MINERU_PLAN_INVALID')
            if plan.get('jobId'):
                return {'jobId':plan['jobId']}
            if len(self.live)>=8:
                raise adapters.Refused('MINERU_BUSY')
            job_id='kpjob-'+uuid.uuid4().hex
            job={k:v for k,v in plan.items() if k not in ('at','cancelled')}
            job.update(jobId=job_id,files=[{'state':'queued'} for _ in job['items']])
            self.write_job(cache,job)
            index, pending = self.scoped_index(cache,owner)
            cache.write(index,'.provider-index.json',adapters.canonical([job_id,*pending[:15]]))
            plan['jobId'] = job_id
            stop=threading.Event()
            self.live[job_id]=stop
            self.pool.submit(self.run,cache,job,adapter,stop,load_current,read)
            return {'jobId':job_id}

    @staticmethod
    def check_input(lib,item,read):
        if lib is None or lib.get('sourceManifest',{}).get(item['name'])!=item['digest']:
            raise adapters.Refused('PDF_ORIGINAL_CHANGED')
        return read(lib,(item['name'],item['digest']))

    def run(self, cache, job, adapter, stop, load_current, read):
        try:
            for index,item in enumerate(job['items']):
                key=item['key']
                def job_update(state, **fields):
                    with self.lock:
                        current = self.read_job(cache,job['jobId'],job['owner'])
                        current['files'][index].update(fields,state=state)
                        self.write_job(cache,current)
                if stop.is_set():
                    job_update('cancelled')
                    continue
                try:
                    with FileLock(cache.path(key,'.provider-lock'),timeout=0):
                        self.run_file(cache,job,item,adapter,stop,load_current,read,job_update)
                except Timeout:
                    job_update('waiting',code='MINERU_BUSY')
                except ERRORS+TRANSIENT:
                    state=self.file_state(cache,key)
                    job_update('stopped-local' if stop.is_set() and state.get('sent') else 'failed',code='MINERU_RESULT_INVALID')
        finally:
            with self.lock:
                self.live.pop(job['jobId'],None)

    def run_file(self, cache, job, item, adapter, stop, load_current, read, job_update):
        key, digest = item['key'],item['digest']
        state=self.file_state(cache,key)
        def update(phase, **fields):
            state.update(fields,state=phase)
            with self.lock:
                cache.write(key,'.provider-state.json',adapters.canonical(state))
                job_update(phase,**{k:v for k,v in state.items() if k in ('taskId','sent','code','parserVersion')})
        try:
            original, pages=self.check_input(load_current(),item,read)
            _, _, stamp = self.check_provider(cache,job['providerId'])
            if stamp != job['stamp']:
                raise adapters.Refused('MINERU_PROVIDER_CHANGED')
            if cache.result(key,digest):
                same_scope=state.get('owner')==job['owner']
                job_update('succeeded',taskId=state.get('taskId') if same_scope else None,
                           parserVersion=state.get('parserVersion'),reusedResult=True)
                return
            if item['action']=='cached':
                raise adapters.Refused('MINERU_RESULT_INVALID')
            if not adapter.submits_bytes or item['action']=='submit':
                may_retry=state.get('retryAllowed') is True or state.get('state')=='cancelled-remote'
                if state.get('sent') and (not may_retry or state.get('attemptId')!=item['attemptId']):
                    job_update('submission-unknown',code='MINERU_SUBMISSION_UNKNOWN')
                    return
                state.clear()
                state.update(owner=job['owner'],attemptId=job['jobId'])
            elif (item['action']!='resume' or state.get('owner')!=job['owner'] or not state.get('taskId')
                    or state.get('attemptId')!=item['attemptId']):
                job_update('submission-unknown',code='MINERU_SUBMISSION_UNKNOWN')
                return
            temp_root=cache.root/'provider-work'
            temp_root.mkdir(parents=True,exist_ok=True)
            with tempfile.TemporaryDirectory(dir=temp_root,prefix='item-') as path:
                artifact=adapter.execute(item,job['options'],original,state,update,stop,Path(path))
            if artifact is None:
                return
            if stop.is_set():
                update('stopped-local' if state.get('sent') else 'cancelled')
                return
            self.check_input(load_current(),item,read)
            verify_returned_pages = None
            if job['providerId']=='mineru-cloud' and artifact.task_bound:
                verify_returned_pages = lambda returned: pdf_original.compare_pages(original, returned, stop)
            update('validating')
            output=mineru_results.parse(artifact.data,artifact.suffix,digest,pages,uploaded=artifact.task_bound,
                                        trusted_import=not adapter.submits_bytes,ocr=item['binding']['ocr'],
                                        verify_returned_pages=verify_returned_pages)
            if stop.is_set():
                update('stopped-local' if state.get('sent') else 'cancelled')
                return
            self.check_input(load_current(),item,read)
            provenance={'providerId':job['providerId'],'adapterVersion':adapter.revision,
                        'configurationId':job['stamp'],'options':item['binding'],'taskId':state.get('taskId'),
                        'parserVersion':artifact.parser_version,'serviceVersion':item['serviceVersion']}
            cache.save(key,digest,output,artifact.data,artifact.suffix,provenance)
            update('succeeded',parserVersion=artifact.parser_version)
        except ERRORS+TRANSIENT as error:
            code=str(error) if isinstance(error,ERRORS) else 'MINERU_PROVIDER_UNAVAILABLE' if isinstance(error,httpx.HTTPError) else 'MINERU_RESULT_INVALID'
            if code in ('MINERU_PROVIDER_REFUSED','MINERU_AUTHENTICATION_FAILED') and not state.get('taskId'):
                update('failed',code=code,sent=False)
            elif state.get('sent'):
                if stop.is_set():
                    update('stopped-local',code=code)
                elif state.get('state')=='validating':
                    update('verification-failed',code=code)
                elif adapter.supports_resume and state.get('taskId'):
                    update('waiting',code=code)
                else:
                    update('submission-unknown',code=code)
            else:
                update('failed',code=code)

    def cancel(self, cache, owner, plan_id, job_id):
        with self.lock:
            if plan_id:
                plan=self.plans.get(plan_id)
                if not plan or plan['owner']!=owner or plan.get('jobId'):
                    raise adapters.Refused('MINERU_PLAN_INVALID')
                plan['cancelled']=True
                return {'code':'MINERU_PLAN_CANCELLED'}
            job=self.read_job(cache,job_id,owner)
            if job_id in self.live:
                job['cancelRequested']=True
                self.write_job(cache,job)
                self.live[job_id].set()
            return {'code':'MINERU_CANCEL_REQUESTED' if job_id in self.live else 'MINERU_NOT_RUNNING'}

    def status(self, cache, owner, job_id, library=None):
        # A Windows reader can prevent atomic replacement of a file still held open.
        # Capture the job and live marker under the same lock used by the writer.
        with self.lock:
            if not job_id:
                _, ids = self.scoped_index(cache,owner)
                return {'jobs':[self.status(cache,owner,identity,library) for identity in ids]}
            job=self.read_job(cache,job_id,owner)
            running=job_id in self.live
        rows=[]
        resumable=PROVIDERS[job['providerId']][0].supports_resume
        published = library if library and library['id'] == owner[2] else {}
        for item,state in zip(job['items'],job['files']):
            applied = is_applied(published,item)
            status=state['state']
            if not running and status in PENDING:
                saved=self.file_state(cache,item['key'])
                phase = saved.get('state')
                state={**state,**{k:v for k,v in saved.items() if k in ('taskId','sent','code','parserVersion')}} if phase and saved.get('owner')==owner else state
                status='waiting' if state.get('taskId') and resumable else 'submission-unknown' if state.get('sent') else 'interrupted'
            rows.append({**state,'state':status,'name':item['name'],'applied':applied,
                         'currentOriginal':matches_registered_original(published,item),
                         'reusedResult':status=='succeeded' and (state.get('reusedResult') is True or item.get('action')=='cached'),
                         'resumeAvailable':not applied and resumable and bool(state.get('taskId')) and status in ('waiting','stopped-local'),
                         'remoteState':'cancelled' if status=='cancelled-remote' else 'unknown' if status in ('stopped-local','submission-unknown') or status=='waiting' and state.get('sent') else None})
        return {'jobId':job_id,'providerId':job['providerId'],'running':running,'cancelRequested':job.get('cancelRequested',False),'files':rows,
                'ready':all(v['state']=='succeeded' for v in rows)}

    def preview(self, manager, lib, owner, job_id, read):
        cache=manager.pdf_cache
        if not self.status(cache,owner,job_id)['ready']:
            raise adapters.Refused('MINERU_RESULT_NOT_READY')
        job=self.read_job(cache,job_id,owner)
        selected, summary={},[]
        for item, status in zip(job['items'],job['files']):
            self.check_input(lib,item,read)
            output=cache.result(item['key'],item['digest'])
            if output is None:
                raise adapters.Refused('MINERU_RESULT_NOT_READY')
            selected[item['name']]=item['key']
            blocks=output['blocks']
            summary.append({'name':item['name'],'taskId':status.get('taskId'),'parserVersion':status.get('parserVersion'),
                            'verifiedPages':len({b['page'] for b in blocks if b['page'] is not None}),
                            'images':output['images'],'regions':sum(bool(b.get('figure')) for b in blocks),
                            'returnedPdfPageCheck':output.get('returnedPdfPageCheck'),
                            'unmappedBlocks':sum(b['page'] is None for b in blocks),'unmappedMarkdown':bool(output['markdown']),
                            'textExcerpt':('\n'.join(b['text'] for b in blocks) or output['markdown'])[:600]})
        user_preview=manager.preview(owner[0],owner[1],library_id=owner[2],enhancements=selected)
        return {**user_preview,'enhancement':{'providerId':job['providerId'],'provider':job['provider'],'files':summary}}
