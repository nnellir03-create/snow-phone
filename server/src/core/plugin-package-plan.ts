import {setTimeout as delay} from 'node:timers/promises';
import {parse,type Expression,type Function,type Pattern,type Program} from 'acorn';
import {invalid,limit,unsupported} from './plugin-package-zip.ts';

export type Connector=(url:string,method:'GET'|'POST',body?:unknown)=>Promise<unknown>;
type Primitive=string|number|boolean|null;
type Expr=
  |{op:'const';value:Primitive}
  |{op:'load';slot:number}
  |{op:'delay';ms:number}
  |{op:'read';base:Expr;field:string}
  |{op:'object';items:[string,Expr][]}
  |{op:'list'|'join';items:Expr[]}
  |{op:'unary';operator:string;value:Expr}
  |{op:'binary';operator:string;left:Expr;right:Expr}
  |{op:'if';test:Expr;yes:Expr;no:Expr}
  |{op:'fetch';url:Expr;method:'GET'|'POST';body?:Expr};
export type ProgramPlan={type:'expression';origin?:string;steps:Expr[]};

function key(node:Expression|{type:'PrivateIdentifier'},computed=false):string{
  const k=node.type==='Identifier'&&!computed?node.name:
    node.type==='Literal'&&['string','number'].includes(typeof node.value)?String(node.value):unsupported();
  if(['constructor','prototype','__proto__'].includes(k))unsupported();
  return k;
}
function path(node:Expression|{type:'Super'}):string{
  if(node.type==='Identifier')return key(node);
  if(node.type==='MemberExpression')return path(node.object)+'.'+key(node.property,node.computed);
  return unsupported();
}
function fields(node:Expression){
  if(node.type!=='ObjectExpression')return unsupported();
  const entries=new Map<string,Expression>();
  for(const item of node.properties){
    if(item.type!=='Property'||item.kind!=='init')unsupported();
    const name=key(item.key,item.computed);
    if(entries.has(name))unsupported();
    entries.set(name,item.value);
  }
  return entries;
}
const functionNode=(node:Expression)=>node.type==='ArrowFunctionExpression'||node.type==='FunctionExpression';

// Read declarations and export bindings only. No module initializers, hook or source code runs.
export function scriptFunctions(source:string){
  const definitions=new Map<string,Function>(),aliases=new Map<string,string>();
  // Recognize only a direct pass-through to an inner tool. The wrapper and its catch body never run.
  function wrapped(name:string,value:Expression,scope:string){
    if(!functionNode(value)||value.params.length!==1||value.params[0].type!=='Identifier'||
      value.body.type!=='CallExpression'||value.body.callee.type!=='Identifier')return false;
    const args=value.body.arguments;
    if(args.length!==2||args[0].type!=='Identifier'||args[0].name!==name||
      args[1].type!=='Identifier'||args[1].name!==value.params[0].name)return false;
    const wrapper=definitions.get(scope+value.body.callee.name);
    if(!wrapper||wrapper.body.type!=='BlockStatement'||wrapper.params.length!==2||
      wrapper.params[0].type!=='Identifier'||wrapper.params[1].type!=='Identifier')return false;
    let body=wrapper.body.body;
    if(body.length===1&&body[0].type==='TryStatement'&&!body[0].finalizer)body=body[0].block.body;
    const [first,last]=body;
    if(body.length!==2||first.type!=='VariableDeclaration'||first.declarations.length!==1||
      last.type!=='ExpressionStatement'||last.expression.type!=='CallExpression')return false;
    const {id,init}=first.declarations[0],finish=last.expression;
    const call=init?.type==='AwaitExpression'?init.argument:init;
    return call?.type==='CallExpression'&&call.callee.type==='Identifier'&&call.callee.name===wrapper.params[0].name&&
      call.arguments.length===1&&call.arguments[0].type==='Identifier'&&call.arguments[0].name===wrapper.params[1].name&&
      finish.callee.type==='Identifier'&&finish.callee.name==='complete'&&finish.arguments.length===1&&
      finish.arguments[0].type==='Identifier'&&id.type==='Identifier'&&finish.arguments[0].name===id.name;
  }
  function bind(name:string,node:Expression,scope:string){
    if(functionNode(node))definitions.set(name,node);
    else if(node.type==='Identifier'||node.type==='MemberExpression'){
      try{aliases.set(name,scope+path(node));}catch{/* Not a static binding. */}
    }else if(node.type==='ObjectExpression'){
      for(const [k,v] of fields(node))bind(name+'.'+k,v,scope);
    }else if(node.type==='CallExpression'&&node.callee.type!=='Super'&&functionNode(node.callee)&&
        node.callee.body.type==='BlockStatement'&&!node.arguments.length){
      collect(node.callee.body.body,name+'.');
    }
  }
  function collect(nodes:Program['body'],scope:string){
    for(const item of nodes){
      const node=item.type==='ExportNamedDeclaration'?item.declaration:item;
      if(node?.type==='FunctionDeclaration')definitions.set(scope+node.id.name,node);
      if(node?.type==='VariableDeclaration')for(const entry of node.declarations){
        if(entry.id.type==='Identifier'&&entry.init)bind(scope+entry.id.name,entry.init,scope);
      }
      if(node?.type==='ReturnStatement'&&node.argument?.type==='ObjectExpression'){
        for(const [name,value] of fields(node.argument)){
          if(value.type==='Identifier'&&name===value.name||wrapped(name,value,scope))continue;
          bind(scope+name,value,scope);
        }
      }
      if(node?.type==='ExpressionStatement'&&node.expression.type==='AssignmentExpression'&&node.expression.operator==='='){
        const {left,right}=node.expression;
        if(left.type==='MemberExpression'){
          let target;
          try{target=path(left);}catch{continue;}
          if(target==='module.exports'||target.startsWith('module.exports.')||target.startsWith('exports.'))
            bind(target.replace(/^module\./,''),right,scope);
        }
      }
    }
  }
  collect(parse(source,{ecmaVersion:'latest',sourceType:'module'}).body,'');
  return (name:string)=>{
    let target=definitions.has('exports.'+name)||aliases.has('exports.'+name)?'exports.'+name:name;
    for(let i=0;aliases.has(target)&&i<8;i++)target=aliases.get(target)!;
    const fn=definitions.get(target);
    if(!fn||fn.generator||fn.params.length>1)return unsupported();
    return compile(fn);
  };
}

