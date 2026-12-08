const form = document.querySelector('#test');
const status = document.querySelector('#status');
const output = document.querySelector('#reply');
const metadata = document.querySelector('#metadata');
const buttons = [...form.querySelectorAll('button[type=submit]')];
const cancel = document.querySelector('#cancel');
const token = location.hash.slice(1);
history.replaceState(null,'',location.pathname);
let controller, receipt;
form.reset();
window.addEventListener('pagehide',()=>form.reset());
const labels = [
  ['requestId','請求 ID'],['mode','模式（json / sse）'],['target','實際請求地址'],['model','實際模型'],['method','HTTP Method'],
  ['localStatus','本地 HTTP'],['upstreamStatus','上游 HTTP'],['error','錯誤分類'],['upstreamMessage','上游訊息（脫敏）'],['durationMs','耗時（ms）']
];
const messages = {
  local_route_not_found:'本地測試路由不存在。',
  upstream_endpoint_not_found:'供應商回報接口不存在。',
  upstream_model_not_found:'供應商回報模型資源不存在。',
  upstream_endpoint_or_model_unknown:'供應商回傳 404，未提供可判定接口或模型的結構化資訊。',
  upstream_timeout:'等待供應商逾時。',
  nonstream_test_required:'請使用同一組設定先完成非流式測試。',
  endpoint_forbidden:'此地址或 DNS 解析結果不符合出站規則。',
  local_test_token_required:'請從啟動終端重新開啟測試連結。',
  upstream_authentication_failed:'供應商拒絕 API Key。',
  upstream_payment_required:'供應商要求付款或補充餘額。',
  upstream_permission_denied:'供應商拒絕存取此資源。',
  upstream_rate_limited:'供應商限制請求頻率。',
  upstream_origin_unavailable:'供應商源站未能回應。',
  provider_redirect:'供應商要求轉址，請核對 API Base URL。'
};

function present(result) {
  metadata.replaceChildren();
  for (const [key,label] of labels) {
    const value=result[key];
    if(value===undefined)continue;
    const term=document.createElement('dt'), description=document.createElement('dd');
    term.textContent=label;
    description.textContent=String(value);
    metadata.append(term,description);
  }
  output.textContent=result.reply??'';
  status.textContent=result.error ? (messages[result.error]??'測試失敗，請查看錯誤分類。') : '已收到模型回覆。';
}
function update() {
  for (const button of buttons) button.disabled=!token||!!controller||(button.value==='sse'&&!receipt);
  cancel.disabled=!controller;
}
form.addEventListener('input',event=>{
  if(event.target.name!=='accepted'){receipt=undefined;update();}
});
cancel.addEventListener('click',()=>controller?.abort());
document.querySelector('#session').textContent=token?'設定只供本次測試使用。':'請從啟動終端開啟帶臨時會話令牌的連結。';
update();

async function consume(response) {
  if (!response.headers.get('content-type')?.startsWith('text/event-stream')) return response.json();
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='', initial={};
  try {
    while(true){
      const chunk=await reader.read();
      if(chunk.done)return {...initial,error:'upstream_stream_incomplete'};
      buffer+=chunk.value;
      let end;
      while((end=buffer.indexOf('\n\n'))>=0){
        const frame=buffer.slice(0,end);
        buffer=buffer.slice(end+2);
        const lines=frame.split('\n');
        const event=lines[0].slice(7), data=JSON.parse(lines[1].slice(6));
        if(event==='done'||event==='error')return data;
        if(event==='start'){initial=data;present(data);}
        status.textContent='正在接收 SSE 事件…';
      }
    }
  }finally{await reader.cancel().catch(()=>{});}
}

form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(!token||controller||!form.elements.accepted.checked)return;
  const stream=event.submitter?.value==='sse';
  const body={base:form.elements.base.value,key:form.elements.key.value,model:form.elements.model.value,
    stream,accepted:true,attempt:crypto.randomUUID(),receipt:stream?receipt:undefined};
  receipt=undefined;
  form.elements.accepted.checked=false;
  controller=new AbortController();
  const fields=[...form.querySelectorAll('input')];
  fields.forEach(field=>field.disabled=true);
  output.textContent='';metadata.replaceChildren();status.textContent='正在等待供應商回覆…';
  update();
  try {
    const response=await fetch('/b1/call',{method:'POST',headers:{Authorization:'Bearer '+token,
      'Content-Type':'application/json'},body:JSON.stringify(body),signal:controller.signal,redirect:'error'});
    const result=await consume(response);
    if(!stream)receipt=result.receipt;
    present(result);
  }catch {
    if(!stream)receipt=undefined;
    status.textContent=controller.signal.aborted?'測試已取消。已送達供應商的請求仍可能計費。':'本機連線或回覆讀取失敗。';
  }finally{
    controller=undefined;
    fields.forEach(field=>field.disabled=false);
    update();
  }
});
