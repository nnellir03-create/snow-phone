import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {fail} from './contracts.ts';

const hash = (value: string) => createHash('sha256').update(value).digest();
const same = (left: string, right: string) => timingSafeEqual(hash(left), hash(right));
const token = () => randomBytes(32).toString('base64url');
const cookieName = 'snow_ai_session';
const lifetime = 60 * 60 * 1000;
const loopback = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/;
export type TailnetAccess = {origin:string;login:string;bootstrap:string};

export class LocalAccess {
  private readonly sessions = new Map<string, {csrf: string; expiry: number; host:string}>();
  private readonly allowedOrigins: Set<string>;
  private readonly host: string;

  constructor(gatewayOrigin: string, bridgeOrigin: string | undefined, private readonly bootstrap: string,
    private readonly sessionCookie = {name:cookieName,path:'/api/v1/ai'}, private readonly tailnet?:TailnetAccess) {
    if (!loopback.test(gatewayOrigin) || (bridgeOrigin && !loopback.test(bridgeOrigin)) ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(bootstrap)) throw new Error('Invalid local access configuration');
    this.host = new URL(gatewayOrigin).host;
    this.allowedOrigins = new Set([gatewayOrigin, ...(bridgeOrigin ? [bridgeOrigin] : [])]);
    if(tailnet&&(!/^https:\/\/(?:[a-z0-9-]+\.)+ts\.net$/.test(tailnet.origin)||!tailnet.login||
       !/^[A-Za-z0-9_-]{32,128}$/.test(tailnet.bootstrap)||same(bootstrap,tailnet.bootstrap)))throw new Error('Invalid Tailnet access configuration');
  }

  private tailnetRequest(request:FastifyRequest){
    return this.tailnet&&request.headers.host===new URL(this.tailnet.origin).host&&
      request.headers['x-forwarded-proto']==='https'&&request.headers['tailscale-user-login']===this.tailnet.login;
  }

  checkTransport(request: FastifyRequest) {
    const {headers} = request;
    const remote=this.tailnetRequest(request);
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.ip) || (!remote&&(headers.host !== this.host ||
        Object.keys(headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-') || key.startsWith('tailscale-')))) ||
        headers['sec-fetch-site'] === 'cross-site') return fail(403, 'local_access_required');
    if ((headers.origin !== undefined || request.method !== 'GET') &&
        (!headers.origin || (remote?headers.origin!==this.tailnet?.origin:!this.allowedOrigins.has(headers.origin)))) return fail(403, 'origin_forbidden');
  }

  open(request: FastifyRequest, reply: FastifyReply) {
    const remote=this.tailnetRequest(request);
    if (!same(request.headers.authorization ?? '', 'Bearer ' + (remote?this.tailnet?.bootstrap:this.bootstrap))) return fail(401, 'session_required');
    const now = Date.now();
    for (const [key, session] of this.sessions) if (session.expiry <= now) this.sessions.delete(key);
    if (this.sessions.size >= 32) return fail(429, 'session_limit');
    const key = token();
    const csrf = token();
    this.sessions.set(key, {csrf, expiry: now + lifetime,host:request.headers.host!});
    reply.header('Set-Cookie', this.sessionCookie.name + '=' + key + '; HttpOnly; SameSite=Strict; Path=' +
      this.sessionCookie.path + '; Max-Age=3600'+(remote?'; Secure':''));
    return {csrf, expiresIn: 3600};
  }

  authorize(request: FastifyRequest) {
    const prefix=this.sessionCookie.name+'=';
    const key = request.headers.cookie?.split(';').map(part => part.trim()).find(value => value.startsWith(prefix))?.slice(prefix.length);
    const session = key && this.sessions.get(key);
    if (!key || !session || session.expiry <= Date.now() || session.host!==request.headers.host) return fail(401, 'session_required');
    if (request.method !== 'GET' &&
        (typeof request.headers['x-snow-csrf'] !== 'string' || !same(request.headers['x-snow-csrf'], session.csrf))) {
      return fail(403, 'csrf_invalid');
    }
    return key;
  }

  resume(request: FastifyRequest) {
    const session = this.sessions.get(this.authorize(request))!;
    return {csrf: session.csrf};
  }
}
