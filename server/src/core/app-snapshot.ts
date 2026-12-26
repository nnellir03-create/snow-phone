import type {BrowserToolBridge} from './browser-tool-bridge.ts';
import type {AgentBudget} from './agent-resources.ts';
import type {contextTools} from './sense-tool.ts';
import {classify} from './app-tool-policy.ts';
import {canReadAppSnapshot,directAppPackages,domain,priorLookup} from './tool-selection.ts';
import {packageTool} from './account-package-tools.ts';
import {canPrepare,pagedReads,readKey,TurnReads,type Read,type ReadResult} from './workflow-reads.ts';
export {TurnReads,isWorkflowRead} from './workflow-reads.ts';

type Tool={name:string;validateArguments:(args:unknown)=>boolean};
type Input={current:{text:string};history:readonly {role:string;text:string}[]};
type Options={
  input:Input;
  routes:readonly string[];
  date?:string;
};

// Only request data with a known, read-only operation. Never pre-execute a
// proposal, a plugin, an external search or a generated action. A live sensor
// request requires an explicit foreground request and a valid device grant.
export function appReads({input,routes,date}:Options):Read[]{
  if(!canReadAppSnapshot(input,routes))return [];
  const prior=priorLookup(input);
  const text=prior??input.current.text.trim();
  const reads:Read[]=[];
  const add=(name:string,args:Record<string,unknown>={})=>reads.push({name,arguments:args});
  const wants=(key:string)=>routes.includes(key);
  const inquiry=/查|看|读|找|多少|吗|呢|有哪些|什么|怎样|如何|进度|状态|记录|[?？]|\b(?:where|when|what|how|check|read|show|list|find|status)\b/iu.test(text);
  const orders=/订单|訂單|到哪|配送|包裹|快递|代付|加急|催单|送到了|物流|\b(?:orders?|tracking|shipment|delivery status|expedite)\b/iu.test(text);
  const existing=/(?:刚才|之前|已经|上次|那[份件个]|之前的|existing|previous|that).{0,12}(?:送达|礼物|deliver|gift)/iu.test(text)&&
    !/买|下单|购买|\bbuy\b/iu.test(text);
  const compare=/商品|菜单|餐品|比[一比价较]|选择|推荐|挑|选|便宜|最贵|买点|逛|哪款|\b(?:choose|compare|pick|recommend|cheapest|menu|products?)\b/iu.test(text);
  for(const [key,app] of [['presents','shopping'],['meals','takeout']] as const){
    if(!wants(key))continue;
    if(orders||existing)add('read_'+app+'_orders');
    if(!orders&&!existing||compare)add('browse_'+app);
  }
  const daysFor=(key:string)=>{
    const source=wants('calendar')&&wants('diary')?
      text.split(/[，。！？,!?；;\n]/u).filter(part=>directAppPackages({current:{text:part},history:[]}).includes(key)).join(' '):text;
    return new Set(source.match(/\b\d{4}-\d{2}-\d{2}\b/gu)??[]);
  };
  if(wants('calendar')&&!/新建|添加|创建|写入|写到|记到|设个|约个|create|save|add/iu.test(text)){
    const days=daysFor('calendar');
    if(!days.size&&date&&/今天|今日|明天|昨天|\b(?:today|tomorrow|yesterday)\b/iu.test(text))
      days.add(relativeDay(text,date));
    for(const day of days)add('get_calendar_events',{startDate:day,endDate:day});
    if(!days.size)add('get_upcoming_events');
  }
  if(wants('activity')&&(!wants('calendar')||/在做|在干|在忙|你的日程|your schedule/iu.test(text)))add('get_character_schedule');
  if(wants('habits')&&(inquiry||/打卡|步数|饮水量|喝了几|吃了几|\b(?:steps|water intake)\b/iu.test(text)))add('read_daily_checkins');
  if(wants('garden')){
    const journal=/日志|收获记录|journal/iu.test(text);
    const tasks=/任务|进度|tasks?|progress/iu.test(text);
    if(journal)add('read_garden_journal');
    if(tasks)add('get_garden_tasks');
    if(journal||tasks?/状态|status|health/iu.test(text):
      inquiry||!/浇水|修剪|播种|除尘|晒太阳|收获|water|prune/iu.test(text))add('get_garden_status');
  }
  if(wants('music')&&/歌单|播放列表|在听|正在播放|queue|playlist|now playing/iu.test(text))add('manage_shared_music',{action:'list'});
  if(wants('forum')&&inquiry&&!/刷新|refresh/iu.test(text))add('use_x_forum',{action:/收件箱|inbox/iu.test(text)?'inbox':'browse'});
  if(wants('phone')&&inquiry){
    const app=[['worldbook',/世界书|worldbook/iu],['toys',/玩具|toys/iu],['games',/游戏|games/iu],['peek',/快照|snapshot/iu]] as const;
    for(const [name,topic] of app)if(topic.test(text))add('inspect_phone_app',{app:name});
  }
  // The phone retains its per-read consent dialog for these requests.
  if(!prior&&wants('notes')&&!/新建|写下|记下|添加|追加|续写|create|write|append/iu.test(text)){
    const edit=/收藏|星标|编辑|修改|改成|改为|\b(?:star|edit|revise)\b/iu.test(text);
    if(edit||inquiry&&/署名|signed|starred/iu.test(text))add('search_signed_notes');
    else if(inquiry)add('read_notes');
  }
  if(inquiry){
    if(wants('moments')&&/朋友圈|moments/iu.test(text))add('read_visible_moments');
    if(wants('relationship')&&/纪念日|anniversary/iu.test(text))add('read_relationship_date');
    if(wants('relationship')&&/概览|成就|互动统计|overview|achievements/iu.test(text))add('get_couple_overview');
    if(wants('reading')){
      if(/讨论|discussion/iu.test(text))add('read_shared_discussion');
      if(/位置|进度|读到|书签|章节|chapter|position|bookmark/iu.test(text))add('read_shared_reading_position');
    }
    if(wants('diary')&&!/写.{0,3}日记|generate|create/iu.test(text)){
      const days=daysFor('diary');
      if(!days.size&&date)days.add(relativeDay(text,date));
      for(const day of days)add('read_character_diary',{day});
    }
    const category=[['weather',/天气|气温|weather/iu],['sleep',/睡眠|睡了多久|sleep/iu],
      ['body',/心率|心跳|heart rate/iu],['activity',/运动记录|走了多少步|走了几步|步数|exercise|steps/iu],['location',/我的位置|我在哪|my location/iu]] as const;
    // A request to refresh a single category does not authorize refreshing
    // other readings mentioned in the same message.
    const clauses=text.split(/[，。！？,.!?；;、\n]|以及|还有|和|\band\b/iu);
    if(!prior)for(const [name,pattern] of category){
      const modes=new Set<string>();
      for(const clause of clauses){
        if(!pattern.test(clause))continue;
        const live=/实时|重新测|live reading/iu.test(clause)&&['body','location'].includes(name);
        const history=/过去|记录|最近.{0,6}小时|history|past .{0,6}hours/iu.test(clause);
        modes.add(live?'live':history?'history':'latest');
      }
      for(const mode of modes)add('get_user_status',{category:name,mode});
    }
  }
  // Give each requested area a chance before a second lookup in any area.
  const groups=new Map<string,Read[]>();
  for(const read of reads){
    const group=packageTool(read.name)?.pack??domain(read.name)??read.name;
    const entries=groups.get(group)??[];
    entries.push(read);
    groups.set(group,entries);
  }
  const ordered:Read[]=[];
  for(let i=0;ordered.length<reads.length;i++)
    for(const entries of groups.values())if(entries[i])ordered.push(entries[i]);
  return ordered;
}

