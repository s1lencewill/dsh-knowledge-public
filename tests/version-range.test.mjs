import test from 'node:test';
import assert from 'node:assert/strict';
import semver from 'semver';
import {compareVersions, parseVersion, satisfiesRange} from '../trial/version-range.mjs';

// The shipped check cannot import `semver` (the release archive carries no dependency tree), so this
// table proves the local implementation answers like the host's own `semver.satisfies(..., { includePrerelease: true })`
// for the declarations this plugin uses - including the prerelease ordering the host relies on.
const RANGES = [
  '>=0.2.2-rc.1 <0.3.0-0',
  '>=0.2.2-rc.5 <0.3.0-0 || >=0.2.3-alpha.1 <0.3.0-0',
  '0.2.3-alpha.2',
  '<0.2.3',
  '>=0.2.2',
];
const VERSIONS = [
  '0.1.7-rc.2', '0.2.0-rc.2', '0.2.1-rc.5', '0.2.1', '0.2.2-rc.1', '0.2.2-rc.5', '0.2.2',
  '0.2.3-0', '0.2.3-alpha.1', '0.2.3-alpha.2', '0.2.3-beta.1', '0.2.3-rc.1', '0.2.3', '0.2.4',
  '0.3.0-0', '0.3.0', '0.10.0', '1.0.0',
];
test('the local range check answers exactly like semver with includePrerelease',()=>{
 for(const range of RANGES)for(const version of VERSIONS){
  assert.equal(satisfiesRange(version,range),semver.satisfies(version,range,{includePrerelease:true}),`${version} vs ${range}`);
 }
});
test('prerelease ordering follows SemVer precedence',()=>{
 const order=['0.2.3-0','0.2.3-alpha.1','0.2.3-alpha.2','0.2.3-beta.1','0.2.3-rc.1','0.2.3'];
 for(let index=1;index<order.length;index+=1){
  assert.equal(compareVersions(parseVersion(order[index-1]),parseVersion(order[index])),-1,`${order[index-1]} < ${order[index]}`);
  assert.equal(compareVersions(parseVersion(order[index]),parseVersion(order[index-1])),1,`${order[index]} > ${order[index-1]}`);
 }
 assert.equal(compareVersions(parseVersion('0.2.3+abc'),parseVersion('0.2.3+def')),0,'build metadata is not precedence');
});
test('a range this parser cannot read is an error, never a silent pass or refusal',()=>{
 for(const range of ['^0.2.2','~0.2.2','0.2.x','>=0.2.2 <0.3.0 || *','0.2.2 - 0.3.0','workspace:^','   ',''])assert.throws(()=>satisfiesRange('0.2.3-alpha.2',range),/VERSION_RANGE_UNSUPPORTED|VERSION_INVALID/);
 assert.throws(()=>satisfiesRange('not-a-version','>=0.2.2'),/VERSION_INVALID/);
});
