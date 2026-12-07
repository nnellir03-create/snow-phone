import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import type {FastifyReply, FastifyRequest} from 'fastify';
import {fail} from './contracts.ts';

const hash = (value: string) => createHash('sha256').update(value).digest();
const same = (left: string, right: string) => timingSafeEqual(hash(left), hash(right));
const token = () => randomBytes(32).toString('base64url');
const cookieName = 'snow_ai_session';
const lifetime = 60 * 60 * 1000;
const loopback = /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/;

export class LocalAccess {
  private readonly sessions = new Map<string, {csrf: string; expiry: number}>();
  private readonly allowedOrigins: Set<string>;
  private readonly host: string;

  constructor(gatewayOrigin: string, bridgeOrigin: string | undefined, private readonly bootstrap: string) {
    if (!loopback.test(gatewayOrigin) || (bridgeOrigin && !loopback.test(bridgeOrigin)) ||
        !/^[A-Za-z0-9_-]{32,128}$/.test(bootstrap)) throw new Error('Invalid local access configuration');
    this.host = new URL(gatewayOrigin).host;
    this.allowedOrigins = new Set([gatewayOrigin, ...(bridgeOrigin ? [bridgeOrigin] : [])]);
  }

  checkTransport(request: FastifyRequest) {
    const {headers} = request;
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.ip) || headers.host !== this.host ||
        Object.keys(headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-') || key.startsWith('tailscale-')) ||
        headers['sec-fetch-site'] === 'cross-site') return fail(403, 'local_access_required');
    if ((headers.origin !== undefined || request.method !== 'GET') &&
        (!headers.origin || !this.allowedOrigins.has(headers.origin))) return fail(403, 'origin_forbidden');
  }

  open(request: FastifyRequest, reply: FastifyReply) {
    if (!same(request.headers.authorization ?? '', 'Bearer ' + this.bootstrap)) return fail(401, 'session_required');
    const now = Date.now();
    for (const [key, session] of this.sessions) if (session.expiry <= now) this.sessions.delete(key);
    if (this.sessions.size >= 32) return fail(429, 'session_limit');
    const key = token();
    const csrf = token();
    this.sessions.set(key, {csrf, expiry: now + lifetime});
    reply.header('Set-Cookie', cookieName + '=' + key + '; HttpOnly; SameSite=Strict; Path=/api/v1/ai; Max-Age=3600');
    return {csrf, expiresIn: 3600};
  }

  authorize(request: FastifyRequest) {
    const key = request.headers.cookie?.split(';').map(part => part.trim()).find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
    const session = key && this.sessions.get(key);
    if (!key || !session || session.expiry <= Date.now()) return fail(401, 'session_required');
    if (request.method !== 'GET' &&
        (typeof request.headers['x-snow-csrf'] !== 'string' || !same(request.headers['x-snow-csrf'], session.csrf))) {
      return fail(403, 'csrf_invalid');
    }
    return key;
  }
}
