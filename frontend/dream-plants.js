// Keep the order stable. First three seeds are free, later seeds unlock in order.
function createDreamPlants(){
  const flowers={
    pinkrose:['粉玫瑰','Blush rose'],lilybell:['铃兰','Lily of the valley'],sweetpea:['香豌豆','Sweet pea'],
    cosmos:['白秋英','White cosmos'],ranunculus:['杏色花毛茛','Apricot ranunculus'],forgetmenot:['勿忘我','Forget-me-not'],
    hydrangea:['蓝绣球','Blue hydrangea'],tulip:['粉郁金香','Pink tulip'],alyssum:['香雪球','Sweet alyssum'],
    pansy:['三色堇','Pansy'],fuchsia:['倒挂金钟','Fuchsia'],muscari:['葡萄风信子','Grape hyacinth'],
    delphinium:['飞燕草','Delphinium'],daffodil:['洋水仙','Daffodil'],peony:['粉芍药','Pink peony'],
    anemone:['秋明菊','Japanese anemone'],camellia:['白山茶','White camellia'],poppy:['冰岛虞美人','Iceland poppy']
  };
  const ids=Object.keys(flowers),goal=7;
  const tools=['water','sun','dust','prune'];
  const paired=plant=>plant.days.filter(d=>d.user&&d.char).length;
  const today=(plant,day)=>plant?.days.find(row=>row.day===day);
  function seeds(dream){
    // Gifts and exchanges are extra unlocks, even for the next seed in the usual order.
    const found=new Set(dream.found||[]);
    let earned=dream.beds?.length||0;
    return ids.filter((id,index)=>{
      if(index<3||found.has(id))return true;
      if(id===dream.gift||earned===0)return false;
      earned--;
      return true;
    });
  }
  function shards(dream={}){
    // The last day of one pot can also be the first day of another.
    const days=new Set();
    for(const plant of [dream.active,...(dream.beds||[])]){
      for(const row of plant?.days||[])if(row.day&&row.user&&row.char)days.add(row.day);
    }
    const earned=days.size+(dream.watched?.length||0);
    const spent=dream.shardsSpent??0;
    const balance=Number.isSafeInteger(spent)&&spent>=0?Math.max(0,earned-spent):0;
    const unlocked=seeds(dream);
    const choices=ids.filter(id=>id!==dream.gift&&!unlocked.includes(id));
    return {earned,balance,cost:3,choices};
  }

  // A day's first contribution grows the plant. The second adds its paired marking.
  function care(garden,plant,who,task,day,at){
    if(!plant||!tools.includes(task)||task==='prune'&&plant.days.length<3)return false;
    let row=today(plant,day);
    if(row?.[who]||!row&&plant.days.length>=goal)return false;
    if(!row){
      row={day};
      plant.days.push(row);
    }
    row[who]={task,at};
    (garden.cared??={})[task]=true;
    return true;
  }
  function archive(garden,at){
    const dream=garden.dream,plant=dream.active;
    if(plant?.days.length!==goal)return false;
    const journal=garden.journal??={},previous=journal[plant.species];
    // Preserve the last character comment with that planting before opening a new one.
    const beds=dream.beds??=[];
    const last=beds.findLast(bed=>bed.species===plant.species);
    if(last&&previous?.charNote)last.charNote=previous.charNote;
    beds.push({...plant,movedAt:at});
    journal[plant.species]={count:(previous?.count||0)+1,harvest:{started:plant.started,care:goal}};
    delete dream.active;
    return true;
  }
  function act(garden,action,value,day,at){
    if(action==='exchange'){
      const dream=garden.dream;
      if(!dream)return false;
      const {balance,cost,choices}=shards(dream);
      if(balance<cost||!choices.includes(value))return false;
      (dream.found??=[]).push(value);
      dream.shardsSpent=(dream.shardsSpent??0)+cost;
      return true;
    }
    const dream=garden.dream??={};
    if(action==='plant'&&!dream.active&&seeds(dream).includes(value)){
      dream.active={species:value,started:at,days:[]};
    }else if(action==='care')return care(garden,dream.active,'user',value,day,at);
    else if(action==='archive')return archive(garden,at);
    else if(action==='accept'&&dream.gift===value&&ids.includes(value)&&!seeds(dream).includes(value)){
      (dream.found??=[]).push(value);
      delete dream.gift;
    }else if(action==='watch'&&dream.invite){
      (dream.watched??=[]).push({...dream.invite,watchedAt:at});
      delete dream.invite;
    }else if(action==='visits')dream.enabled=!dream.enabled;
    else return false;
    return true;
  }
  // Apply only the server's selected actions, never instructions in the character's prose.
  // The caller commits a draft atomically, so a stale action discards the whole visit.
  function visit(garden,result,day){
    const dream=garden.dream,plant=dream?.active;
    const {actions,note,at,id}=result;
    if(!dream?.enabled||result.tool!=='visit_dream_garden'||result.day!==day||
       !id||dream.lastVisit===id||result.started!==(plant?.started??null)||
       !Array.isArray(actions)||!actions.length||actions.length>3||new Set(actions).size!==actions.length||
       !Number.isSafeInteger(at))return false;
    if(note===undefined){
      if(actions.includes('note'))return false;
    }else if(typeof note!=='string'||!note.trim()||note.length>400)return false;
    for(const action of actions){
      if(action==='care'){
        if(!care(garden,plant,'char',result.task,day,at))return false;
      }else if(action==='seed'){
        if(dream.gift||!ids.includes(result.seed)||seeds(dream).includes(result.seed)||dream.seedDay===day)return false;
        dream.gift=result.seed;
        dream.seedDay=day;
      }else if(action==='invite'){
        if(dream.invite||dream.inviteDay===day)return false;
        dream.invite={at,...note&&{note}};
        dream.inviteDay=day;
      }else if(action==='touch')dream.touchedAt=at;
      else if(action!=='note')return false;
    }
    const entry={at,note,actions,task:result.task,seed:result.seed};
    dream.lastVisit=id;
    if(!note)return true;
    dream.recent=[entry,...(dream.recent||[])].slice(0,12);
    if(plant)plant.notes=[...(plant.notes||[]),entry].slice(-12);
    return true;
  }
  return {flowers,ids,goal,tools,paired,today,seeds,shards,act,visit,care};
}
