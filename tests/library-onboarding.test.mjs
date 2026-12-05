import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {LibrarySelection} from '../lib/selection.js';
import {LibraryPanel} from '../lib/library-panel.js';
import {protocolText} from '../lib/protocol.js';

test('workspace defaults apply to new sessions only; explicit choices and none survive reload',()=>{
 const dir=mkdtempSync(join(tmpdir(),'onboarding-'));
 try {
  const file=join(dir,'selection.json'),s=new LibrarySelection(500,file),space=dir;
  s.observe('old',space,Date.now()-10000);s.setDefault(space,'A');
  s.observe('new',space,Date.now()+1000);assert.equal(s.get('new'),'A');assert.equal(s.get('old'),undefined);
  s.setDefault(space,'B');assert.equal(s.get('new'),'A');s.observe('newer',space,Date.now()+2000);assert.equal(s.get('newer'),'B');
  s.use('old','A');s.clear('new');const reload=new LibrarySelection(500,file);
  reload.observe('new',space,Date.now()+2000);assert.equal(reload.get('new'),undefined);assert.equal(reload.get('old'),'A');
  assert.equal(reload.origin('newer'),'workspace-default');assert.equal(reload.origin('old'),'session');assert.equal(reload.origin('new'),null);
  reload.observe('restored-unseen',space,Date.now()-100000);assert.equal(reload.get('restored-unseen'),undefined);
 } finally{rmSync(dir,{recursive:true,force:true});}
});
test('panel and commands share selection; forged browser workspace and hidden libraries refused',async()=>{
 const old=globalThis.fetch,s=new LibrarySelection(),panel=new LibraryPanel(s,()=>({url:'http://127.0.0.1:19999',token:'synthetic-token-abcdefghijklmnopqrstuvwxyz'}));
 panel.sessions={get:id=>id==='session-a'?{header:{cwd:process.cwd(),createdAt:Date.now()}}:null};let sent=[];
 try{
  globalThis.fetch=async(url,options)=>{
   assert.equal(url,'http://127.0.0.1:19999/library-admin');const body=JSON.parse(options.body);sent.push(body);
   assert.equal(body.workspace,process.cwd());return {ok:true,json:async()=>({libraries:[{id:'A',name:'A',documents:2,state:'ready'}]})};
  };
  await panel.act('session-a',{libraryAction:'select',libraryId:'A'});assert.equal(s.get('session-a'),'A');
  await assert.rejects(panel.act('session-a',{libraryAction:'select',libraryId:'B'}),/LIBRARY_NOT_VISIBLE/);
  await assert.rejects(panel.act('session-a',{libraryAction:'select',libraryId:'A',workspace:'forged'}),/INVALID_LIBRARY_ACTION/);
  await assert.rejects(panel.project('session-missing'),/SESSION_UNAVAILABLE/);
  assert.equal(sent.some(v=>v.action==='preview'),false);assert.equal(sent.some(v=>v.action==='publish'),false);
  const original=s.get('session-a');await panel.act('session-a',{libraryAction:'default',libraryId:null});assert.equal(s.get('session-a'),original);
 }finally{globalThis.fetch=old;}
});
test('changing session scope preserves captured dispatch and rejects later other-library calls',()=>{
 const s=new LibrarySelection();s.use('a','A');const dispatched=s.get('a');s.assertAllowed('a','A');
 s.use('a','B');assert.equal(dispatched,'A');assert.throws(()=>s.assertAllowed('a','A'));s.assertAllowed('a','B');
});
test('a delayed confirmation fences new calls only in its session and failure preserves scope',async()=>{
 const s=new LibrarySelection();s.use('a','before');s.use('b','separate');
 const deferred=Promise.withResolvers();const change=s.change('a',()=>deferred.promise);
 assert.throws(()=>s.assertAllowed('a','before'),/awaiting confirmation/);
 s.assertAllowed('b','separate');
 await assert.rejects(s.change('a',async()=>'supersede'),/SELECTION_BUSY/);
 deferred.reject(Error('service offline'));
 await assert.rejects(change,/service offline/);
 assert.equal(s.get('a'),'before');s.assertAllowed('a','before');
});
test('an accidental question is only available to its session and dismissal is scoped to its receipt',async()=>{
 const panel=new LibraryPanel(new LibrarySelection(),()=>{throw Error('No service request expected');});
 panel.sessions={get:()=>({header:{cwd:process.cwd(),createdAt:Date.now()}})};
 panel.openComposer('session-a','two lines\nwith exact whitespace  ');
 const action={libraryAction:'composerIntent'};
 assert.equal((await panel.act('session-b',action)).intent,null);
 let {intent}=await panel.act('session-a',action);
 assert.equal(intent.question,'two lines\nwith exact whitespace  ');
 await panel.act('session-b',{libraryAction:'dismissComposerIntent',intentId:intent.id});
 assert.equal((await panel.act('session-a',action)).intent.id,intent.id);
 await panel.act('session-a',{libraryAction:'dismissComposerIntent',intentId:intent.id});
 assert.equal((await panel.act('session-a',action)).intent,null);
});
test('coverage guidance distinguishes inventory, source hierarchy and incomparable systems',()=>{
 const text=protocolText();
 assert.doesNotMatch(text,/first two calls is the intended|summarise the whole collection.*call knowledge_list_documents/s);
 for(const phrase of ['uncovered dimensions','original research','Listed document counts','Different systems','execution failed','not full-text coverage'])assert.ok(text.includes(phrase),phrase);
 const index=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');assert.doesNotMatch(index,/coverage is complete/);
});

