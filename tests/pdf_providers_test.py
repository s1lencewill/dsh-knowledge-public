"""Provider contracts through the human routes, with synthetic originals and no outbound network."""
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
from pathlib import Path
import threading
import time
import unittest
from unittest.mock import patch
import zipfile

import httpx
from pypdf import PdfWriter
import pdf_workflow_test as workflow
from pdf_workflow_test import evidence, service
import mineru_cloud
import mineru_results
import pdf_original
from mineru_adapters import canonical
from mineru_direct import DirectMinerU
from mineru_local import LocalMinerU
from mineru_mcp import OfficialMcp
from pdf_provider_jobs import ProviderJobs

DSH='dsh-pdf-mineru'
LOCAL='local-mineru'
MCP='official-mineru-mcp'
CLOUD='mineru-cloud'


def dsh_fixture(config_root, data):
    package, storage = config_root/'dsh-plugin', config_root/'dsh-cache'
    package.mkdir(exist_ok=True)
    (package/'package.json').write_text('{"name":"dsh-pdf-mineru","version":"0.2.4"}',encoding='utf8')
    digest=evidence.digest(data)
    semantics={'ocr':True,'model':'synthetic'}
    producer={'compatibilityKey':'synthetic-parser-1'}
    kind_map={'sample.md':'markdown','sample_content_list.json':'content-list','images/figure.png':'images'}
    key=evidence.digest(canonical({'cacheKeySchemaVersion':1,'sourceSha256':digest,'parseSemantics':semantics,
                                  'requiredArtifacts':list(kind_map.values()),'providerCompatibilityKey':producer['compatibilityKey'],'resultSchemaVersion':1}))
    result=storage/'results'/'sha256'/key[:2]/key
    result.mkdir(parents=True,exist_ok=True)
    artifacts=[]
    with zipfile.ZipFile(BytesIO(workflow.result_zip())) as z:
        for member in z.namelist():
            raw=z.read(member)
            target=result/member
            target.parent.mkdir(exist_ok=True,parents=True)
            target.write_bytes(raw)
            artifacts.append({'kind':kind_map[member],'relativePath':member,'bytes':len(raw),'sha256':evidence.digest(raw)})
    file_id='mf_'+digest[:28]+'_0'
    manifest={'schemaVersion':1,'id':'mr_'+key[:32],'cacheKey':key,'sourceSha256':digest,'producer':producer,
              'request':{'schemaVersion':1,'files':[{'fileId':file_id,'sha256':digest,'bytes':len(data)}],
                         'semantics':semantics,'requiredArtifacts':list(kind_map.values())},
              'files':[{'fileId':file_id,'artifacts':artifacts}]}
    (result/'manifest.json').write_bytes(canonical(manifest))
    return {'packagePath':str(package),'cacheRoot':str(storage)},key,result


def structured_zip(page=0, *, original=None):
    image=BytesIO()
    workflow.Image.new('RGB',(40,40),'white').save(image,format='PNG')
    output=BytesIO()
    with zipfile.ZipFile(output,'w') as z:
        if original is not None:
            z.writestr('origin.pdf', original)
        z.writestr('markdown.md','Supplemental Markdown for this test result.')
        z.writestr('structured_content.json',canonical({'metadata':{'file_suffix':'pdf'},'is_full_document':True,
            'pages':[{'page_idx':page,'blocks':[{'type':'text','content':'Mapped MinerU fact for testing.'}]}]}))
        z.writestr('images/chart.png',image.getvalue())
    return output.getvalue()


OPENAPI={'info':{'title':'MinerU API','version':'1.0.0'},'paths':{'/v1/tasks':{'post':{}},'/v1/tasks/{task_id}':{'get':{}},
                                            '/v1/tiers':{'get':{}},'/v1/health':{'get':{}}}}
HEALTH={'status':'ok','version':'4.1.7','features':{'sources':['upload'],'task_output_formats':['default']}}
MCP_TOOL={'name':'parse_documents','inputSchema':{'type':'object','required':['file_sources'],'properties':{
    'file_sources':{'type':'array','items':{'anyOf':[{'type':'string'},{'type':'object'}]}},
    'output_dir':{'anyOf':[{'type':'string'},{'type':'null'}]},'enable_ocr':{'anyOf':[{'type':'boolean'},{'type':'null'}]}}}}