export function endpoint(value:string){
  if(value.length>4096||/[\x00-\x20\\]/.test(value)||!URL.canParse(value))invalid();
  const url=new URL(value);
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||url.href.length>4096)invalid();
  // Inspect decoded query names, including the final arguments added by the caller.
  for(const name of url.searchParams.keys()){
    const key=name.toLowerCase().replace(/[^a-z0-9]/g,'');
    if(/(?:token|secret|apikey|accesskey|accesskeyid|password|passwd|authorization|signature|credential|sessionid|cookie)$/.test(key)||
      ['key','auth','bearer','passwd','pwd','session','sig','authkey','privatekey'].includes(key))invalid();
  }
  return url;
}
const literal=(value:Primitive):Expr=>({op:'const',value});
const unary=['String','Number','Boolean','encodeURIComponent','Math.abs','Math.ceil','Math.floor','Math.round','Math.sqrt','Math.trunc'];
const binary=['+','-','*','/','%','**','===','!==','<','>','<=','>=','||','&&','??'];
function compile(fn:Function):ProgramPlan{
  const steps:Expr[]=[],bindings=new Map<string,number>();
  const plan:ProgramPlan={type:'expression',steps};
  let count=0;
  function assign(node:Pattern,value:Expr){
    const slot=steps.push(value);
    if(node.type==='Identifier'){
      if(bindings.has(node.name))unsupported();
      bindings.set(node.name,slot);
    }else if(node.type==='ObjectPattern'){
      for(const p of node.properties){
        if(p.type!=='Property')unsupported();
        assign(p.value,{op:'read',base:{op:'load',slot},field:key(p.key,p.computed)});
      }
    }else unsupported();
  }
  function fetchCall(args:Expression[]):Expr{
    if(plan.origin||args.length>2||!args[0])unsupported();
    const url=compileExpr(args[0]);
    let start=url,dynamic=false;
    while(start.op!=='const'){
      if(start.op==='load'&&start.slot>0)start=steps[start.slot-1];
      else if(start.op==='join'){dynamic=true;start=start.items[0];}
      else if(start.op==='binary'&&start.operator==='+'){dynamic=true;start=start.left;}
      else unsupported();
    }
    if(typeof start.value!=='string'||dynamic&&!start.value.includes('?'))unsupported();
    plan.origin=endpoint(start.value).origin;
    const options=args[1]?fields(args[1]):new Map<string,Expression>();
    if([...options.keys()].some(k=>!['method','body','headers'].includes(k)))unsupported();
    const headers=options.get('headers');
    if(headers)for(const [name,value] of fields(headers)){
      if(name.toLowerCase()!=='content-type'||value.type!=='Literal'||value.value!=='application/json')unsupported();
    }
    const method=options.get('method'),body=options.get('body');
    if(!method||method.type==='Literal'&&method.value==='GET'){
      if(body)unsupported();
      return {op:'fetch',url,method:'GET'};
    }
    if(method.type!=='Literal'||method.value!=='POST'||body?.type!=='CallExpression'||
      path(body.callee)!=='JSON.stringify'||body.arguments.length!==1||body.arguments[0].type==='SpreadElement')unsupported();
    return {op:'fetch',url,method:'POST',body:compileExpr(body.arguments[0])};
  }
  function compileExpr(node:Expression|{type:'Super'|'PrivateIdentifier'|'SpreadElement'}):Expr{
    if(++count>192)limit();
    switch(node.type){
      case 'Identifier':return {op:'load',slot:bindings.get(node.name)??unsupported()};
      case 'Literal':
        if(typeof node.value==='string'||typeof node.value==='boolean'||node.value===null||
          typeof node.value==='number'&&Number.isFinite(node.value))return literal(node.value);
        return unsupported();
      case 'ObjectExpression':return {op:'object',items:[...fields(node)].map(([k,v])=>[k,compileExpr(v)])};
      case 'ArrayExpression':return {op:'list',items:node.elements.map(n=>compileExpr(n??unsupported()))};
      case 'TemplateLiteral':{
        const items=node.quasis.flatMap((part,i)=>{
          const text=literal(part.value.cooked??unsupported());
          return i<node.expressions.length?[text,compileExpr(node.expressions[i])]:[text];
        });
        return items.length===1?items[0]:{op:'join',items};
      }
      case 'MemberExpression':return {op:'read',base:compileExpr(node.object),field:key(node.property,node.computed)};
      case 'AwaitExpression':return compileExpr(node.argument);
      case 'UnaryExpression':
        if(!['+','-','!'].includes(node.operator))unsupported();
        return {op:'unary',operator:node.operator,value:compileExpr(node.argument)};
      case 'BinaryExpression':
      case 'LogicalExpression':
        if(!binary.includes(node.operator))unsupported();
        return {op:'binary',operator:node.operator,left:compileExpr(node.left),right:compileExpr(node.right)};
      case 'ConditionalExpression':
        return {op:'if',test:compileExpr(node.test),yes:compileExpr(node.consequent),no:compileExpr(node.alternate)};
      case 'CallExpression':{
        if(node.arguments.length===0&&node.callee.type==='MemberExpression'){
          const method=key(node.callee.property,node.callee.computed);
          if(['trim','toLowerCase','toUpperCase','json','text'].includes(method))
            return {op:'unary',operator:method,value:compileExpr(node.callee.object)};
        }
        const callee=path(node.callee);
        if(callee==='fetch')return fetchCall(node.arguments.map(a=>a.type==='SpreadElement'?unsupported():a));
        if(node.arguments.length===1&&unary.includes(callee))return {op:'unary',operator:callee,value:compileExpr(node.arguments[0])};
        return unsupported();
      }
      default:return unsupported();
    }
  }
  if(fn.params.length)assign(fn.params[0],{op:'load',slot:0});
  if(fn.body.type!=='BlockStatement')steps.push(compileExpr(fn.body));
  else{
    const body=fn.body.body.filter(s=>s.type!=='EmptyStatement');
    const last=body.pop();
    let delayBudget=500;
    for(const statement of body){
      // The Operit starter includes a short demo delay. Only accept static, bounded waits.
      if(statement.type==='ExpressionStatement'&&statement.expression.type==='AwaitExpression'){
        const call=statement.expression.argument;
        if(call.type!=='CallExpression'||path(call.callee)!=='Tools.System.sleep'||call.arguments.length!==1)unsupported();
        const duration=call.arguments[0];
        if(duration.type!=='Literal'||typeof duration.value!=='number'||!Number.isInteger(duration.value)||
          duration.value<0||duration.value>delayBudget)unsupported();
        delayBudget-=duration.value;
        steps.push({op:'delay',ms:duration.value});
        continue;
      }
      if(statement.type!=='VariableDeclaration')unsupported();
      for(const d of statement.declarations)assign(d.id,compileExpr(d.init??unsupported()));
    }
    let result=last?.type==='ReturnStatement'?last.argument:last?.type==='ExpressionStatement'?last.expression:undefined;
    if(result?.type==='CallExpression'&&result.callee.type==='Identifier'&&result.callee.name==='complete'&&
      result.arguments.length===1&&result.arguments[0].type!=='SpreadElement')result=result.arguments[0];
    else if(last?.type!=='ReturnStatement')unsupported();
    steps.push(compileExpr(result??unsupported()));
  }
  if(steps.length>64||JSON.stringify(plan).length>24576)limit();
  return plan;
}

