import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {posix} from 'node:path';
import test from 'node:test';
import {parse} from 'acorn';
import ts from 'typescript';

function runtimeGraph(){
  // Enumerate source names to ignore obsolete files left by incremental builds.
  // Read emitted JS so type-only dependencies do not count as runtime edges.
  const sources=readdirSync(new URL('../src/',import.meta.url),{recursive:true});
  const graph=new Map();
  for(const path of sources.sort()){
    if(!path.endsWith('.ts')||path.endsWith('.d.ts'))continue;
    const file=path.replaceAll('\\','/').replace(/\.ts$/,'.js');
    const code=readFileSync(new URL('../dist/'+file,import.meta.url),'utf8');
    const {body}=parse(code,{ecmaVersion:'latest',sourceType:'module'});
    const imports=body.map(node=>node.source?.value).filter(name=>name?.startsWith('.'));
    graph.set(file,imports.map(name=>posix.join(posix.dirname(file),name)));
  }
  return graph;
}

const graph=runtimeGraph();

const independentLayers=['memory','business','b1','tools','b2'];
function forbidden(layer,target){
  if(layer==='policy')return target!=='policy';
  if(target==='core')return true;
  if(layer==='b2')return ['business','memory','tools'].includes(target);
  if(layer==='tools'&&target==='b1')return true;
  return (layer==='tools'||layer==='b1')&&['business','memory','b2'].includes(target);
}

test('source imports including type-only contracts respect layer boundaries',()=>{
  const violations=[];
  for(const file of graph.keys()){
    const layer=file.split('/')[0];
    if(layer!=='policy'&&!independentLayers.includes(layer))continue;
    const source=file.replace(/\.js$/,'.ts');
    const code=readFileSync(new URL('../src/'+source,import.meta.url),'utf8');
    for(const {fileName} of ts.preProcessFile(code).importedFiles){
      if(!fileName.startsWith('.'))continue;
      const target=posix.join(posix.dirname(source),fileName).split('/')[0];
      if(forbidden(layer,target)||layer==='b2'&&source!=='b2/app.ts'&&target==='b1'){
        violations.push(source+' -> '+fileName);
      }
    }
  }
  assert.deepEqual(violations,[]);
});

test('configuration storage does not load HTTP routes or model adapters',()=>{
  const paths=new Map([['b2/repository.js',['b2/repository.js']]]);
  for(const [file,path] of paths){
    for(const dependency of graph.get(file)){
      if(paths.has(dependency))continue;
      const next=[...path,dependency];
      assert.ok(dependency!=='b2/app.js'&&!dependency.startsWith('b1/'),next.join(' -> '));
      paths.set(dependency,next);
    }
  }
});

for(const layer of independentLayers)test(layer+' respects layer boundaries through static imports and re-exports',()=>{
  const paths=new Map();
  for(const file of graph.keys())if(file.startsWith(layer+'/'))paths.set(file,[file]);
  assert.ok(paths.size,'Missing layer '+layer);
  // Traverse each reachable module once and show the shortest offending chain.
  for(const [file,path] of paths){
    for(const dependency of graph.get(file)){
      if(paths.has(dependency))continue;
      const next=[...path,dependency];
      assert.ok(!forbidden(layer,dependency.split('/')[0]),next.join(' -> '));
      paths.set(dependency,next);
    }
  }
});

test('shared policy stays independent of application modules',()=>{
  const violations=[];
  for(const [file,imports] of graph){
    for(const dependency of imports){
      if(file.startsWith('policy/')&&!dependency.startsWith('policy/')){
        violations.push(file+' -> '+dependency);
      }
    }
  }
  assert.deepEqual(violations,[]);
});

test('server static runtime imports and re-exports are acyclic',()=>{
  const visited=new Set(),stack=[],cycles=[];
  function visit(file){
    const start=stack.indexOf(file);
    if(start!==-1){
      cycles.push([...stack.slice(start),file].join(' -> '));
      return;
    }
    if(visited.has(file))return;
    assert.ok(graph.has(file),'Missing local dependency '+file);
    visited.add(file);
    stack.push(file);
    for(const dependency of graph.get(file))visit(dependency);
    stack.pop();
  }
  for(const file of graph.keys())visit(file);
  assert.deepEqual(cycles,[]);
});