test('failed persistence leaves both memory and disk at the previous selection',()=>{
 const dir=mkdtempSync(join(tmpdir(),'onboarding-fail-'));
 try {
  const file=join(dir,'selection.json'),s=new LibrarySelection(500,file);s.use('a','A');const bytes=readFileSync(file,'utf8');
  mkdirSync(file+'.tmp');assert.throws(()=>s.use('a','B'),/SELECTION_NOT_SAVED/);
  assert.equal(s.get('a'),'A');assert.equal(readFileSync(file,'utf8'),bytes);
  assert.throws(()=>s.setDefault(dir,'B'),/SELECTION_NOT_SAVED/);assert.equal(s.defaultFor(dir),null);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('management errors discard arbitrary response text and unknown code-shaped secrets',async()=>{
 const old=globalThis.fetch,p=new LibraryPanel(new LibrarySelection(),()=>({url:'http://127.0.0.1:19999',token:'synthetic-token-abcdefghijklmnopqrstuvwxyz'}));
 p.sessions={get:()=>({header:{cwd:process.cwd(),createdAt:Date.now()}})};
 try {globalThis.fetch=async()=>({ok:false,json:async()=>({code:'PRIVATE_ALPHA_SECRET',detail:'private/source/path'})});
 await assert.rejects(p.project('session-a'),e=>e.message==='LIBRARY_ACTION_FAILED');
 }finally{globalThis.fetch=old;}
});

test('an action cannot smuggle irrelevant folder or consent parameters into selection',async()=>{
 const p=new LibraryPanel(new LibrarySelection(),()=>{throw Error('HTTP must not happen');});
 p.sessions={get:()=>({header:{cwd:process.cwd()}})};
 await assert.rejects(p.act('session-a',{libraryAction:'select',libraryId:'A',root:process.cwd()}),/INVALID_LIBRARY_ACTION/);
 await assert.rejects(p.act('session-a',{libraryAction:'preview',libraryId:'A',root:process.cwd()}),/INVALID_LIBRARY_ACTION/);
});

test('PDF preview discovers only current-session read_pdf result metadata, without forwarding message text', async()=>{
  const old=globalThis.fetch;
  const panel=new LibraryPanel(new LibrarySelection(),()=>({url:'http://127.0.0.1:19999',token:'synthetic-token-abcdefghijklmnopqrstuvwxyz'}));
  const fileId='mf_'+'4'.repeat(28)+'_0';
  const receipt=(toolCallId,ch,isError=false)=>({type:'tool/result',data:{message:{role:'tool',toolCallId,isError,content:[{type:'text',text:'private PDF content'}]},meta:{result_id:'mr_'+ch.repeat(32),file_ids:[fileId]}}});
  const call=(callId,name)=>({type:'tool/call',data:{callId,name}});
  const events=[call('seed','read_pdf'),receipt('seed','a'),call('other','another_tool'),receipt('other','b'),
    {type:'assistant/message',data:receipt('spoof','c').data},call('error','read_pdf'),receipt('error','d',true),
    call('actual','read_pdf'),receipt('actual','e')];
  const header={cwd:process.cwd()};
  panel.sessions={get:id=>id==='current'?{header,seq:events.length,firstLiveSeq:events.length,inheritedEventCount:2,eventAt:i=>events[i]}:{header,seq:0}};
  const requests=[];
  globalThis.fetch=async(url, options)=>{requests.push(JSON.parse(options.body));return {ok:true,json:async()=>({planId:'synthetic'})};};
  const request={libraryAction:'providerPlan',libraryId:'A',providerId:'dsh-pdf-mineru',documentIds:['doc']};
  try {
    await panel.act('current',request);
    assert.deepEqual(requests[0].dshResults,[{resultId:'mr_'+'e'.repeat(32),fileId}]);
    assert.doesNotMatch(JSON.stringify(requests[0]),/private PDF content/);
    await panel.act('empty',request);
    assert.deepEqual(requests[1].dshResults,[]);
    await panel.act('current',{...request,resultKey:'f'.repeat(64)});
    assert.equal(requests[2].dshResults,undefined);
    await assert.rejects(panel.act('current',{...request,dshResults:requests[0].dshResults}),/INVALID_LIBRARY_ACTION/);
    assert.equal(requests.length,3);
  } finally {globalThis.fetch=old;}
});

test('PDF status distinguishes expired credentials, background failure, and successful original-page views', async()=>{
  const old=globalThis.fetch;
  const panel=new LibraryPanel(new LibrarySelection(),()=>({url:'http://127.0.0.1:19999',token:'synthetic-token-abcdefghijklmnopqrstuvwxyz'}));
  const header={cwd:process.cwd()};
  const auth={type:'tool/result',data:{message:{role:'tool',toolCallId:'read',isError:true,content:[{type:'text',text:'Official MinerU authentication failed (401): user token expired; synthetic private detail'}]}}};
  const call=(callId,args={})=>({type:'tool/call',data:{name:'read_pdf',callId,arguments:JSON.stringify(args)}});
  const events=[{type:'job/registered',data:{kind:'mineru',owner:'a'}},
    {type:'job/settled',data:{kind:'mineru',owner:'a',status:'failed',detail:'AUTHENTICATION_FAILED'}},call('read'),auth,
    call('page',{view:'page'}),{type:'tool/result',data:{message:{role:'tool',toolCallId:'page'},meta:{result_id:'mr_page_example',renderer:'local'}}},
    {type:'job/settled',data:{kind:'mineru',owner:'other',status:'completed'}}];
  const req={libraryAction:'providerProbe',libraryId:'A',providerId:'dsh-pdf-mineru'};
  panel.sessions={get:id=>id==='a'?{header,seq:events.length,eventAt:i=>events[i]}:{header,seq:0}};
  const outbound=[];
  globalThis.fetch=async(url, options)=>{outbound.push(options.body);return {ok:true,json:async()=>({available:true})};};
  try {
    const answer=await panel.act('a',req);
    assert.deepEqual(answer.sessionActivity,{state:'token-expired',localPages:1,resultCount:0});
    assert.doesNotMatch(JSON.stringify([answer,outbound]),/private detail|user token expired/);
    const empty=await panel.act('other',req);
    assert.deepEqual(empty.sessionActivity,{state:'none',localPages:0,resultCount:0});
    events.push({type:'job/settled',data:{kind:'mineru',owner:'a',status:'completed'}});
    assert.equal((await panel.act('a',req)).sessionActivity.state,'collect-result');
    events.push(call('archive'),{type:'tool/result',data:{message:{role:'tool',toolCallId:'archive',isError:true,
      content:[{type:'text',text:'Failed to download result archive: connection reset (ECONNRESET) synthetic private URL'}]}}});
    const failed=await panel.act('a',req);
    assert.deepEqual(failed.sessionActivity,{state:'archive-download-failed',localPages:1,resultCount:0});
    const preview=await panel.act('a',{...req,libraryAction:'providerPlan',documentIds:['pdf-a']});
    assert.deepEqual(JSON.parse(outbound.at(-1)).dshResults,[]);
    assert.doesNotMatch(JSON.stringify([failed,preview,outbound]),/synthetic private URL/);
  } finally {globalThis.fetch=old;}
});

test('direct cloud requires an explicit plan confirmation and keeps the dedicated credential out of responses', async()=>{
  const old=globalThis.fetch;
  const panel=new LibraryPanel(new LibrarySelection(),()=>({url:'http://127.0.0.1:19999',token:'synthetic-service-token-abcdefghijklmnopqrstuvwxyz'}));
  panel.sessions={get:()=>({header:{cwd:process.cwd()}})};
  const secret='synthetic-mineru-direct-token';
  const requests=[], refs=[];
  let configured=false;
  panel.credentials={
    describe:async ref=>{refs.push(ref);return {configured,writable:true,masked:'must-not-be-returned'};},
    resolve:async ref=>{refs.push(ref);return configured?{value:secret}:undefined;},
    set:async(ref,value)=>{refs.push(ref);assert.equal(value,secret);configured=true;},
  };
  globalThis.fetch=async(url, options)=>{
    requests.push([url,JSON.parse(options.body),options.headers]);
    return {ok:true,json:async()=>({available:true,tokenConfigured:false})};
  };
  const cloud={libraryId:'A',providerId:'mineru-cloud'};
  const start={libraryAction:'providerStart',...cloud,planId:'kpplan-'+'a'.repeat(32)};
  try {
    const initial=await panel.act('a',{libraryAction:'providerProbe',...cloud});
    assert.equal(initial.tokenConfigured,false);
    assert.equal(initial.canSaveToken,true);
    assert.doesNotMatch(JSON.stringify(initial),/must-not-be-returned/);
    await assert.rejects(panel.act('a',{libraryAction:'providerCloudCredential',...cloud,token:secret}),/INVALID_LIBRARY_ACTION/);
    await assert.rejects(panel.act('a',{libraryAction:'providerCloudCredential',libraryId:'A',token:secret+'\n'}),/MINERU_CREDENTIAL_INVALID/);
    const stored=await panel.act('a',{libraryAction:'providerCloudCredential',libraryId:'A',token:secret});
    assert.equal(stored.tokenConfigured,true);
    await panel.act('a',{libraryAction:'providerPlan',...cloud,documentIds:['doc']});
    await panel.act('a',{...start,uploadConsent:false});
    assert.doesNotMatch(JSON.stringify([stored,requests]),new RegExp(secret));
    const submitted=await panel.act('a',{...start,uploadConsent:true});
    const [url,body,headers]=requests.at(-1);
    assert.equal(url,'http://127.0.0.1:19999/library-admin');
    assert.equal(headers['X-Knowledge-Mineru-Token'],secret);
    assert.equal(body.session,'a');
    assert.doesNotMatch(JSON.stringify([body,submitted]),new RegExp(secret));
    assert.ok(refs.every(ref=>ref==='DSH_KNOWLEDGE_MINERU_TOKEN'));
  } finally {globalThis.fetch=old;}
});
