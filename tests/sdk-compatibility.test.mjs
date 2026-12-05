import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {bindHostDependencies} from '../trial/host-dependencies.mjs';
import {satisfiesRange} from '../trial/version-range.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)));
const require=createRequire(import.meta.url);
const SDK=['@deepseek-ai/dsh-tools','@deepseek-ai/dsh-llm'];
test('the declared range is one the pinned build SDK satisfies',()=>{
 for(const name of SDK){
  const supported=pkg.peerDependencies[name];
  assert.match(supported,/<0\.3\.0-0$/,`${name} must refuse the next minor line explicitly`);
  assert.ok(satisfiesRange(pkg.devDependencies[name],supported),`${name} build SDK must satisfy its own range`);
  assert.equal(require(name+'/package.json').version,pkg.devDependencies[name]);
 }
});
test('the declaration accepts the verified hosts and refuses everything outside them',()=>{
 const supported=pkg.peerDependencies['@deepseek-ai/dsh-tools'];
 for(const version of ['0.2.2-rc.1','0.2.2-rc.5','0.2.3-alpha.2','0.2.3'])assert.ok(satisfiesRange(version,supported),`${version} is a verified target`);
 for(const version of ['0.2.1-rc.5','0.2.1','0.2.0-rc.2','0.3.0-0','0.3.0','1.0.0'])assert.ok(!satisfiesRange(version,supported),`${version} is outside the declaration`);
});
test('an old host is refused before staging any SDK binding',t=>{
 const base=resolve('.local/compat-sdk-tests');mkdirSync(base,{recursive:true});const root=mkdtempSync(join(base,'case-'));
 t.after(()=>{assert.equal(resolve(root,'..'),base);rmSync(root,{recursive:true,force:true});});
 const app=join(root,'app'),host=join(root,'host');mkdirSync(app);mkdirSync(join(host,'node_modules/@deepseek-ai/dsh-tools'),{recursive:true});
 writeFileSync(join(app,'package.json'),JSON.stringify({peerDependencies:{'@deepseek-ai/dsh-tools':pkg.peerDependencies['@deepseek-ai/dsh-tools']}}));
 writeFileSync(join(host,'node_modules/@deepseek-ai/dsh-tools/package.json'),JSON.stringify({name:'@deepseek-ai/dsh-tools',version:'0.2.0-rc.2'}));
 assert.throws(()=>bindHostDependencies(app,join(host,'entry.js')),/expected >=0\.2\.2-rc\.1 <0\.3\.0-0, got 0\.2\.0-rc\.2/);
});
test('a host runtime inside the range is bound even when its peer version differs from the build SDK',t=>{
 const base=resolve('.local/compat-sdk-tests');mkdirSync(base,{recursive:true});const root=mkdtempSync(join(base,'case-'));
 t.after(()=>{assert.equal(resolve(root,'..'),base);rmSync(root,{recursive:true,force:true});});
 const app=join(root,'app'),host=join(root,'host');
 mkdirSync(join(app,'lib'),{recursive:true});
 mkdirSync(join(host,'node_modules/@deepseek-ai/dsh-tools'),{recursive:true});
 mkdirSync(join(host,'node_modules/@deepseek-ai/dsh-app-boot'),{recursive:true});
 writeFileSync(join(host,'package.json'),JSON.stringify({name:'@deepseek-ai/dsh',version:'0.2.3-alpha.2'}));
 writeFileSync(join(app,'package.json'),JSON.stringify({type:'module',peerDependencies:{'@deepseek-ai/dsh-tools':pkg.peerDependencies['@deepseek-ai/dsh-tools']}}));
 writeFileSync(join(app,'lib/index.js'),'import {tool} from "@deepseek-ai/dsh-tools"; if (tool !== 7) throw Error("bad peer");');
 writeFileSync(join(host,'node_modules/@deepseek-ai/dsh-tools/package.json'),JSON.stringify({name:'@deepseek-ai/dsh-tools',version:'0.2.3-alpha.2',type:'module',exports:{'.':'./index.js','./package.json':'./package.json'}}));
 writeFileSync(join(host,'node_modules/@deepseek-ai/dsh-tools/index.js'),'export const tool = 7;');
 writeFileSync(join(host,'node_modules/@deepseek-ai/dsh-app-boot/package.json'),JSON.stringify({name:'@deepseek-ai/dsh-app-boot',version:'0.2.3-alpha.2',exports:{'./package.json':'./package.json'}}));
 assert.deepEqual(bindHostDependencies(app,join(host,'entry.js')),['@deepseek-ai/dsh-tools']);
});
