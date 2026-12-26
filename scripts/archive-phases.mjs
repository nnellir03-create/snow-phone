import assert from 'node:assert/strict';

// Instrument only the served benchmark copy. No extra waits before the original endpoints.
export function traceArchive(html){
  const start=html.indexOf('async function fetchEarlierChat(h){');
  const end=html.indexOf('}catch',start);
  assert.ok(start>0&&end>start);
  let fn=html.slice(start,end);
  const insert=(at,marker,after=false)=>{
    const index=fn.indexOf(at);
    assert.ok(index>=0,'Missing archive instrument point '+at);
    const pos=after?index+at.length:index;
    fn=fn.slice(0,pos)+marker+fn.slice(pos);
  };
  insert('async function fetchEarlierChat(h){',`
    const traceIndex=h.rows.length;
    const trace=name=>performance.mark('archive-'+traceIndex+'-'+name);
    trace('start');`,true);
  insert('const {items,next}=await legacyStore.archivedMessages',"trace('request');");
  insert('if(!h.current())return;', "trace('received');");
  insert('const html=inlineHistory(', "trace('build');");
  insert('const anchor=control.nextElementSibling', "trace('built');");
  insert('control.outerHTML=archiveControls(h)+cachedPictures(html);',"trace('replace');");
  insert('control.outerHTML=archiveControls(h)+cachedPictures(html);',"trace('replaced');",true);
  insert('thread.scrollTop+=anchor.getBoundingClientRect().top-top;',`
    trace('positioned');
    requestAnimationFrame(()=>{trace('frame');requestAnimationFrame(()=>trace('next'));});`,true);
  return html.slice(0,start)+fn+html.slice(end);
}

export async function archivePhases(page,row,total){
  const result=await page.evaluate(async ({total,chatMs,olderMs})=>{
    const actions=performance.getEntriesByName('action');
    const result={};
    for(const [offset,key,elapsed] of [[0,'first',chatMs],[100,'older',olderMs]]){
      if(total<=offset)continue;
      const mark=name=>performance.getEntriesByName('archive-'+offset+'-'+name)[0]?.startTime;
      for(let i=0;i<3&&mark('next')===undefined;i++)await new Promise(resolve=>globalThis.requestAnimationFrame(resolve));
      const click=actions[offset/100].startTime;
      const times={start:mark('start')-click,request:mark('request')-click,received:mark('received')-click,
        html:mark('built')-mark('build'),beforeReplace:mark('replace')-mark('built'),
        replace:mark('replaced')-mark('replace'),anchor:mark('positioned')-mark('replaced'),
        ready:mark('positioned')-click,frame:mark('frame')-click,next:mark('next')-click,
        afterReady:elapsed-(mark('positioned')-click)};
      for(const [phase,value] of Object.entries(times))result[key+'_'+phase+'Ms']=value;
    }
    return result;
  },{total,chatMs:row.chatMs,olderMs:row.olderMs});
  assert.ok(Object.values(result).every(Number.isFinite));
  return result;
}