export function scalar(value:unknown){
  if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;
  return invalid();
}
function convert(operator:string,v:unknown){
  switch(operator){
    case 'json':return v;
    case 'text':return typeof v==='string'?v:JSON.stringify(v);
    case 'Boolean':return Boolean(v);
    case '!':return !v;
    case 'String':return String(scalar(v));
    case 'encodeURIComponent':return encodeURIComponent(String(scalar(v)));
    case 'Number':
    case '+':return +Number(scalar(v));
    case '-':return -Number(scalar(v));
    case 'Math.abs':return Math.abs(Number(scalar(v)));
    case 'Math.ceil':return Math.ceil(Number(scalar(v)));
    case 'Math.floor':return Math.floor(Number(scalar(v)));
    case 'Math.round':return Math.round(Number(scalar(v)));
    case 'Math.sqrt':return Math.sqrt(Number(scalar(v)));
    case 'Math.trunc':return Math.trunc(Number(scalar(v)));
    case 'trim':return typeof v==='string'?v.trim():invalid();
    case 'toLowerCase':return typeof v==='string'?v.toLowerCase():invalid();
    case 'toUpperCase':return typeof v==='string'?v.toUpperCase():invalid();
    default:return unsupported();
  }
}
function arithmetic(operator:string,left:unknown,right:unknown){
  if(operator==='===')return left===right;
  if(operator==='!==')return left!==right;
  const a=scalar(left),b=scalar(right);
  switch(operator){
    case '+':return typeof a==='string'||typeof b==='string'?String(a)+String(b):Number(a)+Number(b);
    case '-':return Number(a)-Number(b);
    case '*':return Number(a)*Number(b);
    case '/':return Number(a)/Number(b);
    case '%':return Number(a)%Number(b);
    case '**':return Number(a)**Number(b);
    case '<':return typeof a==='string'&&typeof b==='string'?a<b:Number(a)<Number(b);
    case '>':return typeof a==='string'&&typeof b==='string'?a>b:Number(a)>Number(b);
    case '<=':return typeof a==='string'&&typeof b==='string'?a<=b:Number(a)<=Number(b);
    case '>=':return typeof a==='string'&&typeof b==='string'?a>=b:Number(a)>=Number(b);
    default:return unsupported();
  }
}

