import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {PanelSettings, fenceRejection, registerPanelBridge} from '../lib/panel.js';

// DSH 0.2.2 shipped `connection.requestRejection`; 0.2.3 removed it and moved the same fence into the
// web server's authorize pipeline, so a route that is reached has already been fenced. Reading only the
// retired method threw inside the route and the host answered a bodyless 400 (the desktop panel showed
// "状态接口不可用" while the tools worked).
const request = {headers: {host: '127.0.0.1:1'}};
test('the 0.2.2 request fence is used verbatim when present',()=>{
 assert.equal(fenceRejection({requestRejection:()=>403},request),403);
 assert.equal(fenceRejection({requestRejection:()=>undefined},request),undefined);
});
test('a host without the request fence is admitted: its webserver pipeline owns the fence',()=>{
 assert.equal(fenceRejection({admit:()=>({rejection:503})},request),undefined,'admit is not a drop-in replacement');
 assert.equal(fenceRejection({},request),undefined);
 assert.equal(fenceRejection(undefined,request),undefined);
});
test('a request fence that throws is refused rather than crashing the route into a bodyless 400',()=>{
 assert.equal(fenceRejection({requestRejection:()=>{throw Error('boom');}},request),503);
});
test('the route answers through the 0.2.3 host instead of throwing',async()=>{
 let handler;
 const ctx={inject:(_names,cb)=>cb({effect:fn=>fn(),
   webServer:{register:row=>{handler=row.handler;return()=>{};}},
   connection:{admit:()=>({peer:{id:'peer'}})}})};
 registerPanelBridge(ctx,new PanelSettings(),()=>({url:'http://127.0.0.1:1',token:'t'.repeat(24)}),undefined,undefined,undefined,undefined,null);
 const req=Readable.from([]);Object.assign(req,{method:'GET',url:'/knowledge-panel?sessionId=session-test',headers:{host:'127.0.0.1:1'}});
 let text;const res={statusCode:200,setHeader(){},end(value){text=value;}};
 await handler(req,res);
 assert.equal(res.statusCode,200);
 assert.equal(JSON.parse(text).service,'unreachable','the route answers with the health projection, not a crash');
});