class PdfProviderTests(unittest.TestCase):
    setUp=workflow.PdfWorkflowTests.setUp
    setup_routes=workflow.PdfWorkflowTests.setup_routes
    post=workflow.PdfWorkflowTests.post
    publish=workflow.PdfWorkflowTests.publish
    preview=workflow.PdfWorkflowTests.preview
    read=workflow.PdfWorkflowTests.read

    def configure(self, providers, factories=None):
        self.settings=self.config.parent/'mineru-providers.json'
        self.settings.write_bytes(canonical(providers))
        controller=ProviderJobs(factories)
        replacement=patch.object(service,'PDF_PROVIDERS',controller)
        replacement.start()
        self.addCleanup(replacement.stop)
        self.addCleanup(controller.pool.shutdown)
        self.setup_routes()
        return controller

    def library(self):
        source=self.root/'sample.pdf'
        workflow.sample_pdf(source,scan=True)
        library=self.publish(self.preview())['libraryId']
        row=self.post('/library-admin',action='pdfFiles',libraryId=library).json()['pdfs'][0]
        self.lib,self.doc=library,row['id']
        return source

    def act(self,action,**fields):
        return self.post('/library-admin',action='provider'+action,libraryId=self.lib,**fields)

    def plan(self, provider, **fields):
        return self.act('Plan',providerId=provider,documentIds=[self.doc],**fields)

    def status(self,job):
        for _ in range(80):
            reply=self.act('Status',jobId=job)
            self.assertEqual(reply.status_code,200,reply.text)
            response=reply.json()
            if not response['running']:
                return response
            time.sleep(.02)
        self.fail('worker did not finish')

    def test_cloud_direct_consent_resume_cache_and_preview(self):
        token='synthetic-knowledge-cloud-token'
        upload='https://mineru.oss-cn-shanghai.aliyuncs.com/upload?signature=fixture'
        result='https://cdn-mineru.openxlab.org.cn/pdf/fixture.zip'
        requests, downloads, identity = [], 0, None

        def handle(request):
            nonlocal downloads, identity
            requests.append(request.method)
            if request.url.host=='mineru.net':
                self.assertEqual(request.headers.get('Authorization'),'Bearer '+token)
                if request.method=='POST':
                    identity=json.loads(request.content)['files'][0]['data_id']
                    return httpx.Response(200,json={'code':0,'data':{'batch_id':'fixture','file_urls':[upload]}})
                self.assertTrue(request.url.path.endswith('/batch/fixture'))
                return httpx.Response(200,json={'code':0,'data':{'batch_id':'fixture','extract_result':[
                    {'data_id':identity,'state':'done','full_zip_url':result}]}})
            self.assertNotIn('Authorization',request.headers)
            if request.method=='PUT':
                self.assertEqual(str(request.url),upload)
                self.assertEqual(request.content,source.read_bytes())
                return httpx.Response(200)
            self.assertEqual(str(request.url),result)
            downloads+=1
            if downloads==1:
                raise httpx.ReadTimeout('fixture archive download interruption',request=request)
            return httpx.Response(200,content=structured_zip(original=cloud_pdf))

        self.configure({}, {CLOUD:lambda:DirectMinerU(
            lambda credential: mineru_cloud.Official(credential, transport=httpx.MockTransport(handle)),
            poll_interval=0)})
        patch_token=patch.object(self.manager.pdf_cache,'token',return_value='')
        patch_token.start()
        self.addCleanup(patch_token.stop)
        source=self.library()
        rewritten=BytesIO()
        writer=PdfWriter(clone_from=source)
        writer.add_metadata({'/Producer':'Synthetic cloud rewrite'})
        writer.write(rewritten)
        cloud_pdf=rewritten.getvalue()
        self.assertNotEqual(evidence.digest(cloud_pdf),evidence.digest(source.read_bytes()))
        probe=self.act('Probe',providerId=CLOUD).json()
        self.assertTrue(probe['directStart'])
        self.assertFalse(probe['tokenConfigured'])
        plan=self.plan(CLOUD).json()
        self.assertEqual([plan['uploadCount'],plan['uploadBytes']],[1,source.stat().st_size])
        self.assertEqual(self.act('Cancel',planId=plan['planId']).json()['code'],'MINERU_PLAN_CANCELLED')
        plan=self.plan(CLOUD).json()
        self.assertEqual(self.act('Start',planId=plan['planId'],providerId=CLOUD).json()['code'],'MINERU_UPLOAD_CONSENT_REQUIRED')
        self.assertEqual(self.act('Start',planId=plan['planId'],providerId=CLOUD,uploadConsent=True).json()['code'],'MINERU_TOKEN_REQUIRED')
        self.assertEqual(self.act('Start',planId=plan['planId'],providerId=LOCAL,uploadConsent=True).json()['code'],'MINERU_PROVIDER_CHANGED')
        self.assertEqual(requests,[])

        def start(plan, session='session-a'):
            return self.client.post('/library-admin',headers={**self.headers,'X-Knowledge-Mineru-Token':token},
                json={**self.context,'session':session,'action':'providerStart','libraryId':self.lib,
                      'providerId':CLOUD,'planId':plan['planId'],'uploadConsent':True})

        self.assertEqual(start(plan,'session-other').status_code,409)
        with ThreadPoolExecutor(2) as workers:
            jobs=list(workers.map(lambda _: start(plan).json()['jobId'],range(2)))
        self.assertEqual(jobs[0],jobs[1])
        first=self.status(jobs[0])
        self.assertEqual(first['files'][0]['code'],'MINERU_ARCHIVE_DOWNLOAD_FAILED')
        self.assertTrue(first['files'][0]['resumeAvailable'])
        self.assertFalse(first['files'][0]['applied'])
        history_path=self.manager.pdf_cache.path(ProviderJobs.job_key(jobs[0]),'.provider-job.json')
        history=history_path.read_bytes()
        self.assertEqual(self.act('Preview',jobId=jobs[0]).status_code,409)
        plan=self.plan(CLOUD).json()
        self.assertEqual([plan['uploadCount'],plan['files'][0]['action']],[0,'resume'])
        job=start(plan).json()['jobId']
        self.assertTrue(self.status(job)['ready'])
        preview=self.act('Preview',jobId=job).json()
        data=preview['enhancement']['files'][0]
        self.assertEqual([data['verifiedPages'],data['images'],data['taskId']],[1,1,'fixture'])
        self.assertEqual(data['returnedPdfPageCheck'],'matched')
        pending=self.status(job)['files'][0]
        self.assertFalse(pending['applied'])
        self.assertTrue(pending['currentOriginal'])
        self.assertEqual(preview['enhancedFiles'],['sample.pdf'])
        concurrent=self.act('Preview',jobId=job).json()
        self.assertEqual(self.publish(preview)['enhancedFiles'],['sample.pdf'])
        published_config=self.config.read_bytes()
        versions=sorted((self.data/'managed-libraries'/self.lib).iterdir())
        repeated=self.post('/library-admin',action='publish',previewId=concurrent['previewId'],consent=True).json()
        self.assertEqual(repeated['code'],'LIBRARY_ENHANCEMENTS_UNCHANGED')
        self.assertEqual(repeated['alreadyEnhancedFiles'],['sample.pdf'])
        duplicate=self.act('Preview',jobId=job).json()
        self.assertTrue(duplicate['unchangedEnhancements'])
        self.assertEqual(duplicate['enhancedFiles'],[])
        self.assertEqual(self.publish(duplicate),repeated)
        self.assertEqual(self.config.read_bytes(),published_config)
        self.assertEqual(sorted((self.data/'managed-libraries'/self.lib).iterdir()),versions)
        self.assertTrue(self.post('/library-admin',action='pdfFiles',libraryId=self.lib).json()['pdfs'][0]['enhancementApplied'])
        self.assertIn('Mapped MinerU fact',self.read(self.lib,'sample.pdf')['excerpt'])
        listed={entry['jobId']:entry for entry in self.act('Status').json()['jobs']}
        previous=listed[jobs[0]]['files'][0]
        self.assertTrue(previous['applied'])
        self.assertFalse(previous['resumeAvailable'])
        self.assertEqual(previous['state'],first['files'][0]['state'])
        self.assertEqual(previous['code'],first['files'][0]['code'])
        self.assertFalse(listed[jobs[0]]['ready'])
        self.assertTrue(listed[job]['files'][0]['applied'])
        self.assertEqual(history_path.read_bytes(),history)

        library=next(lib for lib in service.libraries(self.context['workspace']) if lib['id']==self.lib)
        owner=[str(Path(self.context['workspace']).resolve()),self.context['session'],self.lib]
        for changed in ({'sourceManifest':{'sample.pdf':'0'*64}}, {'pdfEnhancements':{'sample.pdf':'0'*64}}):
            with self.subTest(changed=changed):
                status=service.PDF_PROVIDERS.status(self.manager.pdf_cache,owner,jobs[0],{**library,**changed})
                self.assertFalse(status['files'][0]['applied'])
                self.assertEqual(status['files'][0]['currentOriginal'],'sourceManifest' not in changed)
        self.assertNotIn(token,json.dumps([probe,first,preview]))
        self.assertFalse(any(token.encode() in p.read_bytes() for p in
            self.manager.pdf_cache.root.glob('*.provider-*.json')))
        cached=self.plan(CLOUD).json()
        self.assertEqual([cached['uploadCount'],cached['files'][0]['action']],[0,'cached'])
        self.assertTrue(cached['files'][0]['applied'])
        reused=self.status(self.act('Start',planId=cached['planId'],providerId=CLOUD,uploadConsent=True).json()['jobId'])
        self.assertTrue(reused['ready'])
        self.assertTrue(reused['files'][0]['reusedResult'])
        self.assertTrue(reused['files'][0]['applied'])
        self.assertIsNone(reused['files'][0]['parserVersion'])
        self.assertEqual([method for method in requests if method!='GET'],['POST','PUT'])

    def test_changed_cloud_pdf_cannot_get_verified_page_numbers(self):
        original=self.root/'original.pdf'
        different=self.root/'different.pdf'
        workflow.sample_pdf(original,scan=True)
        workflow.sample_pdf(different,scan=False)
        raw=original.read_bytes()
        archive=structured_zip(original=different.read_bytes())
        digest=evidence.digest(raw)
        with self.assertRaisesRegex(mineru_results.Refused,'MINERU_RESULT_INVALID'):
            mineru_results.parse(archive,'.zip',digest,1,uploaded=True)
        with self.assertRaisesRegex(mineru_results.Refused,'MINERU_RESULT_ORIGINAL_MISMATCH'):
            mineru_results.parse(archive,'.zip',digest,1,uploaded=True,
                                 verify_returned_pages=lambda returned:pdf_original.compare_pages(raw,returned,threading.Event()))
        result=mineru_results.parse(archive,'.zip',digest,1,uploaded=True,verify_returned_pages=lambda _: 'unverified')
        self.assertFalse(result['mapping'])
        self.assertEqual(result['returnedPdfPageCheck'],'unverified')
        self.assertEqual(result['images'],0)
        self.assertTrue(result['blocks'])
        self.assertTrue(all(block['page'] is None for block in result['blocks']))

    def test_cloud_allocation_error_does_not_allow_a_second_upload(self):
        attempts=[]
        def handle(request):
            attempts.append(request.method)
            return httpx.Response(503)
        self.configure({}, {CLOUD:lambda:DirectMinerU(
            lambda credential: mineru_cloud.Official(credential,transport=httpx.MockTransport(handle)))})
        patch_token=patch.object(self.manager.pdf_cache,'token',return_value='synthetic-knowledge-cloud-token')
        patch_token.start()
        self.addCleanup(patch_token.stop)
        self.library()
        plan=self.plan(CLOUD).json()
        job=self.act('Start',planId=plan['planId'],providerId=CLOUD,uploadConsent=True).json()['jobId']
        self.assertEqual(self.status(job)['files'][0]['state'],'submission-unknown')
        next_plan=self.plan(CLOUD).json()
        self.assertEqual([next_plan['uploadCount'],next_plan['startAvailable']],[0,False])
        response=self.act('Start',planId=next_plan['planId'],providerId=CLOUD,uploadConsent=True)
        self.assertEqual(response.json()['code'],'MINERU_SUBMISSION_UNKNOWN')
        self.assertEqual(attempts,['POST'])

    def test_dsh_cache_identity_ownership_and_verified_crop(self):
        self.configure({})
        source=self.library()
        self.assertFalse(self.act('Probe',providerId=DSH).json()['available'])
        settings,key,folder=dsh_fixture(self.data,source.read_bytes())
        self.settings.write_bytes(canonical({DSH:settings}))
        self.assertFalse(self.act('Probe',providerId=DSH).json()['directStart'])
        self.assertEqual(self.plan(DSH,resultKey='a'*64).json()['code'],'MINERU_DSH_RESULT_UNAVAILABLE')
        _,other,_=dsh_fixture(self.data,source.read_bytes()+b'\n% same PDF name and page count, other bytes\n')
        self.assertEqual(self.plan(DSH,resultKey=other).json()['code'],'MINERU_DSH_ORIGINAL_MISMATCH')
        plan=self.plan(DSH,resultKey=key).json()
        self.assertEqual(plan['uploadCount'],0)
        self.assertEqual(self.act('Start',planId=plan['planId']).json()['code'],'MINERU_UPLOAD_CONSENT_REQUIRED')
        first=self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId']
        self.assertEqual(self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId'],first)
        self.assertTrue(self.status(first)['ready'])
        self.context['session']='session-other'
        for action,fields in (('Status',{'jobId':first}),('Cancel',{'jobId':first}),('Preview',{'jobId':first}),('Start',{'planId':plan['planId'],'uploadConsent':True})):
            self.assertEqual(self.act(action,**fields).status_code,409)
        self.assertEqual(self.act('Status').json()['jobs'],[])
        self.context['session']='session-a'
        preview=self.act('Preview',jobId=first).json()
        detail=preview['enhancement']['files'][0]
        self.assertEqual([detail['verifiedPages'],detail['images'],detail['regions']],[1,1,1])
        self.assertEqual(self.plan(DSH,resultKey=key).json()['files'][0]['action'],'cached')
        self.publish(preview)
        record=next(v for v in self.post('/catalogue',libraryId=self.lib).json()['entries'] if v['fileName']=='sample.pdf')
        card=self.post('/reads',libraryId=self.lib,fileHandle=record['fileHandle'],startLine=2,maxLines=2).json()['sourceCard']
        self.assertTrue(self.post('/pdf-page',reference=card['originalPageRef'],page=1).json()['cropped'])
        self.assertFalse(self.post('/pdf-page',reference=card['originalPageRef'],page=1,fullPage=True).json()['cropped'])
        (folder/'sample.md').write_text('tampered',encoding='utf-8')
        source.write_bytes(source.read_bytes()+b'\n% changed\n')
        self.assertEqual(self.act('Preview',jobId=first).status_code,409)

    def test_local_v1_probe_safe_destinations_no_upload_until_confirm_and_cache(self):
        requests=[]
        first_read=threading.Event()
        config={LOCAL:{'url':'http://127.0.0.1:18990','tier':'standard','inference':'remote'}}
        original=None
        def handle(request):
            nonlocal original
            path=request.url.path
            requests.append((request.method,path))
            if path=='/openapi.json':return httpx.Response(200,json=OPENAPI)
            if path=='/v1/tiers':return httpx.Response(200,json={'data':[{'id':'standard'}]})
            if path=='/v1/health':return httpx.Response(200,json=HEALTH)
            row={'file_id':'file-a','file_name':'document.pdf'}
            if request.method=='POST':
                original=json.loads(request.content)['files'][0]
                return httpx.Response(202,json={'task_id':'job-a','files':[{**row,'upload':{'url':'http://127.0.0.1:18990/v1/tasks/job-a/uploads/file-a'}}]})
            if request.method=='PUT':
                self.assertEqual(evidence.digest(request.content),original['sha256sum'])
                return httpx.Response(200)
            if path.endswith('/content'):
                return httpx.Response(200,content=structured_zip())
            if self.resume and not first_read.is_set():
                first_read.set()
                raise httpx.ReadTimeout('synthetic timeout',request=request)
            return httpx.Response(200,json={'task_id':'job-a','files':[{**row,'status':'completed','bytes':original['bytes'],
                'parse':{'parser_version':'4.1.0'},'result_url':'http://127.0.0.1:18990/v1/files/file-a/content'}]})
        self.resume=True
        self.configure(config,{LOCAL:lambda c:LocalMinerU(c,httpx.MockTransport(handle))})
        self.library()
        self.assertEqual(self.act('Probe',providerId=LOCAL).json()['inference'],'remote')
        plan=self.plan(LOCAL).json()
        self.assertEqual(plan['uploadCount'],1)
        self.assertEqual(self.act('Cancel',planId=plan['planId']).json()['code'],'MINERU_PLAN_CANCELLED')
        self.assertTrue(all(method=='GET' for method,_ in requests))
        plan=self.plan(LOCAL).json()
        config[LOCAL]['deploymentId']='reconfigured'
        self.settings.write_bytes(canonical(config))
        self.assertEqual(self.act('Start',planId=plan['planId'],uploadConsent=True).json()['code'],'MINERU_PROVIDER_CHANGED')
        plan=self.plan(LOCAL).json()
        with ThreadPoolExecutor(2) as workers:
            starts=list(workers.map(lambda _:self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId'],range(2)))
        self.assertEqual(starts[0],starts[1])
        self.assertTrue(self.status(starts[0])['files'][0]['resumeAvailable'])
        plan=self.plan(LOCAL).json()
        self.assertEqual([plan['uploadCount'],plan['files'][0]['action']],[0,'resume'])
        job=self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId']
        self.assertTrue(self.status(job)['ready'])
        detail=self.act('Preview',jobId=job).json()['enhancement']['files'][0]
        self.assertEqual([detail['verifiedPages'],detail['images'],detail['taskId']],[1,1,'job-a'])
        self.assertEqual([method for method,_ in requests if method!='GET'],['POST','PUT'])

    def test_dsh_batch_uses_session_result_ids_and_checks_every_original(self):
        self.configure({})
        receipts, sources = [], {}
        for name, scan in [('first.pdf', True), ('second.pdf', False)]:
            source = self.root/name
            workflow.sample_pdf(source, scan=scan)
            raw = sources[name] = source.read_bytes()
            config, key, _ = dsh_fixture(self.data, raw)
            receipts.append({'resultId':'mr_'+key[:32], 'fileId':'mf_'+evidence.digest(raw)[:28]+'_0'})
        self.settings.write_bytes(canonical({DSH:config}))
        self.lib = self.publish(self.preview())['libraryId']
        document_ids = [row['id'] for row in self.post('/library-admin',action='pdfFiles',libraryId=self.lib).json()['pdfs']]
        def preview(receipts):
            return self.act('Plan',providerId=DSH,documentIds=document_ids,dshResults=receipts)
        missing = preview(receipts[:1])
        self.assertEqual(missing.json()['matchedFiles'],['first.pdf'])
        self.assertEqual(missing.json()['missingFiles'],['second.pdf'])
        self.assertIsNone(missing.json()['planId'])
        self.assertFalse(missing.json()['startAvailable'])
        none = preview([]).json()
        self.assertCountEqual(none['missingFiles'],sources)
        self.assertEqual([none['uploadCount'],none['matchedFiles']],[0,[]])
        swapped = [{'resultId':receipts[1]['resultId'],'fileId':receipts[0]['fileId']},receipts[1]]
        self.assertEqual(preview(swapped).json()['missingFiles'],['first.pdf'])
        self.assertEqual(preview([{'resultId':'../outside','fileId':receipts[0]['fileId']}]).status_code,422)
        self.assertEqual(self.act('Status').json()['jobs'],[])
        result = preview(receipts).json()
        self.assertEqual([result['uploadCount'],result['uploadBytes']],[0,0])
        self.assertCountEqual([row['name'] for row in result['files']],sources)
        job = self.act('Start',planId=result['planId'],uploadConsent=True).json()['jobId']
        self.assertTrue(self.status(job)['ready'])
        previewed = self.act('Preview',jobId=job).json()
        self.assertCountEqual([row['verifiedPages'] for row in previewed['enhancement']['files']],[1,1])
        self.publish(previewed)
        self.assertEqual({path.name:path.read_bytes() for path in self.root.glob('*.pdf')},sources)

    def test_status_reads_job_and_liveness_at_the_same_point(self):
        controller = ProviderJobs()
        self.addCleanup(controller.pool.shutdown)
        cache = self.manager.pdf_cache
        owner = [str(self.space), 'session-a', 'library-a']
        job_id = 'kpjob-fixture'
        job = {'jobId':job_id, 'owner':owner, 'providerId':MCP,
               'items':[{'name':'sample.pdf','key':'a'*64}], 'files':[{'state':'processing'}]}
        controller.write_job(cache,job)
        controller.live[job_id] = threading.Event()
        started, reading = threading.Event(), threading.Event()
        read_job = controller.read_job
        def tracked_read(*args):
            reading.set()
            return read_job(*args)
        def polling():
            started.set()
            return controller.status(cache,owner,job_id)
        with patch.object(controller,'read_job',tracked_read), ThreadPoolExecutor(max_workers=1) as pool:
            with controller.lock:
                future = pool.submit(polling)
                self.assertTrue(started.wait(2))
                self.assertFalse(reading.wait(.1))
                job['files'][0]['state'] = 'succeeded'
                controller.write_job(cache,job)
                controller.live.pop(job_id)
            result = future.result(timeout=2)
        self.assertFalse(result['running'])
        self.assertTrue(result['ready'])

    def test_local_v1_probe_rejects_unavailable_runtime_and_old_schema(self):
        mode='offline'
        def handle(request):
            if mode=='offline':raise httpx.ConnectError('off',request=request)
            if mode=='old':return httpx.Response(200,json={'info':{'version':'4.0.0'},'paths':{'/file_parse':{'post':{}}}})
            if request.url.path=='/openapi.json':return httpx.Response(200,json=OPENAPI)
            if request.url.path=='/v1/health':return httpx.Response(200,json=HEALTH)
            return httpx.Response(200,json={'data':[{'id':'flash'}]})
        self.configure({LOCAL:{'url':'http://127.0.0.1:18990'}},{LOCAL:lambda c:LocalMinerU(c,httpx.MockTransport(handle))})
        self.library()
        for mode,code in [('offline','MINERU_PROVIDER_UNAVAILABLE'),('old','MINERU_PROVIDER_INCOMPATIBLE'),('missing','MINERU_LOCAL_MODEL_UNAVAILABLE')]:
            self.assertEqual(self.act('Probe',providerId=LOCAL).json()['code'],code)

    def test_local_v1_cancel_observes_actual_task_cancel_receipt(self):
        submitted=threading.Event()
        requests=[]
        row={'file_name':'document.pdf','file_id':'file-stub','status':'running'}
        def handle(request):
            path=request.url.path
            requests.append((request.method,path))
            if path=='/openapi.json':return httpx.Response(200,json=OPENAPI)
            if path=='/v1/tiers':return httpx.Response(200,json={'data':[{'id':'standard'}]})
            if path=='/v1/health':return httpx.Response(200,json=HEALTH)
            if path=='/v1/tasks':return httpx.Response(202,json={'task_id':'task-stub','files':[{**row,
                'upload':{'url':'http://127.0.0.1:18990/v1/tasks/task-stub/uploads/file-stub'}}]})
            if request.method=='PUT': submitted.set();return httpx.Response(200)
            if path.endswith('/cancel'):
                return httpx.Response(200,json={'task_id':'task-stub','status':'canceled','files':[{**row,'status':'canceled'}]})
            return httpx.Response(200,json={'task_id':'task-stub','files':[row]})
        self.configure({LOCAL:{'url':'http://127.0.0.1:18990'}},{LOCAL:lambda c:LocalMinerU(c,httpx.MockTransport(handle))})
        self.library()
        plan=self.plan(LOCAL).json()
        job=self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId']
        self.assertTrue(submitted.wait(2))
        self.assertEqual(self.act('Cancel',jobId=job).json()['code'],'MINERU_CANCEL_REQUESTED')
        status=self.status(job)
        self.assertTrue(status['cancelRequested'])
        self.assertEqual(status['files'][0]['remoteState'],'cancelled')
        self.assertEqual([method for method,_ in requests if method!='GET'],['POST','PUT','POST'])
        self.assertEqual(self.act('Preview',jobId=job).status_code,409)

    def test_results_refuse_tampered_geometry_and_distinguish_twin_pdfs(self):
        from mineru_results import Refused, parse
        import base64
        self.configure({})
        for folder, scan in [('a',False),('b',True)]:
            (self.root/folder).mkdir()
            workflow.sample_pdf(self.root/folder/'same.pdf',scan=scan)
        source=self.root/'b'/'same.pdf'
        first=self.root/'a'/'same.pdf'
        self.assertNotEqual(evidence.digest(source.read_bytes()),evidence.digest(first.read_bytes()))
        settings,key,_=dsh_fixture(self.data,source.read_bytes())
        self.settings.write_bytes(canonical({DSH:settings}))
        self.lib=self.publish(self.preview())['libraryId']
        refs={v['name']:v['id'] for v in self.post('/library-admin',action='pdfFiles',libraryId=self.lib).json()['pdfs']}
        self.doc=refs['a/same.pdf']
        self.assertEqual(self.plan(DSH,resultKey=key).json()['code'],'MINERU_DSH_ORIGINAL_MISMATCH')
        self.doc=refs['b/same.pdf']
        job=self.act('Start',planId=self.plan(DSH,resultKey=key).json()['planId'],uploadConsent=True).json()['jobId']
        self.assertTrue(self.status(job)['ready'])
        self.publish(self.act('Preview',jobId=job).json())
        twins=[x for x in self.post('/catalogue',libraryId=self.lib).json()['entries'] if x['fileName']=='same.pdf']
        renders=[]
        for entry in twins:
            card=self.post('/reads',libraryId=self.lib,fileHandle=entry['fileHandle'],startLine=2,maxLines=2).json()['sourceCard']
            renders.append(base64.b64decode(self.post('/pdf-page',reference=card['originalPageRef'],page=1,fullPage=True).json()['image']))
        self.assertEqual(len(renders),2)
        self.assertNotEqual(renders[0],renders[1])
        self.assertFalse(parse(structured_zip(28),'.zip',evidence.digest(source.read_bytes()),1,uploaded=True)['mapping'])
        with self.assertRaises(Refused):
            parse(workflow.result_zip(first.read_bytes()),'.zip',evidence.digest(source.read_bytes()),1,uploaded=True)
        damaged=BytesIO()
        with zipfile.ZipFile(damaged,'w') as zip_result:
            zip_result.writestr('markdown.md','synthetic text')
            zip_result.writestr('images/damaged.png',b'this is not a PNG')
        with self.assertRaises(Refused):
            parse(damaged.getvalue(),'.zip',evidence.digest(source.read_bytes()),1,uploaded=True)

    def test_mcp_discovery_markdown_structured_and_timeout_without_replay(self):
        mode='missing'
        trace=[]
        def handle(request):
            if request.method=='DELETE':return httpx.Response(204)
            payload=json.loads(request.content)
            method=payload['method'];trace.append(method)
            headers={}
            if method=='initialize':
                result={'protocolVersion':'2025-03-26','serverInfo':{'name':'MinerU test fixture','version':'0.1.0'}}
                headers={'Mcp-Session-Id':'fixture-session'}
            else:
                self.assertEqual(request.headers.get('mcp-session-id'),'fixture-session')
                self.assertEqual(request.headers.get('mcp-protocol-version'),'2025-03-26')
                if method=='notifications/initialized':return httpx.Response(202)
                if method=='tools/list':
                    result={'tools':[] if mode=='missing' else [{**MCP_TOOL,'inputSchema':{}}] if mode=='schema' else [MCP_TOOL]}
                else:
                    self.assertEqual(method,'tools/call')
                    self.assertEqual(payload['params']['name'],'parse_documents')
                    args=payload['params']['arguments']
                    src=Path(args['file_sources'][0]);out=Path(args['output_dir'])
                    self.assertTrue(src.is_file() and src.parent==out.parent and src!=original)
                    if mode=='timeout':raise httpx.ReadTimeout('synthetic',request=request)
                    row={'filename':'document.pdf','status':'success','content':'Only Markdown, no page mapping.'}
                    if mode=='structured':
                        saved=out/'returned.zip';saved.write_bytes(structured_zip())
                        row.update(extract_path=str(saved),task_id='mcp-task-fixture')
                    result={'content':[{'type':'text','text':json.dumps({'results':[row]})}]}
            answer={'jsonrpc':'2.0','id':payload['id'],'result':result}
            if method=='tools/call':
                return httpx.Response(200,headers={'content-type':'text/event-stream'},text='data: '+json.dumps(answer)+'\n\n')
            return httpx.Response(200,json=answer,headers=headers)
        settings={MCP:{'url':'http://127.0.0.1:18991/mcp','mode':'flash'}}
        self.configure(settings,{MCP:lambda c:OfficialMcp(c,httpx.MockTransport(handle))})
        original=self.library()
        self.assertEqual(self.act('Probe',providerId=MCP).json()['code'],'MINERU_MCP_TOOL_MISSING')
        mode='schema'; self.assertEqual(self.act('Probe',providerId=MCP).json()['code'],'MINERU_MCP_SCHEMA_INCOMPATIBLE')
        mode='markdown'; plan=self.plan(MCP).json()
        self.assertEqual(plan['provider']['destination'],'mineru.net')
        self.assertEqual(self.act('Start',planId=plan['planId']).status_code,409)
        self.assertEqual(trace.count('tools/call'),0)
        for mode,expected in [('markdown',0),('structured',1),('timeout',None)]:
            settings[MCP]['deploymentId']=mode
            settings[MCP]['mode']='flash' if mode=='markdown' else 'precision'
            self.settings.write_bytes(canonical(settings))
            plan=self.plan(MCP).json()
            job=self.act('Start',planId=plan['planId'],uploadConsent=True).json()['jobId']
            result=self.status(job)
            if expected is None:
                self.assertEqual(result['files'][0]['state'],'submission-unknown')
                self.assertFalse(self.plan(MCP).json()['startAvailable'])
            else:
                self.assertTrue(result['ready'])
                self.assertEqual(self.act('Preview',jobId=job).json()['enhancement']['files'][0]['verifiedPages'],expected)
        self.assertEqual(trace.count('tools/call'),3)


if __name__=='__main__':
    unittest.main()
