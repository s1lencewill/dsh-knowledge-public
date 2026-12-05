"""Exercise the human routes and render a vector sample without remote providers."""
import base64
from io import BytesIO
import json
from pathlib import Path
import sys
import time
import unittest
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient
import httpx
from PIL import Image
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engine'))
import evidence
import mineru_cloud
import service
import onboarding_test


def sample_pdf(path, *, scan=False):
    writer = PdfWriter()
    page = writer.add_blank_page(400, 400)
    font = DictionaryObject({NameObject('/Type'):NameObject('/Font'), NameObject('/Subtype'):NameObject('/Type1'),
                             NameObject('/BaseFont'):NameObject('/Helvetica')})
    page[NameObject('/Resources')] = DictionaryObject({NameObject('/Font'):DictionaryObject({NameObject('/F1'):writer._add_object(font)})})
    graph = b'0 0 0 RG 2 w 70 130 m 70 330 l 70 130 m 350 130 l S 1 0 0 RG 4 w 70 160 m 160 180 235 345 350 270 c S '
    labels = (b'BT /F1 14 Tf 85 320 Td (Signal) Tj ET BT /F1 14 Tf 285 108 Td (Time) Tj ET '
              b'BT /F1 10 Tf 70 85 Td (Figure 1. Synthetic response curve from 10 to 40 seconds.) Tj ET '
              b'BT /F1 11 Tf 45 54 Td (The conditions for Figure 1 include a sealed vessel.) Tj ET')
    stream = DecodedStreamObject()
    stream.set_data(graph + (b'' if scan else labels))
    page[NameObject('/Contents')] = writer._add_object(stream)
    writer.write(path)


def result_zip(original=None, *, unsafe=False):
    image = BytesIO()
    Image.new('RGB', (30, 30), 'white').save(image, format='PNG')
    stream = BytesIO()
    with zipfile.ZipFile(stream,'w') as archive:
        if original is not None:
            archive.writestr('sample_origin.pdf',original)
        archive.writestr('sample.md','OCR transcription of the sealed vessel.')
        archive.writestr('images/figure.png',image.getvalue())
        archive.writestr('sample_content_list.json',json.dumps([
            {'type':'text','text':'Optical transcript of synthetic measurement.','page_idx':0},
            {'type':'image','img_path':'images/figure.png','bbox':[140,140,915,825],
             'img_caption':['Figure 1. The synthetic response curve.'],'page_idx':0},
        ]))
        if unsafe:
            archive.writestr('../outside.txt','escape')
    return stream.getvalue()


