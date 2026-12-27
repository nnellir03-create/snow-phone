import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {isAbsolute,relative} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import type {Bucket} from './ob.ts';
import {fallbackTopicKeys} from './midterm-match.ts';
import {parse} from './lexicon.ts';

// An index hit is never a permission. Recheck the selected original bytes,
// including visibility flags not covered by the content clearance digest.
const sources=new WeakMap<Bucket,{path:string;digest:string}>();
export function sourceRow(vault:string,path:string,digest:string,row:Bucket){
  const rel=relative(vault,path);
  if(!rel||isAbsolute(rel)||rel.startsWith('..'))throw Error('Invalid memory path');
  sources.set(row,{path,digest});
  return row;
}
export function currentFiles(rows:Iterable<Bucket>,readback?:Bucket){
  try{
    for(const row of rows){
      let source=sources.get(row);
      if(!source)continue;
      if(readback?.id===row.id){
        const updated=sources.get(readback);
        if(!updated||updated.path!==source.path)return false;
        source=updated;
      }
      const {path,digest}=source;
      if(realpathSync(path)!==path||lstatSync(path).nlink!==1||
        createHash('sha256').update(readFileSync(path)).digest('hex')!==digest)return false;
    }
    return true;
  }catch{return false}
}

const normalize=(s:string)=>s.normalize('NFKC').trim().toLowerCase();
// Segmenters can discard numbers, one-letter labels and short mixed IDs.
// Keep dates and codes intact so 12 cannot match 112, 12B or 2026-12-03.
const identifiers=/\d+[年月日号点时分]|[a-z\d]+(?:[-./:][a-z\d]+)*/gi;
function labelTopic(text:string,index:number){
  return text.slice(Math.max(0,index-96),index).match(/(\p{Script=Han}|\b[a-z0-9]+)\s*[”」』》"'’]?\s*$/u)?.[1];
}
export function qualifierMatch(query:string){
  const original=query.normalize('NFKC').trim(),text=original.toLowerCase();
  const required=new Set<string>();
  const labels=new Set<string>();
  for(const {0:key,index} of text.matchAll(identifiers)){
    // Bind ambiguous A/I labels to their topic, even across a closing quote.
    // An unrelated article or pronoun in the answer cannot satisfy a label.
    if(key==='a'||key==='i'){
      const topic=labelTopic(text,index);
      if(!topic)continue;
      const han=/\p{Script=Han}/u.test(topic);
      const quoted=/[”」』》"'’]\s*$/u.test(text.slice(Math.max(0,index-96),index));
      const end=/^(?:$|[\p{P}\p{Script=Han}]|\s+(?:please|again|now)\b)/u.test(text.slice(index+1));
      if(han||fallbackTopicKeys(topic).includes(topic)&&(quoted||end||original[index]==='A'))
        labels.add(topic+' '+key);
      continue;
    }
    const label=/^[a-z]$/.test(key)&&!/['’]/.test(text[index-1]);
    if(/\d/.test(key)||label)required.add(key);
  }
  if(!required.size&&!labels.size)return;
  const paragraph=text.match(/第\s*([1-9]\d{0,4})\s*段|\bparagraph\s+([1-9]\d{0,4})\b/u);
  return (row:Bucket,eventOn?:string)=>{
    const text=normalize(row.title+'\n'+row.content);
    const found=new Set<string>();
    // Use the same complete tokens on both sides, so A-1 cannot satisfy A.
    for(const {0:key,index} of text.matchAll(identifiers)){
      found.add(key);
      if(labels.size&&(key==='a'||key==='i'))found.add(labelTopic(text,index)+' '+key);
    }
    for(const label of labels)if(!found.has(label))return false;
    if(eventOn)found.add(eventOn);
    if(paragraph&&row.material?.origin==='document'&&row.material.paragraph===Number(paragraph[1]??paragraph[2]))
      found.add(String(row.material.paragraph));
    for(const key of required)if(!found.has(key))return false;
    return true;
  };
}
// The same two-character keys support literal Chinese substrings and Latin
// terms. Intersect postings before checking the entire, unmodified phrase.
function keys(text:string){
  const result=new Set<string>();
  for(let i=0;i<text.length-1;i++)result.add(text.slice(i,i+2));
  return result;
}
type Delta=[string[],[string,string,Bucket|null][]];
type Entry={row:Bucket;terms:Set<string>};
export class VaultIndex{
  private entries=new Map<string,Entry>();
  private postings=new Map<string,Set<Entry>>();
  private pins=new Set<Entry>();
  private worker?:ChildProcessWithoutNullStreams;
  private pending?:{resolve:()=>void;reject:()=>void};
  private view?:Bucket[];
  constructor(private python:string,private base:string,private vault:string,private env:NodeJS.ProcessEnv){}
  private remove(path:string){
    const old=this.entries.get(path);
    if(!old)return;
    this.entries.delete(path);
    this.pins.delete(old);
    for(const term of old.terms){
      const hits=this.postings.get(term)!;
      hits.delete(old);
      if(!hits.size)this.postings.delete(term);
    }
  }
  private apply([removed,changed]:Delta){
    if(this.view&&!removed.length&&!changed.length)return;
    for(const path of removed)this.remove(path);
    for(const [path,digest,row] of changed){
      this.remove(path);
      if(!row)continue;
      const text=normalize(row.title+'\n'+row.content);
      Object.freeze(row.domain);Object.freeze(row.tags);Object.freeze(row);
      sourceRow(this.vault,path,digest,row);
      const entry={row,terms:keys(text)};
      this.entries.set(path,entry);
      if(row.pinned)this.pins.add(entry);
      for(const term of entry.terms){
        let hits=this.postings.get(term);
        if(!hits)this.postings.set(term,hits=new Set());
        hits.add(entry);
      }
    }
    this.view=Array.from(this.entries.values(),entry=>entry.row);
    if(new Set(this.view.map(row=>row.id)).size!==this.view.length)throw Error('Ambiguous bucket');
  }
  private start(){
    const script=fileURLToPath(new URL('../../src/memory/list.py',import.meta.url));
    const worker=this.worker=spawn(this.python,['-B',script,'--fast','--changes'],{
      cwd:this.base,env:this.env,windowsHide:true,stdio:'pipe'});
    const failed=()=>{if(worker===this.worker)this.close()};
    worker.once('exit',failed);worker.on('error',failed);worker.stdin.on('error',failed);
    worker.stderr.resume();
    createInterface({input:worker.stdout}).on('line',line=>{
      if(worker!==this.worker||!this.pending)return;
      try{
        this.apply(JSON.parse(line));
        this.pending.resolve();
        this.pending=undefined;
      }catch{failed()}
    });
    return worker;
  }
  // The character manager serializes this refresh with every vault write.
  async refresh(){
    if(this.pending)throw Error('Concurrent memory refresh');
    const worker=this.worker??this.start();
    const timer=setTimeout(()=>this.close(),15000);
    try{
      await new Promise<void>((resolve,reject)=>{
        this.pending={resolve,reject:()=>reject(Error('Memory index unavailable'))};
        worker.stdin.write('refresh\n');
      });
      return this.view!;
    }finally{clearTimeout(timer)}
  }
  search(query:string,pins=true){
    const text=normalize(query),hits=pins?Array.from(this.pins,e=>e.row):[];
    if(!text)return hits;
    // An exact original phrase takes precedence. A conversational wrapper
    // may be absent, but every distinctive qualifier must still match.
    const words=fallbackTopicKeys(text);
    const single=text.match(/^(\p{Script=Han})[呢吗呀啊吧]?[?!.。]*$/u)?.[1];
    const subject=single&&parse(single)[0]?.tag.startsWith('n')?single:undefined;
    if(!subject&&(single||!words.length&&!/\d/u.test(text)))return hits;
    const qualifies=qualifierMatch(query);
    const terms=subject?[subject]:words.length?words:[text];
    const groups=terms.flatMap(term=>Array.from(keys(term),key=>this.postings.get(key)));
    if(groups.some(group=>!group))return hits;
    groups.sort((a,b)=>a!.size-b!.size);
    const patterns=terms.map(term=>/^[a-z0-9]+$/i.test(term)?
      new RegExp('(?<![\\p{Script=Latin}\\d])'+term+'(?![\\p{Script=Latin}\\d])','u'):term);
    const scored:{row:Bucket;score:number}[]=[];
    for(const entry of groups[0]??this.entries.values()){
      const {row}=entry;
      if((pins&&row.pinned)||!groups.every(group=>group!.has(entry))||qualifies&&!qualifies(row))continue;
      const title=normalize(row.title),value=title+'\n'+normalize(row.content);
      if(!patterns.every(p=>typeof p==='string'?value.includes(p):p.test(value)))continue;
      const exact=value.includes(text);
      if(!exact&&terms.length===1&&terms[0].length<3&&!/^\p{Script=Han}/u.test(terms[0]))continue;
      const score=Number(exact)*100+terms.filter(term=>title.includes(term)).length*10+
        Math.min(10,Number(row.importance)||0);
      scored.push({row,score});
    }
    scored.sort((a,b)=>b.score-a.score||a.row.id.localeCompare(b.row.id));
    return hits.concat(scored.map(s=>s.row));
  }
  close(){
    const worker=this.worker;
    this.worker=undefined;
    this.pending?.reject();this.pending=undefined;
    this.view=undefined;this.entries.clear();this.postings.clear();this.pins.clear();
    worker?.kill();
  }
}
