import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {BlockList} from 'node:net';
import {Readable} from 'node:stream';
import {fail, ServiceError} from './contracts.ts';
import {upstreamTimer} from './runtime-log.ts';

const blocked = new BlockList();
for (const [address, width] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
] as const) blocked.addSubnet(address, width);

// Process-local guards, never represented by provider-controlled headers.
export const authorizedBodies=new WeakMap<Response,{check:()=>void;protocolDone:()=>void}>();
export type UpstreamRequest = {
  beforeSend?:()=>boolean;
  waitForReply?:boolean;
  onConnected?:()=>void;
  onSent?:()=>void;
  mcp?:boolean;
  method: 'GET' | 'POST'; headers: Record<string, string>; body?: Uint8Array; signal: AbortSignal;
};
export type Transport = (url: URL, req: UpstreamRequest) => Promise<Response>;
export interface Endpoint {base: URL; address: string}
type ResolveIPv4 = (hostname: string) => Promise<{address: string}[]>;

export class EndpointPolicy {
  constructor(private readonly resolve: ResolveIPv4 = hostname => lookup(hostname, {all: true, family: 4})) {}

  base(input: string | undefined) {
    if (!input) return fail(422, 'endpoint_missing');
    let url: URL;
    try { url = new URL(input); } catch { return fail(422, 'endpoint_forbidden'); }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash ||
        !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/i.test(url.hostname) ||
        !/^\/[a-zA-Z0-9/_-]*$/.test(url.pathname)) {
      return fail(422, 'endpoint_forbidden');
    }
    url.pathname = url.pathname.replace(/\/chat\/completions\/?$/, '').replace(/\/*$/, '/');
    return url;
  }

  async connect(url: URL, signal: AbortSignal): Promise<Endpoint> {
    const addresses = await abortable(this.resolve(url.hostname), signal);
    if (!addresses.length || addresses.some(record => blocked.check(record.address))) {
      return fail(422, 'endpoint_forbidden');
    }
    return {base: url, address: addresses[0].address};
  }
}

export async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => {});
    throw signal.reason;
  }
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, {once: true});
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function httpsTransport(policy: EndpointPolicy): Transport {
  return secureRequest(policy);
}

// A host-owned, single-destination byte tunnel. TLS and name verification stay in SP.
export function socketTransport(socketPath:string):Transport {
  return secureRequest(undefined,socketPath);
}
function secureRequest(policy?:EndpointPolicy,socketPath?:string):Transport {
  return async (url, input) => {
    const report=upstreamTimer(input.method,input.signal,input.mcp);
    let endpoint: Endpoint;
    try {
      endpoint = policy?await policy.connect(url, input.signal):{base:url,address:''};
      input.signal.throwIfAborted();
    }
    catch (error) {
      report?.(undefined,error instanceof ServiceError?error.code:'provider_unreachable');
      if (input.signal.aborted || error instanceof ServiceError) throw error;
      return fail(502, 'provider_unreachable');
    }
    return new Promise<Response>((resolve, reject) => {
      const req = request(endpoint.base, {
        method: input.method, headers: input.headers, signal: input.signal,
        agent: false, family: 4,
        ...(policy?{lookup: (_host:string, _options:unknown, callback:(err:null,address:string,family:number)=>void) => callback(null, endpoint.address, 4)}
          :{socketPath,servername:url.hostname,rejectUnauthorized:true})
      }, response => {
        const status = response.statusCode ?? 502;
        if (status >= 300 && status < 400) {
          report?.(status,'provider_redirect');
          response.destroy();
          reject(new ServiceError(502, 'provider_redirect'));
          return;
        }
        if(report){
          response.once('end',()=>report(status));
          response.once('close',()=>report(status,response.complete?undefined:'upstream_stream_incomplete'));
        }
        const headers = new Headers();
        if(input.mcp&&typeof response.headers['mcp-session-id']==='string')
          headers.set('mcp-session-id',response.headers['mcp-session-id']);
        if (response.headers['content-type']) headers.set('content-type', response.headers['content-type']);
        const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(response);
        if (!body) response.resume();
        resolve(new Response(body as ReadableStream<Uint8Array> | null, {status, headers}));
      });
      req.on('error', () => reject(input.signal.aborted ? input.signal.reason : new ServiceError(502, 'provider_unreachable')));
      if(input.onConnected)req.once('socket',socket=>socket.once('secureConnect',input.onConnected!));
      if(input.onSent)req.once('finish',input.onSent);
      if(input.waitForReply&&!socketPath)req.setSocketKeepAlive(true,15000);
      if(!input.beforeSend)req.end(input.body);
      else {
        // agent:false creates a fresh TLS socket. Do not queue HTTP headers or
        // body before the final check, even if the handshake takes a long time.
        const allowed=input.beforeSend;
        req.once('socket',socket=>socket.once('secureConnect',()=>{
          if(req.destroyed)return;
          if(input.signal.aborted||!allowed()){req.destroy(new Error('Dispatch invalidated'));return}
          req.end(input.body);
        }));
      }
    }).catch(error=>{
      report?.(undefined,'provider_unreachable');
      throw error;
    });
  };
}

const interrupted=new WeakSet<Response>();
export const bodyInterrupted=(response:Response)=>interrupted.has(response);

export async function readBody(response: Response, max: number, signal: AbortSignal) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const {done, value} = await abortable(reader.read(), signal).catch(error=>{
        interrupted.add(response);
        throw error;
      });
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > max) return fail(502, 'provider_output_too_large');
      chunks.push(Buffer.from(value));
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
