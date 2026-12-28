import assert from 'node:assert/strict';
import test from 'node:test';
import {validWorkspaceQuery} from '../src/browser/workspace.ts';

const accepts=(query:object)=>validWorkspaceQuery({operation:'read',targetId:'tab-5',targetStamp:'stamp',query});

test('native outline uses section pagination and cannot filter find matches',()=>{
  assert.equal(accepts({kind:'outline',offset:0,headingsOnly:true}),false);
  assert.equal(accepts({kind:'outline',offset:20}),false);
  assert.equal(accepts({kind:'outline',offset:0,sectionIndex:20}),true);
  assert.equal(accepts({kind:'outline',offset:0,sectionIndex:0}),true);
});
test('native text search and section reading keep distinct selectors',()=>{
  const query={kind:'find',offset:0,text:'Diet'};
  assert.equal(accepts({...query,headingsOnly:false}),true);
  assert.equal(accepts({...query,headingsOnly:true}),true);
  assert.equal(accepts({...query,sectionIndex:0}),false);
  assert.equal(accepts({...query,kind:'read'}),false);
  assert.equal(accepts({kind:'read',offset:0,headingsOnly:false}),false);
  assert.equal(accepts({kind:'read',offset:22300,sectionIndex:9}),true);
});
test('version and section limits match Native without turning references into authority',()=>{
  const query={kind:'read',offset:0};
  assert.equal(accepts({...query,contentVersion:'old'}),false);
  assert.equal(accepts({...query,contentVersion:'A'.repeat(64)}),false);
  assert.equal(accepts({...query,contentVersion:'3'.repeat(64),sectionIndex:99999}),true);
  assert.equal(accepts({...query,sectionIndex:100000}),false);
});
