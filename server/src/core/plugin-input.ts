// Compile only the supported JSON Schema subset. Third-party descriptions and examples
// stay out of model instructions. No schema is evaluated as code or resolved over the network.
const unsupported=():never=>{throw Error('plugin_unsupported')};
type Dict=Record<string,unknown>;
const dict=(v:unknown):v is Dict=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const metadata=['title','description','default','examples','$schema','deprecated','readOnly','writeOnly','$defs','definitions'];
const allowed=(schema:Dict,...keys:string[])=>{
  if(Object.keys(schema).some(k=>k!=='type'&&!keys.includes(k)&&!metadata.includes(k)))unsupported();
};
const bound=(v:unknown,fallback:number)=>v===undefined?fallback:
  typeof v==='number'&&Number.isFinite(v)?v:unsupported();
type Compiled={inputSchema:Dict;validateArguments:(value:unknown)=>boolean};
function compile(raw:unknown,depth:number):Compiled{
  if(depth>5||!dict(raw))return unsupported();
  const type=raw.type;
  if(type==='object'){
    allowed(raw,'properties','required','additionalProperties','maxProperties','minProperties');
    const fields=raw.properties??{},required=raw.required??[];
    if(!dict(fields)||Object.keys(fields).length>32||!Array.isArray(required)||
      required.some(name=>typeof name!=='string'||!Object.hasOwn(fields,name))||
      typeof (raw.additionalProperties??false)!=='boolean')return unsupported();
    const properties=new Map<string,Compiled>();
    for(const [key,value] of Object.entries(fields)){
      if(!/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(key)||['__proto__','constructor','prototype'].includes(key))return unsupported();
      properties.set(key,compile(value,depth+1));
    }
    const min=bound(raw.minProperties,0),max=bound(raw.maxProperties,32);
    return {inputSchema:{type,additionalProperties:false,properties:Object.fromEntries(
      Array.from(properties,([key,entry])=>[key,entry.inputSchema])),...(required.length?{required}:{})},
      validateArguments:value=>dict(value)&&required.every(key=>Object.hasOwn(value,key))&&
        Object.keys(value).length>=min&&Object.keys(value).length<=max&&
        Object.entries(value).every(([key,v])=>properties.get(key)?.validateArguments(v)===true)};
  }
  if(type==='array'){
    allowed(raw,'items','minItems','maxItems');
    const items=compile(raw.items,depth+1),min=bound(raw.minItems,0),max=Math.min(64,bound(raw.maxItems,64));
    return {inputSchema:{type,items:items.inputSchema,minItems:min,maxItems:max},
      validateArguments:value=>Array.isArray(value)&&value.length>=min&&value.length<=max&&value.every(items.validateArguments)};
  }
  if(type!=='number'&&type!=='integer'&&type!=='string'&&type!=='boolean')return unsupported();
  allowed(raw,'enum','minLength','maxLength','minimum','maximum','exclusiveMinimum','exclusiveMaximum','format');
  const choices=raw.enum;
  if(choices!==undefined&&(!Array.isArray(choices)||!choices.length||choices.length>64||
    choices.some(value=>typeof value==='string'?value.length>128:!['number','boolean'].includes(typeof value))))return unsupported();
  const min=bound(raw.minimum,-Infinity),max=bound(raw.maximum,Infinity);
  const lo=bound(raw.exclusiveMinimum,-Infinity),hi=bound(raw.exclusiveMaximum,Infinity);
  const short=bound(raw.minLength,0),long=Math.min(4096,bound(raw.maxLength,4096));
  const inputSchema:Dict={type,...(choices?{enum:choices}:{})};
  for(const key of ['minLength','maxLength','minimum','maximum'])if(raw[key]!==undefined)inputSchema[key]=raw[key];
  return {inputSchema,validateArguments:value=>{
    if(Array.isArray(choices)&&!choices.includes(value))return false;
    if(type==='string')return typeof value==='string'&&Array.from(value).length>=short&&Array.from(value).length<=long;
    if(type==='boolean')return typeof value==='boolean';
    return typeof value==='number'&&Number.isFinite(value)&&(type!=='integer'||Number.isSafeInteger(value))&&
      value>=min&&value<=max&&value>lo&&value<hi;
  }};
}
export function pluginSchema(raw:unknown){
  if(!dict(raw)||raw.type!=='object'||Buffer.byteLength(JSON.stringify(raw))>16384)return unsupported();
  const {inputSchema,validateArguments}=compile(raw,0);
  return {inputSchema,validateArguments:(input:unknown)=>validateArguments(input)&&Buffer.byteLength(JSON.stringify(input))<=8192};
}