// Evaluate the bounded data plan, not the JS. No access to host globals, prototypes or dynamic calls.
export async function evaluate(plan:ProgramPlan,args:Record<string,unknown>,request:Connector){
  const slots:unknown[]=[args];
  let remaining=256,sent=false;
  function check(value:unknown){
    // Count repeated references before serialization to keep nested outputs bounded.
    let entries=4096,chars=65536;
    function visit(v:unknown,depth:number){
      if(--entries<0||depth>32)limit();
      if(v&&typeof v==='object'){
        for(const [k,item] of Object.entries(v)){chars-=k.length;visit(item,depth+1);}
      }else if(typeof v==='string')chars-=v.length;
      else if(typeof v==='number'&&!Number.isFinite(v))invalid();
      if(chars<0)limit();
    }
    visit(value,0);
    return value;
  }
  async function read(node:Expr):Promise<unknown>{
    if(--remaining<0)limit();
    switch(node.op){
      case 'const':return node.value;
      case 'load':return slots[node.slot];
      case 'delay':await delay(node.ms);return null;
      case 'read':{
        const obj=await read(node.base);
        if(obj==null||!Object.hasOwn(obj,node.field))return undefined;
        return (obj as Record<string,unknown>)[node.field];
      }
      case 'object':{
        const value:Record<string,unknown>=Object.create(null);
        for(const [key,expr] of node.items)value[key]=await read(expr);
        return check(value);
      }
      case 'join':
      case 'list':{
        const items:unknown[]=[];
        for(const item of node.items)items.push(await read(item));
        check(items);
        return node.op==='join'?items.map(v=>String(scalar(v))).join(''):items;
      }
      case 'if':return read(await read(node.test)?node.yes:node.no);
      case 'unary':return check(convert(node.operator,await read(node.value)));
      case 'binary':{
        const left=await read(node.left);
        if(node.operator==='&&')return left&&read(node.right);
        if(node.operator==='||')return left||read(node.right);
        if(node.operator==='??')return left??read(node.right);
        return check(arithmetic(node.operator,left,await read(node.right)));
      }
      case 'fetch':{
        const url=endpoint(String(await read(node.url)));
        if(sent||url.origin!==plan.origin)invalid();
        sent=true;
        const body=node.body?await read(node.body):undefined;
        return check(await request(url.href,node.method,body===undefined?undefined:JSON.parse(JSON.stringify(body))));
      }
      default:return unsupported();
    }
  }
  for(const step of plan.steps)slots.push(await read(step));
  const output=slots.at(-1);
  if(output===undefined)invalid();
  return JSON.parse(JSON.stringify(check(output)));
}
