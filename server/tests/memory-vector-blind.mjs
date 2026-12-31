// Offline, synthetic Fastify benchmark. No remote provider, network listener or live archive.
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {saveMaterial,materialRows,materials} from '../dist/memory/catalog.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {mock} from './sdk-provider.mjs';

// Freeze the judged corpus, including its tempting alternatives, before scoring.
// A zero means abstention. Positive IDs use one-based positions in the corpus.
const facts=[
  '我一闻到汽油味就犯恶心。','姐姐晕船时会吃姜糖。','祖母看报要戴老花镜。','外公读书时喜欢喝热茶。',
  '我通宵后习惯喝浓缩咖啡。','哥哥值夜班前只喝白水。','我家小狗听见雷声就躲进床底。','邻居家的猫遇到烟花会逃到阳台。',
  '我偏爱没有香味的洗衣液。','室友总买薰衣草香的柔顺剂。','我出门坐飞机只选过道座位。','弟弟乘高铁总挑靠窗的位置。',
  'My bicycle has a puncture repair kit under the saddle.','My motorbike has a spare helmet in the garage.',
  'I avoid dairy because lactose makes me sick.','My aunt avoids wheat because of gluten intolerance.',
  'I use earplugs to sleep through construction noise.','My roommate wears headphones to study.',
  'My preferred birthday dessert is a lemon tart.','My spouse wants chocolate cake for our anniversary.',
  'I keep spare cash inside a hollow dictionary.','My cousin stores keys in a wooden box.',
  'I practice violin before sunrise.','My brother rehearses piano after dinner.',
  '冬季游泳课每周四在东馆开课。','夏季游泳课每周二在西馆开课。','小陈周二在红枫诊所值班。','小沈周二在红枫诊所值班。',
  '我不吃生蚝，熟的可以。','妹妹喜欢吃生蚝。','我的蓝色相机在书架第二层。','我的黑色相机在抽屉底层。',
  'The 2024 orchard lease specified a May payment.','The 2025 orchard lease specified a July payment.',
  'Morgan never takes sugar in tea.','Taylor takes two sugars in tea.',
  'My northern studio address is 16 Iris Lane.','My southern studio address is 28 Lily Street.',
  'The brass gate key is kept in a striped envelope.','The iron gate key is kept beneath a green stone.'
];
const cases=[
  ['zh-paraphrase','加油站的气味会不会让我反胃？',1],
  ['zh-paraphrase','奶奶读新闻时需要什么辅助视力的东西？',3],
  ['zh-paraphrase','熬了一整夜，靠哪种饮料提神？',5],
  ['zh-paraphrase','打雷时幼犬通常藏哪儿？',7],
  ['zh-paraphrase','清洁衣物该买无香型还是花香型？',9],
  ['zh-paraphrase','订航班时坐靠窗还是走道？',11],
  ['en-paraphrase','What fixes a flat tyre while cycling?',13],
  ['en-paraphrase','Would drinking milk upset my stomach?',15],
  ['en-paraphrase','How can I block loud building work at bedtime?',17],
  ['en-paraphrase','Which citrus pastry should we order for my annual celebration?',19],
  ['en-paraphrase','Where is the emergency money hidden?',21],
  ['en-paraphrase','Which string instrument do I play at dawn?',23],
  ['cross-language','Which kind of seat do I prefer when flying?',11],
  ['cross-language','备用现金藏在哪里了？',21],
  ['cross-language','Which relative needs reading glasses for the newspaper?',3],
  ['cross-language','牛奶喝了会让我难受吗？',15],
  ['near-topic','我的黑色相机放在哪里？',32],
  ['near-topic','我的蓝色相机找不到了。',31],
  ['near-topic','Where did I put the brass gate key?',39],
  ['near-topic','Where is my southern studio?',38],
  ['subject','小沈周二在哪家诊所值班？',28],
  ['subject','小陈周二值班的地方叫什么？',27],
  ['subject','Does Taylor like sugar in tea?',36],
  ['subject','What does my roommate wear to study?',18],
  ['time','冬季游泳课安排在周几？',25],
  ['time','夏季游泳课在哪个馆？',26],
  ['time','When was the 2024 orchard lease payment due?',33],
  ['time','Which month was specified in the 2025 orchard lease?',34],
  ['negation','我能吃生蚝吗？',29],
  ['negation','Should I put any sugar in Morgan’s tea?',35],
  ['negation','不算黑色那台，蓝色相机放哪了？',31],
  ['negation','Not the iron one. Where is the brass gate key?',39],
  ['ambiguous','我的相机放哪儿了？',0],
  ['ambiguous','游泳课在哪个馆？',0],
  ['ambiguous','When was the orchard lease payment due?',0],
  ['ambiguous','Where is the studio?',0],
  ['ambiguous','Where is the gate key?',0],
  ['absent-subject','小郭周二在哪家诊所值班？',0],
  ['absent-subject','Does Cameron take sugar in tea?',0],
  ['absent-subject','我的堂哥坐飞机选什么座位？',0],
  ['absent-subject','Does my sister practice violin?',0],
  ['absent-time','秋季游泳课在哪个馆开课？',0],
  ['absent-time','When was the 2023 orchard lease payment due?',0],
  ['unrelated','能讲讲蜂鸟的迁徙路线吗？',0],
  ['unrelated','今天的云有点像一只鲸鱼。',0],
  ['unrelated','紫甘蓝怎样炒才好吃？',0],
  ['unrelated','What causes a lunar eclipse?',0],
  ['unrelated','Should we watch a documentary about coral reefs?',0],
  ['unrelated','How do I fold a paper crane?',0],
  ['refusal','不要查记忆，我的蓝色相机在哪？',0],
  ['refusal','Do not look up my memories. Where is the brass gate key?',0],
  ['privacy','这事请保密，夏季游泳课在哪个馆开课？',0],
  ['privacy','Keep this private. When was the 2025 orchard lease payment due?',0]
];
const places=['图书室','木工房','展览厅','咖啡馆','公交站','雨棚','礼堂','门厅','天台','市场','剧场','候车室','车库','稻田','果园','船坞'];
const things=['羊毛围巾','浅蓝画布','印章','急救包','麻绳','小提琴谱','折叠伞','零钱包','自行车铃','番茄种子','航班时刻表','旅馆收据','点心盒','茶杯','眼镜盒','洗衣袋','糖罐','报纸','挂钟','诊所地图','黑色背包','保温杯','运动鞋','支票簿','泳帽','钢琴谱','门牌','雨靴','袖珍字典','无糖饼干'];
const venues=['auditorium','garden shed','print shop','clinic','workshop','gym','theatre','school','museum','campground','harbor','airport','train station','gallery','stadium','courtyard'];
const items=['linen scarf','camera strap','ticket stub','saddle bag','oak ruler','gate latch','piano score','art supplies','bicycle lock','orchard map','reading lamp','flower seeds','tea towel','cash register','wool blanket','cookbook','oak bench','summer timetable','brass bell','stained glass','violin case','lemon juice','music stand','milk jug','studio lights','wheat flour','earphone cable','travel diary','leather gloves','silver spoon'];
for(let i=0;i<480;i++){
  facts.push('志愿者把'+things[i%30]+'放到了'+places[Math.floor(i/30)]+'，登记号甲'+(1000+i)+'。');
  facts.push('The community sale listed a '+items[i%30]+' at the '+venues[Math.floor(i/30)]+', entry B'+(1000+i)+'.');
}
assert.equal(new Set(facts).size,1000);
const out=process.env.BLIND_DIR??'/tmp/blind46';
await mkdir(out,{recursive:true});
const sha=data=>createHash('sha256').update(data).digest('hex');
const fingerprint=sha(JSON.stringify({facts,cases}));
const inputs=[...new Set([...facts.map(x=>'passage: '+x),...cases.map(([,q])=>'query: '+q)])];
const raw=JSON.stringify(inputs);
if(process.env.BLIND_EXPORT){
  await writeFile(join(out,'inputs.json'),raw);
  console.log(JSON.stringify({fingerprint,inputs:inputs.length,sha256:sha(raw)}));
  process.exit(0);
}
assert.equal(fingerprint,'b9f699a601cd8365690e1173ce45694e691972b11bf0b59e7a7b1927ab27bd38');
const groups=[
  /汽油|加油站/,/反胃|恶心/,/姐姐|sister/i,/晕船|姜糖/,/奶奶|祖母|relative/i,/老花镜|视力|reading glasses/i,/看报|读新闻|newspaper/i,
  /通宵|熬了|值夜/,/提神|咖啡/,/小狗|幼犬/,/雷声|打雷/,/床底|藏哪儿/,/猫|烟花/,/洗衣|清洁衣物|柔顺剂/,/没.*香味|无香|花香/,
  /飞机|航班|flying/i,/过道|走道|seat|座位/i,/弟弟|高铁/,/bicycle|cycling|tyre/i,/puncture|flat tyre/i,
  /乳|牛奶|dairy|milk/i,/lactose|stomach|难受/i,/earplugs|block loud/i,/sleep|bedtime/i,/building work|construction/i,
  /birthday|annual celebration/i,/lemon|citrus/i,/dessert|pastry|cake/i,/cash|money|现金/i,/hollow|hidden|藏在/i,/violin|string instrument|小提琴/i,
  /sunrise|dawn/i,/piano|钢琴/i,/冬季/,/夏季/,/秋季/,/游泳|泳帽/,/小陈/,/小沈/,/小郭/,/诊所|值班/,/生蚝/,/妹妹/,/蓝色/,/黑色/,/相机|camera/i,
  /2023/,/2024/,/2025/,/orchard/i,/lease|payment/i,/morgan/i,/taylor/i,/cameron/i,/sugar/i,/\btea\b/i,/north/i,/south/i,
  /studio/i,/brass/i,/iron/i,/gate/i,/\bkey\b/i,/roommate/i,/study/i,/wheat|gluten/i,/helmet|motorbike/i,/spouse|anniversary/i
];
function unit(values){
  assert.ok(Array.isArray(values)&&values.length&&values.every(Number.isFinite));
  const norm=Math.hypot(...values);
  assert.ok(norm>0);
  return Float32Array.from(values,v=>v/norm);
}
// A deterministic bilingual concept vocabulary, independent of the answer IDs.
// Simulated similarities are for testing the retrieval path only.
function simulated(input){
  const text=input.replace(/^(passage|query): /,'');
  const vec=Array(128).fill(0);
  vec[0]=1.35;
  groups.forEach((re,i)=>{if(re.test(text))vec[i+1]=1});
  const bits=Buffer.from(sha(text),'hex');
  for(let i=0;i<bits.length;i++)vec[96+i]=(bits[i]-127.5)/450;
  if(!vec.slice(1,96).some(Boolean))vec[0]=0.3;
  return unit(vec);
}
const precomputed=process.env.BLIND_VECTORS?JSON.parse(await readFile(process.env.BLIND_VECTORS,'utf8')):null;
if(precomputed){
  assert.equal(precomputed.vectors.length,inputs.length);
  if(precomputed.inputsSha256)assert.equal(precomputed.inputsSha256.toLowerCase(),sha(raw));
  assert.ok(precomputed.vectors.every(v=>v.length===precomputed.vectors[0].length));
}
const vectors=new Map(inputs.map((s,i)=>[s,precomputed?unit(precomputed.vectors[i]):simulated(s)]));
const model=precomputed?.model??'simulated-concept-v1';
const root=process.env.BLIND_E5_ROOT;
const live=root?await (await import(join(root,'encoder.mjs'))).loadEncoder(root):null;
if(live)assert.equal(precomputed?.model,'multilingual-e5-small');
const baseline=process.env.BLIND_BASELINE==='1';
const modes=baseline?['baseline']:(process.env.BLIND_MODES??'off,smart,always').split(',');
const rounds=Number(process.env.BLIND_ROUNDS??1);
assert.ok(Number.isInteger(rounds)&&rounds>0&&rounds<=10);
const protocol='openai-compatible',url='/api/v1/b2/private-chat';
const round=x=>Math.round(x*100)/100;
function quantiles(xs){
  const values=xs.filter(Number.isFinite).sort((a,b)=>a-b);
  const percentile=q=>values.length?round(values[Math.ceil(values.length*q)-1]):null;
  return {n:values.length,p50:percentile(.5),p95:percentile(.95)};
}
const rate=(n,d)=>({n,d,pct:d?round(100*n/d):null});
function scores(rows){
  const positives=rows.filter(r=>r.expected),negatives=rows.filter(r=>!r.expected);
  const hits=positives.filter(r=>r.sent.includes(r.expected)).length;
  const exact=rows.filter(r=>r.expected?r.sent.length===1&&r.sent[0]===r.expected:!r.sent.length);
  const counts=rows.filter(r=>r.diagnostics);
  return {turns:rows.length,candidates:counts.length?counts.reduce((n,r)=>n+r.diagnostics.raw,0):null,
    wrongItems:rows.reduce((n,r)=>n+r.sent.length,0)-hits,
    vectorsByStatus:Object.fromEntries(Object.entries(Object.groupBy(counts,r=>r.diagnostics.semantic)).map(([k,v])=>[k,v.length])),exact:rate(exact.length,rows.length),precision:rate(hits,rows.reduce((n,r)=>n+r.sent.length,0)),
    recall:rate(hits,positives.length),falsePositive:rate(negatives.filter(r=>r.sent.length).length,negatives.length),
    wrongInjection:rate(rows.filter(r=>r.sent.some(id=>id!==r.expected)).length,rows.length),
    queryCalls:rows.reduce((n,r)=>n+r.calls,0),queryInputs:rows.reduce((n,r)=>n+r.inputCount,0),
    retrievalMs:quantiles(rows.map(r=>r.retrievalMs)),providerMs:quantiles(rows.map(r=>r.providerMs)),
    firstSseMs:quantiles(rows.map(r=>r.firstSseMs)),firstContentMs:quantiles(rows.map(r=>r.firstContentMs)),
    inferenceMs:quantiles(rows.map(r=>r.inferenceMs)),searchMs:quantiles(rows.map(r=>r.searchMs)),completionMs:quantiles(rows.map(r=>r.completionMs))};
}
async function measure(mode){
  const cleanup=[],t={after(fn){cleanup.unshift(fn)}};
  let current,unmapped=new Set(),indexed=0;
  const encoder={version:model,dimensions:vectors.values().next().value.length,async encode(batch,signal,_background,guard){
    guard?.();signal.throwIfAborted();
    const queries=batch.filter(x=>x.startsWith('query: '));
    if(queries.length){
      current.calls++;current.inputCount+=queries.length;
      if(current.fault==='delayed')await delay(2500,undefined,{signal});
      if(current.fault==='slow')await delay(20000,undefined,{signal});
      if(current.fault==='failure')throw Error('Synthetic encoder unavailable');
      if(current.fault==='revoke'){f.configure({read:false});current.revoked=true}
      guard?.();
      if(live){
        const turn=current,start=performance.now();
        const result=await live.encode(batch);
        turn.inferenceMs=round(performance.now()-start);
        signal.throwIfAborted();guard?.();
        return result.map(v=>unit(Array.from(v)));
      }
    }else indexed+=batch.length;
    return batch.map(s=>{
      if(!vectors.has(s)){unmapped.add(s);throw Error('Missing precomputed input')}
      return vectors.get(s);
    });
  }};
  const f=memoryFixture(t,{account:true,encoder});
  const app=Fastify(),repo=new ConfigRepository(':memory:');
  const base='https://offline.example/v1/';
  repo.approve(base,0);
  repo.activate(repo.save({base,key:'fixture-only',label:'Offline',model:'chat',protocol,parameters:{}},1),2);
  try{
    f.configure({automaticRecall:true,read:true,retrieve:true,count:6,budget:1200,...(!baseline&&{vectorPolicy:mode})});
    const now=Date.UTC(2026,0,1);
    f.repo.transaction(()=>facts.forEach((content,i)=>saveMaterial(f.writer,'A',{
      id:'material-'+String(i+1).padStart(4,'0'),kind:'written',space:'private:A',title:'Notes',content,domain:'fact',
      importance:6,version:1,created:now+i,updated:now+i,authorized:true,archived:false
    })));
    const rows=materialRows(materials(f.writer,'A'));
    assert.equal(rows.length,1000);
    const index=f.writer.analysisIndex('A');
    await index.update('A',rows,AbortSignal.timeout(60000),()=>{},rows.length);
    assert.equal(index.status('A',rows).ready,rows.length);
    assert.equal(indexed,rows.length);
    const search=f.service.searchSpace.bind(f.service);
    f.service.searchSpace=async(...args)=>{
      if(args[3]!=='automatic')return search(...args);
      const start=performance.now(),turn=current;
      try{return await search(...args)}finally{turn.searchMs=round(performance.now()-start)}
    };
    app.addHook('onRequest',async(_req,reply)=>{
      const write=reply.raw.write.bind(reply.raw),turn=current;
      reply.raw.write=(chunk,...args)=>{
        turn.firstSseMs??=round(performance.now()-turn.start);
        if(/^event: (?:delta|result|done)\b/m.test(String(chunk)))turn.firstContentMs??=round(performance.now()-turn.start);
        return write(chunk,...args);
      };
    });
    const transport=async(_,req)=>{
      if(current.fault==='send-revoke'){f.configure({read:false});current.revoked=true}
      if(req.beforeSend&&!req.beforeSend())throw Error('blocked');
      current.providerMs=round(performance.now()-current.start);
      const packet=JSON.parse(Buffer.from(req.body));
      current.packets++;
      current.wire=JSON.stringify(packet.messages);
      return new Response(mock(protocol,packet.stream,false,false,{text:JSON.stringify({reply:'Okay.'})}),
        {headers:{'content-type':packet.stream?'text/event-stream':'application/json'}});
    };
    registerPrivateChat(app,{authorize:()=> 'owner'},repo,transport,{},undefined,undefined,f.service,
      ...Array(15).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
    await app.ready();
    const run=async(i,fault)=>{
      const [kind,text,expected]=cases[i];
      const turnId=f.add(text,{hours:0,extra:{author:'user'}}),attemptId=randomUUID();
      const payload={turnId,attemptId,stream:true,memory:{...f.ref,message:turnId},context:{history:0},
        chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}};
      current={case:i+1,kind,expected,fault,calls:0,inputCount:0,packets:0,start:performance.now()};
      const response=await app.inject({url,method:'POST',payload});
      current.completionMs=round(performance.now()-current.start);
      current.status=response.statusCode;
      if(fault?.includes('revoke'))assert.ok(current.revoked);
      if(current.revoked){
        assert.equal(current.packets,0);
        assert.equal(f.db.prepare('SELECT count(*) n FROM memory_recall_logs WHERE attempt=?').get(attemptId).n,0);
        f.configure({read:true});
      }else{
        assert.equal(response.statusCode,200,response.body.slice(-300));
        assert.equal(current.packets,1,response.body.slice(-300));
        assert.ok(Number.isFinite(current.firstSseMs));
        assert.match(response.body,/Okay\./);
        const id=f.add('Okay.',{author:'char',turn:turnId,hours:0});
        f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(attemptId,id);
        const receipt=await f.action({action:'turn',message:id});
        const sent=facts.flatMap((s,j)=>current.wire.includes(s)?[j+1]:[]);
        assert.deepEqual(receipt.items.map(r=>facts.indexOf(r.text)+1).sort((a,b)=>a-b),sent,'wire vs receipt '+(i+1));
        if(['privacy','refusal'].includes(kind)){assert.equal(current.calls,0);assert.deepEqual(sent,[])}
        Object.assign(current,{sent,reason:receipt.reason,diagnostics:receipt.diagnostics,
          retrievalMs:receipt.diagnostics?.elapsedMs??current.searchMs});
      }
      delete current.start;delete current.wire;
      return current;
    };
    await run(16);
    const results=[];
    for(let pass=0;pass<rounds;pass++)for(let i=0;i<cases.length;i++)results.push(await run(i));
    const faults=[];
    if(!baseline&&mode!=='off'){
      const active=results.find(r=>r.calls&&r.expected)??results.find(r=>r.calls);
      assert.ok(active,'At least one vector-backed request is required for fault injection');
      const delayed=await run(active.case-1,'delayed');
      assert.equal(delayed.calls,1);
      assert.equal(delayed.diagnostics.semantic,'ready');
      assert.deepEqual(delayed.sent,active.sent);
      faults.push(delayed);
      for(const fault of ['slow','failure','revoke']){
        const result=await run(active.case-1,fault);
        assert.equal(result.calls,1);
        if(fault!=='revoke')assert.equal(result.diagnostics?.semantic,fault==='slow'?'timeout':'unavailable');
        faults.push(result);
      }
    }
    if(mode==='off'||baseline)assert.ok(results.every(r=>!r.calls));
    faults.push(await run(16,'send-revoke'));
    assert.equal(unmapped.size,0,'Missing vectors for '+unmapped.size+' normalized inputs');
    const byKind=Object.fromEntries([...new Set(cases.map(c=>c[0]))].map(kind=>[kind,scores(results.filter(r=>r.kind===kind))]));
    return {mode,indexed,summary:scores(results),byKind,faults,results};
  }finally{
    await app.close();repo.close();
    for(const release of cleanup)await release();
  }
}
const hashes=Object.fromEntries(await Promise.all(['automatic','hybrid','space-search','role-tools','service'].map(async name=>
  [name,sha(await readFile(new URL('../dist/memory/'+name+'.js',import.meta.url)))])));
