import type {Transport} from '../upstream.ts';

export function resendMail(send:Transport,secret:string){
  if(!/^re_[a-zA-Z0-9_-]{12,200}$/.test(secret))throw Error('Missing mail credential');
  return async(email:string,purpose:'register'|'reset',code:string)=>{
    const action=purpose==='register'?'注册账号':'重置密码';
    const body=Buffer.from(JSON.stringify({from:'Snow Phone <noreply@snowphone.app>',to:[email],
      subject:'Snow Phone · '+action+'验证码',text:'你正在'+action+'。验证码为 '+code+'，10 分钟内有效。请勿将验证码告诉他人。如果并非本人操作，请忽略这封邮件。'}));
    const response=await send(new URL('https://api.resend.com/emails'),{
      method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(10000),body
    });
    await response.body?.cancel();
    if(!response.ok)throw Error('Email delivery failed');
  };
}
