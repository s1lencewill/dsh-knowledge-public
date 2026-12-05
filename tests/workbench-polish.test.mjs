import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PanelSettings} from '../lib/panel.js';
const source=readFileSync(new URL('../ui/source-card.js',import.meta.url),'utf8');
let api;
new Function('window',source.replace('exports.apply = apply;','exports.followSession=followSession; exports.createPanelStore=createPanelStore; exports.apply=apply;'))
 ({__ModuleLoader__:{load:spec=>api=spec.factory(()=>({createElement(){}}))}});
const row=(seq,type,data={})=>({event:{seq,type,data}});
test('legacy first-call settings, new knowledge calls and replay never open the right bar',async()=>{
 const opens=[],listeners=new Map();
 let mounted='session-a',switchSession;
 const trees=api.createPanelStore();
 const runtime={autoOpenMode:'first-call',trees,sidebar:{mounted:{getSnapshot:()=>mounted,subscribe:fn=>{switchSession=fn;return ()=>{};}},openTab:id=>opens.push(id)}};
 const history=[row(1,'turn/start'),row(2,'tool/call',{name:'knowledge_read'})];
 const release=api.followSession(runtime,{retain:id=>{
  let entries=id==='session-a'?history:[];
  return {release(){},ready:Promise.resolve({eventSource:{getSnapshot:()=>({entries}),subscribe:fn=>{
   listeners.set(id,next=>{entries=next;fn();});
   return ()=>{};
  }}})};
 }});
 await Promise.resolve();
 assert.equal(trees.snapshot('session-a').kind,'tree');
 listeners.get('session-a')([...history,row(3,'turn/start'),row(4,'tool/call',{name:'knowledge_search'})]);
 mounted='session-b';switchSession();
 await Promise.resolve();
 listeners.get('session-a')(history);
 listeners.get('session-b')([row(5,'assistant/message'),row(6,'tool/call',{name:'knowledge_search'})]);
 assert.equal(trees.snapshot('session-b').kind,'tree');
 release();
 assert.deepEqual(opens,[]);
});
test('instance preference persists without resetting quota or other sessions',()=>{const dir=mkdtempSync(join(tmpdir(),'kw-polish-'));try{const file=join(dir,'settings.json');const s=new PanelSettings(file);s.set('session-a',12);s.setAutoOpen('manual');const n=new PanelSettings(file);assert.equal(n.autoOpenMode,'manual');assert.equal(n.get('session-a'),12);assert.equal(n.get('session-b'),6);for(const bad of ['anything',['manual'],{},null,true,1])assert.throws(()=>n.setAutoOpen(bad));n.set('session-b',8);assert.equal(new PanelSettings(file).autoOpenMode,'manual');}finally{rmSync(dir,{recursive:true,force:true});}});
test('polish keeps explicit semantic boundary and namespace styles',()=>{assert.doesNotMatch(source,/对应的支持候选范围/);assert.match(source,/引用 \[/);assert.match(source,/回答引用/);assert.match(source,/会话资料/);assert.match(source,/查看本回答的 /);assert.match(source,/kw-answer-entry:focus-visible/);});