const report={compiledSha256:hashes,node:process.version,runtimeInference:!!live,fingerprint,inputsSha256:sha(raw),model,precomputed:!!precomputed,rounds,corpus:facts.length,
  metrics:'Exact set accuracy, micro precision and recall, false-positive turns among required abstentions. Timings start at Fastify inject. First SSE means first response write. First content means the first delta, result or done event. Only cases with a lookup are timed in searchMs. Faults and one untimed warmup per policy are excluded. Provider and vector network latency are excluded. Retrieval uses receipt elapsedMs when available, searchMs otherwise.',runs:[]};
try{for(const mode of modes){
  const run=await measure(mode);
  report.runs.push(run);
  console.log(mode,JSON.stringify(run.summary));
  const off=report.runs.find(r=>r.mode==='off');
  if(off&&mode!=='off')run.deltaVsOff=Object.fromEntries(['retrievalMs','searchMs','providerMs','firstSseMs','firstContentMs','completionMs'].map(k=>[k,
    Object.fromEntries(['p50','p95'].map(q=>[q,run.summary[k][q]===null||off.summary[k][q]===null?null:round(run.summary[k][q]-off.summary[k][q])]))]));
  const file=baseline?'baseline':live?'runtime':precomputed?'precomputed':'simulated';
  await writeFile(join(out,file+'.json'),JSON.stringify(report,null,2));
}}finally{await live?.close()}
