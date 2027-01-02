// Parse in the browser. Only selected text goes into a private reply.
const maxText=12000;
async function pdfText(bytes){
  const {getDocument,GlobalWorkerOptions}=await import('./pdf.mjs');
  GlobalWorkerOptions.workerSrc=new URL('./pdf.worker.mjs',import.meta.url).href;
  const task=getDocument({data:bytes,isEvalSupported:false,useWorkerFetch:false,disableFontFace:true,
    useSystemFonts:false,enableXfa:false,stopAtErrors:true});
  try{
    const pdf=await task.promise;
    if(pdf.numPages>100)throw Error('large');
    const pages=[];
    let size=0;
    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i);
      const {items}=await page.getTextContent();
      const text=items.map(item=>item.str+(item.hasEOL?'\n':' ')).join('').trim();
      page.cleanup();
      size+=text.length;
      if(size>maxText)throw Error('large');
      pages.push(text);
    }
    return pages.join('\n');
  }finally{await task.destroy();}
}
async function wordText(bytes){
  const {Unzip,UnzipInflate}=await import('./zip.mjs');
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let xml='',size=0,started=false,done=false;
  const zip=new Unzip(file=>{
    if(file.name!=='word/document.xml')return;
    if(started)throw Error('invalid');
    started=true;
    file.ondata=(error,chunk,final)=>{
      if(error)throw error;
      size+=chunk.length;
      if(size>2*1024*1024)throw Error('large');
      xml+=decoder.decode(chunk,{stream:!final});
      done=final;
    };
    file.start();
  });
  zip.register(UnzipInflate);
  for(let i=0;i<bytes.length&&!done;i+=4096)zip.push(bytes.subarray(i,i+4096),i+4096>=bytes.length);
  if(!done||/<!DOCTYPE/i.test(xml))throw Error('invalid');
  const doc=new DOMParser().parseFromString(xml,'application/xml');
  if(doc.querySelector('parsererror'))throw Error('invalid');
  const ns=doc.documentElement.namespaceURI;
  return Array.from(doc.getElementsByTagNameNS(ns,'p'),p=>
    Array.from(p.getElementsByTagNameNS(ns,'t'),node=>node.textContent).join('')).join('\n');
}
export async function readDocument(file,en){
  const ext=file.name.split('.').pop().toLowerCase();
  if(!['txt','md','docx','pdf'].includes(ext))throw Error(en?'Choose TXT, MD, PDF or DOCX.':'请选择 TXT、MD、PDF 或 DOCX 文件。');
  const large=en?'Use a file up to 5 MB, 100 PDF pages and 12,000 characters.':'文件上限 5 MB，PDF 最多 100 页，正文最多 12000 字符。';
  if(file.size>5*1024*1024)throw Error(large);
  let content;
  try{
    const bytes=new Uint8Array(await file.arrayBuffer());
    content=(ext==='pdf'?await pdfText(bytes):ext==='docx'?await wordText(bytes):
      new TextDecoder('utf-8',{fatal:true}).decode(bytes)).trim();
    if(!content||content.includes('\0'))throw Error('invalid');
  }catch(error){
    if(error.message==='large')throw Error(large);
    throw Error(en?'Cannot read text. Use UTF-8 text or an unlocked document with selectable text.':
      '未能读取正文，请使用 UTF-8 文本或可选中文字的未加密文档。');
  }
  if(content.length>maxText)throw Error(large);
  return {name:file.name.replace(/[\r\n]/g,' ').slice(0,255),content};
}
