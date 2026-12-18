import tls from 'node:tls';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {pin} from '../deploy/private-control.mjs';
const source=readFileSync(new URL('../deploy/music-relay.mjs',import.meta.url),'utf8');
const parse=Function(source.slice(source.indexOf('const allowed'),source.indexOf('const server='))+';return name')();
for(const host of ['music.163.com','m801.music.126.net','m10.music.126.net','m701.music.126.net','m801.music.126.net.example','example.com','localhost','m0.music.126.net']){
 const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');
 const pending=once(s,'connection');const c=tls.connect({port:s.address().port,host:'127.0.0.1',servername:host});c.on('error',()=>{});
 const [peer]=await pending;const [hello]=await once(peer,'data');
 if(['music.163.com','m801.music.126.net','m10.music.126.net','m701.music.126.net'].includes(host))assert.equal(parse(hello),host);
 else assert.throws(()=>parse(hello));
 assert.throws(()=>parse(hello.subarray(0,36)));
 c.destroy();peer.destroy();s.close();
}
for(const x of ['127.0.0.1','10.0.0.1','169.254.169.254','198.18.0.1','172.16.3.4','192.168.2.2'])assert.throws(()=>pin(x));
console.log('TLS 4 allow 4 deny 8 truncated and 6 IP denials PASS');
