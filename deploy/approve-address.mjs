import {lookup} from 'node:dns/promises';
import {openSync,writeFileSync,fsyncSync,closeSync,renameSync,lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {pin} from './private-control.mjs';
import {configBase} from '../server/dist/b1/client.js';
import {protocols} from '../server/dist/b1/native.js';

// Run as the designated operator UID on the resolver host. No keys or HTTP.
const [dir,protocol,base]=process.argv.slice(2);
if(!protocols.includes(protocol)||configBase(base,protocol).href!==base)throw Error('Canonical base required');
const d=lstatSync(dir);
if(!d.isDirectory()||d.uid!==process.getuid()||realpathSync(dir)!==dir||(d.mode&0o7777)!==0o700)throw Error('Unsafe directory');
const observed=Date.now();
const addresses=(await lookup(new URL(base).hostname,{family:4,all:true})).map(r=>r.address);
if(!addresses.length||addresses.length>64)throw Error('DNS denied');
addresses.forEach(pin);
const tmp=join(dir,randomUUID()),fd=openSync(tmp,'wx',0o400);
try{writeFileSync(fd,JSON.stringify({base,observed,addresses}));fsyncSync(fd)}finally{closeSync(fd)}
renameSync(tmp,join(dir,'address.json'));
const folder=openSync(dir,'r');
try{fsyncSync(folder)}finally{closeSync(folder)}