function relativeDay(text:string,today:string){
  const offset=/明天|tomorrow/iu.test(text)?1:/昨天|yesterday/iu.test(text)?-1:0;
  return new Date(Date.parse(today)+offset*86400000).toISOString().slice(0,10);
}

// A different date, another page, a search inside notes or a different action
// on a mixed tool can still be useful. Suppress only fully answered reads.
const completeReads=new Set(['read_daily_checkins','get_character_schedule','read_relationship_date',
  'get_couple_overview','get_garden_status','get_garden_tasks','read_garden_journal',
  'read_visible_moments','read_shared_reading_position','read_shared_discussion']);
export function fullyAnswered({name,value,complete}:{name:string;value:unknown;complete?:boolean}){
  if(complete===false)return false;
  if(completeReads.has(name))return true;
  if(!pagedReads.has(name)||!value||typeof value!=='object')return false;
  if(complete)return true;
  const result=value as {rows?:unknown[];total?:number;nextOffset?:number};
  return !result.nextOffset&&Array.isArray(result.rows)&&result.rows.length===result.total;
}

type Turn=ReturnType<BrowserToolBridge['begin']>;
export async function readAppSnapshot(reads:Read[],tools:readonly Tool[],turn:Turn|undefined,
  context:ReturnType<typeof contextTools>,budget:AgentBudget,signal:AbortSignal,foreground=false,cache=new TurnReads()){
  const loaded:Read[]=[];
  const seen=new Set<string>();
  const queue=[...reads];
  for(const read of queue){
    signal.throwIfAborted();
    if(!canPrepare(read)||seen.has(readKey(read)))continue;
    seen.add(readKey(read));
    const internal=context.names.includes(read.name);
    if(internal){
      if(read.name!=='get_user_status'||!foreground&&read.arguments.mode!=='latest')continue;
      context.verify();
    }else if(!turn?.beforeRound().includes(read.name)||classify(read.name,read.arguments).risk>2)continue;
    const tool=tools.find(t=>t.name===read.name);
    if(!tool?.validateArguments(read.arguments))continue;
    let value=cache.get(read)?.value;
    if(!value){
      // The single decision may need one more authorized lookup followed by
      // a write. Respect small custom limits and the existing receipt ceiling.
      const usage=budget.diagnostics();
      const reserve=foreground&&usage.toolLimit>=3?2:1;
      if(!budget.canReadAhead()||usage.toolCalls+reserve>=usage.toolLimit){
        cache.defer(read);
        continue;
      }
      const call={...read,callId:'snapshot:'+usage.toolCalls};
      budget.batch([call]);
      if(internal){
        value=await context.read(call,signal);
        budget.result(value);
      }else{
        // One call at a time prevents overlapping consent dialogs. The
        // bridge validates the live grant, receipt and result byte budget.
        const [result]=await turn!.resolve([call]);
        value=result.value;
      }
      signal.throwIfAborted();
      cache.remember(read,value);
    }
    loaded.push(read);
    // Finish other requested lookups before paging. Follow only the validated
    // cursor from this role's own catalog. Never repeat a consent prompt for notes.
    if(foreground&&pagedReads.has(read.name)&&read.name!=='search_signed_notes'){
      const {nextOffset,total}=value as {nextOffset?:number;total:number};
      if(nextOffset&&nextOffset>Number(read.arguments.offset??0)&&nextOffset<total)
        queue.push({...read,arguments:{...read.arguments,offset:nextOffset}});
    }
  }
  return loaded.map((read):ReadResult=>cache.get(read)!);
}