class PdfWorkflowTests(unittest.TestCase):
    setUp = onboarding_test.OnboardingTests.setUp
    preview = onboarding_test.OnboardingTests.preview
    publish = onboarding_test.OnboardingTests.publish

    def setup_routes(self):
        stack = patch.multiple(service, CONFIG=self.config, ONBOARDING=self.manager)
        stack.start()
        self.addCleanup(stack.stop)
        enhancer = service.pdf_enhancement.Enhancement()
        replacement = patch.object(service,'PDF_ENHANCEMENT',enhancer)
        replacement.start()
        self.addCleanup(replacement.stop)
        self.addCleanup(enhancer.pool.shutdown)
        model = patch.object(service.model_proxy,'provider_from_environment',side_effect=AssertionError('model access forbidden'))
        model.start()
        self.addCleanup(model.stop)
        self.client = TestClient(service.app)
        self.context = {'workspace':str(self.space),'session':'session-a'}
        self.headers = {'Authorization':'Bearer '+service.TOKEN}

    def post(self, route, **payload):
        return self.client.post(route,headers=self.headers,json={**self.context,**payload})

    def read(self, lib, title):
        catalog = self.post('/catalogue',libraryId=lib).json()['entries']
        record = next(v for v in catalog if v['fileName']==title)
        return self.post('/reads',libraryId=lib,fileHandle=record['fileHandle'],sourceVersion=record['sourceVersion']).json()

    def test_mixed_library_and_vector_page_from_signed_reference(self):
        self.setup_routes()
        source = self.root/'vector.pdf'
        sample_pdf(source)
        self.assertEqual(self.post('/library-admin',action='folders').json()['folders'][0]['name'],self.root.name)
        preflight = self.preview()
        self.assertTrue(next(v for v in preflight['quality'] if v['path']=='vector.pdf')['searchable'])
        lib = self.publish(preflight)['libraryId']
        read = self.read(lib,'vector.pdf')
        self.assertIn('Figure 1.',read['excerpt'])
        self.assertIn('sealed vessel',read['excerpt'])
        self.assertEqual(read['sourceCard']['location']['pdfPage'],1)
        self.assertIn('caption',read['sourceCard']['contentSources'])
        ref = read['sourceCard']['originalPageRef']
        inventory = self.post('/library-admin',action='inventory',libraryId=lib).json()['documents']
        self.assertEqual({row['format'] for row in inventory},{'Markdown','PDF'})
        document = next(row for row in inventory if row['name']=='vector.pdf')
        self.assertTrue(document['searchable'])
        self.assertFalse(document['enhanced'])
        self.assertEqual(self.post('/pdf-target',reference=ref,page=1).json(),
                         {'libraryId':lib,'documentId':document['enhanceId']})
        self.assertEqual(self.post('/pdf-target',reference=ref,page=1,workspace=str(self.root)).status_code,409)
        self.assertEqual(self.post('/pdf-target',reference=ref,page=2).status_code,409)
        self.assertEqual(self.post('/pdf-target',reference=ref,page=1,path=str(source)).status_code,422)
        page = self.post('/pdf-page',reference=ref,page=1).json()
        png = Image.open(BytesIO(base64.b64decode(page['image']))).convert('RGB')
        colors = set(png.get_flattened_data())
        self.assertIn((255,0,0),colors)
        self.assertIn((0,0,0),colors)
        self.assertFalse(page['cropped'])
        self.assertEqual(self.post('/pdf-page',reference=ref,page=2).status_code,409)
        self.assertEqual(self.post('/pdf-page',reference=ref,page=1,path=str(source)).status_code,422)
        self.assertEqual(self.post('/pdf-page',reference=ref,page=1,workspace=str(self.root)).status_code,409)
        sample_pdf(source,scan=True)
        self.assertEqual(self.post('/pdf-target',reference=ref,page=1).json()['code'],'PDF_ORIGINAL_CHANGED')
        self.assertEqual(self.post('/pdf-page',reference=ref,page=1).json()['code'],'PDF_ORIGINAL_CHANGED')
        self.publish(self.manager.preview(str(self.space),'session-a',library_id=lib))
        self.assertEqual(self.post('/pdf-page',reference=ref,page=1).json()['code'],'PDF_ORIGINAL_CHANGED')

    def test_scan_import_unmapped_even_with_an_unattested_original(self):
        self.setup_routes()
        source = self.root/'scan.pdf'
        sample_pdf(source,scan=True)
        preflight = self.preview()
        self.assertEqual(next(v for v in preflight['quality'] if v['path']=='scan.pdf')['emptyPages'],[1])
        lib = self.publish(preflight)['libraryId']
        row = self.post('/library-admin',action='pdfFiles',libraryId=lib).json()['pdfs'][0]
        def scan_inventory():
            inventory = self.post('/library-admin',action='inventory',libraryId=lib).json()['documents']
            return next(item for item in inventory if item['name']=='scan.pdf')
        self.assertFalse(scan_inventory()['searchable'])
        self.assertEqual(scan_inventory()['enhanceId'],row['id'])
        archive = self.space/'result.zip'
        params = {'action':'mineruImport','libraryId':lib,'documentIds':[row['id']],'archivePath':str(archive),'ocr':True}
        archive.write_bytes(result_zip(unsafe=True))
        self.assertEqual(self.post('/library-admin',**params).json()['code'],'MINERU_ARCHIVE_UNSAFE')
        archive.write_bytes(result_zip())
        self.publish(self.post('/library-admin',**params).json())
        self.assertTrue(scan_inventory()['searchable'])
        self.assertTrue(scan_inventory()['enhanced'])
        read = self.read(lib,'scan.pdf')
        self.assertEqual(read['sourceCard']['contentSources'],['ocr'])
        self.assertEqual(read['sourceCard']['location']['pageSource'],'unmapped')
        self.assertNotIn('originalPageRef',read['sourceCard'])
        archive.write_bytes(result_zip(source.read_bytes()))
        self.publish(self.post('/library-admin',**params).json())
        entry = next(v for v in self.post('/catalogue',libraryId=lib).json()['entries'] if v['fileName']=='scan.pdf')
        read = self.post('/reads',libraryId=lib,fileHandle=entry['fileHandle'],startLine=2,maxLines=2).json()
        self.assertEqual(read['sourceCard']['location']['pageSource'],'unmapped')
        self.assertNotIn('originalPageRef',read['sourceCard'])

    def test_enhancement_preview_separates_existing_and_new_results(self):
        self.setup_routes()
        original = self.root/'existing.pdf'
        sample_pdf(original,scan=True)
        (self.root/'new.pdf').write_bytes(original.read_bytes())
        lib = self.publish(self.preview())['libraryId']
        ids = {row['name']:row['id'] for row in self.post('/library-admin',action='pdfFiles',libraryId=lib).json()['pdfs']}
        archive = self.space/'result.zip'
        archive.write_bytes(result_zip())
        first = self.post('/library-admin',action='mineruImport',libraryId=lib,documentIds=[ids['existing.pdf']],
                          archivePath=str(archive)).json()
        self.assertEqual(self.publish(first)['enhancedFiles'],['existing.pdf'])
        library = next(row for row in service.libraries(str(self.space)) if row['id']==lib)
        key = library['pdfEnhancements']['existing.pdf']
        both = self.manager.preview(str(self.space),'session-a',library_id=lib,
                                    enhancements={'existing.pdf':key,'new.pdf':key})
        self.assertEqual(both['alreadyEnhancedFiles'],['existing.pdf'])
        self.assertEqual(both['enhancedFiles'],['new.pdf'])
        self.assertFalse(both['unchangedEnhancements'])
        result = self.publish(both)
        self.assertEqual(result['alreadyEnhancedFiles'],['existing.pdf'])
        self.assertEqual(result['enhancedFiles'],['new.pdf'])
        self.assertIn('OCR transcription of the sealed vessel.',self.read(lib,'new.pdf')['excerpt'])

    def test_cloud_plan_cancel_timeout_resume_and_cache(self):
        self.setup_routes()
        source = self.root/'scan.pdf'
        sample_pdf(source,scan=True)
        lib = self.publish(self.preview())['libraryId']
        row = self.post('/library-admin',action='pdfFiles',libraryId=lib).json()['pdfs'][0]
        requests = []
        result = result_zip()
        state = {'poll':'waiting','id':None}

        def transport(req):
            requests.append((req.method,req.url.host))
            if req.method == 'POST':
                state['id'] = json.loads(req.content)['files'][0]['data_id']
                return httpx.Response(200,json={'code':0,'data':{'batch_id':'task1','file_urls':['https://mineru.oss-cn-shanghai.aliyuncs.com/upload']}})
            if req.method == 'PUT':
                self.assertNotIn('Authorization',req.headers)
                self.assertEqual(req.content,source.read_bytes())
                raise httpx.ReadTimeout('response lost')
            if req.url.host == 'mineru.net':
                return httpx.Response(200,json={'code':0,'data':{'extract_result':[{'data_id':state['id'],'state':state['poll'],
                    'full_zip_url':'https://cdn-mineru.openxlab.org.cn/result.zip'}]}})
            self.assertNotIn('Authorization',req.headers)
            return httpx.Response(200,content=result)

        cache = self.manager.pdf_cache
        cache.provider = lambda token: mineru_cloud.Official(token,transport=httpx.MockTransport(transport))
        (self.data/'mineru-token.txt').write_text('synthetic-mineru-placeholder')
        key = cache.key(evidence.digest(source.read_bytes()),True)
        def plan():
            return self.post('/library-admin',action='mineruPlan',libraryId=lib,documentIds=[row['id']]).json()
        def action(name, plan_id, **kwargs):
            return self.post('/library-admin',action=name,libraryId=lib,planId=plan_id,**kwargs)
        def wait(target):
            for _ in range(100):
                if cache.state(key)['state']==target:
                    return
                time.sleep(.025)
            self.fail(cache.state(key))
        first = plan()
        self.assertEqual(first['uploadCount'],1)
        self.assertEqual(action('mineruStart',first['planId'],consent=True).json()['code'],'MINERU_UPLOAD_CONSENT_REQUIRED')
        self.assertEqual(action('mineruCancel',first['planId']).status_code,200)
        self.assertEqual(action('mineruStart',first['planId'],uploadConsent=True).status_code,409)
        self.assertEqual(requests,[])
        self.assertEqual(action('mineruStart',plan()['planId'],uploadConsent=True).status_code,200)
        wait('paused')
        state['poll']='done'
        resumed=plan()
        self.assertEqual(resumed['uploadCount'],0)
        self.assertEqual(action('mineruStart',resumed['planId'],uploadConsent=True).status_code,200)
        wait('succeeded')
        self.assertEqual([m for m,_ in requests],['POST','PUT','GET','GET'])
        self.assertEqual(plan()['files'][0]['action'],'cached')
        preview = self.post('/library-admin',action='mineruApply',libraryId=lib,documentIds=[row['id']]).json()
        self.publish(preview)
        self.publish(self.manager.preview(str(self.space),'session-a',library_id=lib))
        self.assertEqual([m for m,_ in requests],['POST','PUT','GET','GET'])
        self.assertIn('Optical transcript',self.read(lib,'scan.pdf')['excerpt'])
