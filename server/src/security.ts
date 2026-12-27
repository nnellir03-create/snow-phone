import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {fail} from './contracts.ts';

const hash = (value: string) => createHash('sha256').update(value).digest();
const same = (left: string, right: string) => timingSafeEqual(hash(left), hash(right));
const token = () => randomBytes(32).toString('base64url');
export const sessionBinding=(id:string)=>hash('avatar-session:'+id).toString('hex');
const lifetime = 60 * 60 * 1000;
const loopback = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/;
export type TailnetAccess = {origin:string;login:string;bootstrap:string};

export class LocalAccess {
  private readonly sessions = new Map<string, {csrf: string; expiry: number; host:string}>();
  private readonly origin: string;
  private readonly host: string;

  constructor(origin: string, private readonly bootstrap: string,
    private readonly sessionCookie: {name:string;path:string}, private readonly tailnet?:TailnetAccess,private readonly privateOrigin?:string) {
    if (!loopback.test(origin) ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(bootstrap)) throw new Error('Invalid local access configuration');
    this.host = new URL(origin).host;
    this.origin = origin;
    if(tailnet&&(!/^https:\/\/(?:[a-z0-9-]+\.)+ts\.net$/.test(tailnet.origin)||!tailnet.login||
       !/^[A-Za-z0-9_-]{32,128}$/.test(tailnet.bootstrap)||same(bootstrap,tailnet.bootstrap)))throw new Error('Invalid Tailnet access configuration');
  }

  private tailnetRequest(request:FastifyRequest){
    return this.tailnet&&request.headers.host===new URL(this.tailnet.origin).host&&
      request.headers['x-forwarded-proto']==='https'&&request.headers['tailscale-user-login']===this.tailnet.login;
  }

  checkTransport(request: FastifyRequest) {
    const {headers} = request;
    if(this.privateOrigin){
      if(request.raw.socket.remoteAddress!==undefined||headers.host!==new URL(this.privateOrigin).host||
         headers['sec-fetch-site']==='cross-site')return fail(403,'local_access_required');
      if((headers.origin!==undefined||request.method!=='GET')&&headers.origin!==this.privateOrigin)return fail(403,'origin_forbidden');
      return;
    }
    const remote=this.tailnetRequest(request);
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.ip) || (!remote&&(headers.host !== this.host ||
        Object.keys(headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-') || key.startsWith('tailscale-')))) ||
        headers['sec-fetch-site'] === 'cross-site') return fail(403, 'local_access_required');
    if ((headers.origin !== undefined || request.method !== 'GET') &&
        (!headers.origin || (remote?headers.origin!==this.tailnet?.origin:headers.origin!==this.origin))) return fail(403, 'origin_forbidden');
  }

  open(request: FastifyRequest, reply: FastifyReply) {
    const remote=this.tailnetRequest(request);
    if (!same(request.headers.authorization ?? '', 'Bearer ' + (remote?this.tailnet?.bootstrap:this.bootstrap))) return fail(401, 'session_required');
    return this.issue(request,reply);
  }

  openFromSettings(request:FastifyRequest,reply:FastifyReply){
    this.checkTransport(request);
    const headers=request.headers;
    if(headers['sec-fetch-site']!=='same-origin'||headers['sec-fetch-mode']!=='same-origin'||
       headers['sec-fetch-dest']!=='empty'||headers['x-snow-phone-settings']!=='1'){
      return fail(403,'origin_forbidden');
    }
    return this.resumeOrIssue(request,reply);
  }

  private resumeOrIssue(request:FastifyRequest,reply:FastifyReply){
    const existing=this.readSession(request);
    if(existing)return {csrf:existing.session.csrf,expiresIn:Math.max(0,existing.session.expiry-Date.now())/1000};
    return this.issue(request,reply);
  }

  private issue(request:FastifyRequest,reply:FastifyReply){
    const remote=this.tailnetRequest(request);
    const now = Date.now();
    for (const [key, session] of this.sessions) if (session.expiry <= now) this.sessions.delete(key);
    if (this.sessions.size >= 32) return fail(429, 'session_limit');
    const key = token();
    const csrf = token();
    this.sessions.set(key, {csrf, expiry: now + lifetime,host:request.headers.host!});
    reply.header('Set-Cookie', this.sessionCookie.name + '=' + key + '; HttpOnly; SameSite=Strict; Path=' +
      this.sessionCookie.path + '; Max-Age=3600'+(remote||this.privateOrigin?'; Secure':''));
    return {csrf, expiresIn: 3600};
  }

  private readSession(request:FastifyRequest){
    const prefix=this.sessionCookie.name+'=';
    const key = request.headers.cookie?.split(';').map(part => part.trim()).find(value => value.startsWith(prefix))?.slice(prefix.length);
    const session = key && this.sessions.get(key);
    if(key&&session&&session.expiry>Date.now()&&session.host===request.headers.host)return {key,session};
  }

  authorize(request: FastifyRequest) {
    const active=this.readSession(request);
    if(!active)return fail(401,'session_required');
    const {key,session}=active;
    if (request.method !== 'GET' &&
        (typeof request.headers['x-snow-csrf'] !== 'string' || !same(request.headers['x-snow-csrf'], session.csrf))) {
      return fail(403, 'csrf_invalid');
    }
    return key;
  }

  authorizedSession(request: FastifyRequest) {
    const id=this.authorize(request);
    return {id,expiresAt:this.sessions.get(id)!.expiry};
  }

  resume(request: FastifyRequest) {
    const id=this.authorize(request);
    const session=this.sessions.get(id)!;
    return {csrf:session.csrf,sessionBinding:sessionBinding(id)};
  }
}
