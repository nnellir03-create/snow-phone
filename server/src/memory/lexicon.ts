import {Jieba} from '@node-rs/jieba';
import {dict} from '@node-rs/jieba/dict.js';

// The same packaged dictionary provides deterministic segmentation and
// lexical associations. It never receives a private corpus or learns from it.
let tokenizer:Jieba|undefined;
export const parse=(text:string)=>(tokenizer??=Jieba.withDict(dict)).tag(text,false).filter(t=>t.word.trim());

// Expand the query once from existing dictionary entries. Look up the
// contiguous run for a prefix, without fabricating new words from the
// candidate text or storing private queries in the index.
export function associations(predicates:Set<string>){
  const related=new Set<string>();
  const bytes=Buffer.from(dict.buffer,dict.byteOffset,dict.byteLength);
  for(const predicate of predicates){
    let at=bytes.indexOf('\n'+predicate);
    while(at>=0){
      const end=bytes.indexOf(10,at+1);
      if(end<0)break;
      const word=bytes.toString('utf8',at+1,bytes.indexOf(32,at+1));
      if(!word.startsWith(predicate))break;
      if(word!==predicate)related.add(word.slice(predicate.length));
      at=end;
    }
  }
  return related;
}
