// Exercise the in-page confirmation controls, including in flows initiated from
// page.evaluate where a tool awaits approval before it returns to the test.
const pages=new WeakMap();
async function onPhoneDialog(page,listener,{once=false}={}){
  let listeners=pages.get(page);
  if(!listeners){
    listeners=new Set();
    pages.set(page,listeners);
    await page.exposeFunction('answerPhoneDialog',async (type,message)=>{
      let decision;
      const dialog={message:()=>message,type:()=>type,
        accept:text=>{decision={action:'accept',text}},dismiss:()=>{decision={action:'cancel'}}};
      for(const callback of [...listeners])await callback(dialog);
      return decision;
    });
    const observe=()=>{
      new globalThis.MutationObserver(records=>{
        for(const record of records)for(const node of record.addedNodes){
          if(!node.matches?.('dialog[data-phone-question]'))continue;
          void globalThis.answerPhoneDialog(node.dataset.phoneQuestion,node.querySelector('p').textContent).then(answer=>{
            if(!node.open||!answer)return;
            if(answer.text!==undefined)node.querySelector('input').value=answer.text;
            if(answer.action==='cancel'&&!node.querySelector('[value=cancel]'))node.close();
            else node.querySelector('[value='+answer.action+']').click();
          });
        }
      }).observe(globalThis.document,{childList:true,subtree:true});
    };
    await page.addInitScript(observe);
    await page.evaluate(observe);
  }
  function handle(dialog){
    if(once){
      listeners.delete(handle);
      page.off('dialog',handle);
    }
    return listener(dialog);
  }
  listeners.add(handle);
  page.on('dialog',handle);
}
exports.onPhoneDialog=onPhoneDialog;
exports.oncePhoneDialog=(page,listener)=>onPhoneDialog(page,listener,{once:true});
