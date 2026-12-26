import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {parse} from 'acorn';

export function appSource(name){
  return readFileSync(new URL('../../frontend/'+name+'.js',import.meta.url),'utf8');
}

// Load the same classic script as the phone. A test supplies its own page APIs and collaborators.
export function appFactory(name,globals={}){
  const script=appSource(name);
  const context={...globals};
  runInNewContext(script,context,{filename:'frontend/'+name+'.js'});
  const factory='create'+name.split('-').map(part=>part[0].toUpperCase()+part.slice(1)).join('');
  assert.equal(typeof context[factory],'function',factory);
  return context[factory];
}

// Some unit tests exercise private helpers with controlled local collaborators.
// Locate their declarations by name, independently of whitespace and declaration order.
export function declaration(name,key){
  const source=appSource(name);
  const program=parse(source,{ecmaVersion:'latest'});
  const factory=program.body.find(item=>item.type==='FunctionDeclaration');
  const node=factory.body.body.find(item=>item.id?.name===key||
    item.declarations?.some(declarator=>declarator.id.name===key));
  assert.ok(node&&node.start>=0&&node.end>node.start,name+'.'+key);
  return source.slice(node.start,node.end);
}

export function privateFunction(name,key,scope){
  const context={...scope};
  runInNewContext(declaration(name,key),context,{filename:'frontend/'+name+'.js'});
  assert.equal(typeof context[key],'function',key);
  return context[key];
}
