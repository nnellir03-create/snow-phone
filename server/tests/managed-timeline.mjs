// Isolated UTC lab only. Temporary trigger rows share the transaction of each
// observed change. No message contents, credentials or durable business schema.
export function trace(db,append){
  db.exec('CREATE TEMP TABLE lab_trace(seq INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER,body TEXT)');
  const watch=(table,fields,condition='1')=>{
    for(const op of ['INSERT','UPDATE']){
      db.exec(`CREATE TEMP TRIGGER lab_${table}_${op} AFTER ${op} ON main.${table}
        WHEN ${op==='INSERT'?'1':condition} BEGIN
        INSERT INTO lab_trace(at,body) VALUES(CAST(round(unixepoch('subsec')*1000) AS INTEGER),json_object(${fields})); END`);
    }
    // SQLite defers checking NEW/OLD columns until the first statement.
    // Compile both paths before the scheduler can swallow a trigger error.
    db.prepare('EXPLAIN INSERT INTO '+table+' DEFAULT VALUES').all();
    const column=db.prepare('PRAGMA table_info('+table+')').get().name;
    db.prepare('EXPLAIN UPDATE '+table+' SET '+column+'='+column).all();
  };
  watch('wake_events',"'k','event','id',new.id,'role',new.role,'token',new.token,'due',new.due,'deadline',new.deadline,'state',new.state");
  watch('wake_guard',"'k','gate','next',new.next_send,'period',new.period,'enabled',new.enabled,'fails',new.failures",
    'old.next_send<>new.next_send OR old.period<>new.period OR old.enabled<>new.enabled OR old.failures<>new.failures');
  watch('wake_control',`'k','control','role',new.role,'cool',json_extract(new.payload,'$.cool'),
    'token',json_extract(new.payload,'$.idle.token'),'due',json_extract(new.payload,'$.idle.due'),
    'deadline',json_extract(new.payload,'$.idle.until')`);
  watch('managed_calls',"'k','call','task',new.task,'role',new.role,'token',new.token,'state',new.state");
  watch('memory_jobs',"'k','job','role',new.role_id,'token','memory-'||new.id,'state',new.state,'due',new.created");
  watch('daily_runs',"'k','daily','role',new.role,'token',new.token,'state',new.state,'task',new.kind,'day',new.day");
  const rows=db.prepare('SELECT * FROM lab_trace ORDER BY seq');
  return ()=>{
    for(const r of rows.all())append({seq:r.seq,at:r.at,...JSON.parse(r.body)});
    db.exec('DELETE FROM lab_trace');
  };
}

// Replay transitions independently of minute-level ready/oldest. Split time at
// every expiry, release, UTC quota reset, quiet boundary and observed transition.
export function timeline(rows,start,end){
  const day=86400000,quiet=8*3600000,stop=23*3600000;
  const points=new Set([start,end]),events=new Map(),idle=new Map(),cool=new Map(),sent=new Set(),jobs=new Map();
  let prev=0;
  for(const [i,r] of rows.entries()){
    if(r.seq!==i+1||!Number.isSafeInteger(r.at)||r.at<prev)throw Error('Incomplete queue chronology');
    prev=r.at;
    for(const t of [r.at,r.due,r.deadline,r.next,r.cool])if(Number.isSafeInteger(t)&&t<=end)points.add(t);
  }
  const times=[...points].filter(t=>t>=rows[0].at&&t<=end);
  for(let d=Math.floor(rows[0].at/day)*day;d<end;d+=day){
    for(const t of [d,d+quiet,d+stop])if(t>rows[0].at&&t<end)times.push(t);
  }
  times.sort((a,b)=>a-b);
  const waits=Object.create(null),counts=new Map(),roles=new Map(),current=new Set();
  let index=0,next=0,peak=0,oldest=0,received=0,closed=0,paused=false;
  for(let j=0;j<times.length;j++){
    const t=times[j],date=Math.floor(t/day);
    while(index<rows.length&&rows[index].at<=t){
      const r=rows[index++],key=r.token;
      if(r.k==='gate'){next=r.next;paused=r.enabled===0||r.fails>=3}
      if(r.k==='control'){
        cool.set(r.role,r.cool);
        if(key)idle.set(r.role,r);else idle.delete(r.role);
      }
      if(r.k==='event'){
        if(r.state==='waiting'){if(!events.has(key))received++;events.set(key,r)}
        else if(events.delete(key))closed++;
      }
      if(r.k==='job'){
        if(r.state==='pending')jobs.set(key,r);else jobs.delete(key);
      }
      if(r.k==='call'){
        if(r.state==='sent'){
          if(sent.has(key)||current.size)throw Error('Duplicate dispatch or concurrent inference');
          sent.add(key);current.add(key);jobs.delete(key);
          if(['event','habit','idle'].includes(r.task)){
            const k=date+':'+r.role;
            counts.set(date,(counts.get(date)??0)+1);roles.set(k,(roles.get(k)??0)+1);
          }
        }else if(!current.delete(key))throw Error('Missing reservation');
      }
    }
    const span=(times[j+1]??end)-t;
    if(span<=0||current.size)continue;
    const heads=new Map();
    if(!paused&&t>=next&&t%day>=quiet&&t%day<stop&&(counts.get(date)??0)<5){
      for(const r of [...events.values(),...idle.values()]){
        if(t<r.due||t>=r.deadline||t<(cool.get(r.role)??0)||(roles.get(date+':'+r.role)??0)>=2)continue;
        const head=heads.get(r.role);
        if(!head||r.k==='event'&&(r.deadline<head.deadline||r.deadline===head.deadline&&r.id<head.id))heads.set(r.role,r);
      }
    }
    if(t>=start)peak=Math.max(peak,heads.size+jobs.size);
    for(const r of [...heads.values(),...jobs.values()]){
      const duration=waits[r.token]=(waits[r.token]??0)+span;
      if(t>=start)oldest=Math.max(oldest,duration);
    }
  }
  return {oldest,peak,received,closed,pending:events.size,dispatched:sent.size,inFlight:current.size,waits};
}
