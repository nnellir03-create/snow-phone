import type {ToolCall} from '../b1/tool-turns.ts';
import type {BrowserToolBridge} from './browser-tool-bridge.ts';
import type {AgentBudget} from './agent-resources.ts';
import type {contextTools} from './sense-tool.ts';
import {classify} from './app-tool-policy.ts';

type Tool={name:string;validateArguments:(args:unknown)=>boolean};
type Read=Pick<ToolCall,'name'|'arguments'>;
type Input={current:{text:string};history:readonly {role:string;text:string}[]};
type Options={
  input:Input;
  routes:readonly string[];
  date?:string;
};

// Only request data with a known, read-only operation. Never pre-execute a
// proposal, a plugin, an external search, a sensor refresh or a generated action.
export function appReads({input,routes,date}:Options):Read[]{
  const text=input.current.text.trim();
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
  const explicitDay=text.match(/\b\d{4}-\d{2}-\d{2}\b/u)?.[0];
  if(wants('calendar')&&!/新建|添加|创建|写入|写到|记到|设个|约个|create|save|add/iu.test(text)){
    const day=explicitDay??(date&&/今天|今日|明天|昨天|\b(?:today|tomorrow|yesterday)\b/iu.test(text)?
      relativeDay(text,date):undefined);
    if(day)add('get_calendar_events',{startDate:day,endDate:day});
    else add('get_upcoming_events');
  }
  if(wants('activity')&&(!wants('calendar')||/在做|在干|在忙|你的日程|your schedule/iu.test(text)))add('get_character_schedule');
  if(wants('habits')&&(inquiry||/打卡|步数|饮水量|喝了几|吃了几|\b(?:steps|water intake)\b/iu.test(text)))add('read_daily_checkins');
  if(wants('garden')){
    if(/日志|收获记录|journal/iu.test(text))add('read_garden_journal');
    else if(/任务|进度|tasks?|progress/iu.test(text))add('get_garden_tasks');
    else if(inquiry||!/浇水|修剪|播种|除尘|晒太阳|收获|water|prune/iu.test(text))add('get_garden_status');
  }
  if(wants('music')&&/歌单|播放列表|在听|正在播放|queue|playlist|now playing/iu.test(text))add('manage_shared_music',{action:'list'});
  if(wants('forum')&&inquiry&&!/刷新|refresh/iu.test(text))add('use_x_forum',{action:/收件箱|inbox/iu.test(text)?'inbox':'browse'});
  if(wants('phone')&&inquiry){
    const app=[['worldbook',/世界书|worldbook/iu],['toys',/玩具|toys/iu],['games',/游戏|games/iu],['peek',/快照|snapshot/iu]] as const;
    const selected=app.find(([,topic])=>topic.test(text));
    if(selected)add('inspect_phone_app',{app:selected[0]});
  }
  // The phone retains its per-read consent dialog for these requests.
  if(wants('notes')&&!/新建|写下|记下|添加|追加|续写|create|write|append/iu.test(text)){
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
      else if(/位置|进度|读到|书签|章节|chapter|position|bookmark/iu.test(text))add('read_shared_reading_position');
    }
    if(wants('diary')&&(explicitDay||date)&&!/写.{0,3}日记|generate|create/iu.test(text))
      add('read_character_diary',{day:explicitDay??relativeDay(text,date!)});
    const category=[['weather',/天气|气温|weather/iu],['sleep',/睡眠|睡了多久|sleep/iu],
      ['body',/心率|心跳|heart rate/iu],['activity',/运动记录|exercise/iu],['location',/我的位置|我在哪|my location/iu]] as const;
    const match=category.find(([,pattern])=>pattern.test(text));
    if(match&&!/实时|重新测|live reading/iu.test(text))add('get_user_status',{category:match[0],mode:'latest'});
  }
  return reads;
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
const pagedReads=new Set(['browse_shopping','browse_takeout','read_shopping_orders','read_takeout_orders','search_signed_notes']);
export function fullyAnswered({name,value}:{name:string;value:unknown}){
  if(completeReads.has(name))return true;
  if(!pagedReads.has(name)||!value||typeof value!=='object')return false;
  const result=value as {rows?:unknown[];total?:number;nextOffset?:number};
  return !result.nextOffset&&Array.isArray(result.rows)&&result.rows.length===result.total;
}

type Turn=ReturnType<BrowserToolBridge['begin']>;
export async function readAppSnapshot(reads:Read[],tools:readonly Tool[],turn:Turn|undefined,
  context:ReturnType<typeof contextTools>,budget:AgentBudget,signal:AbortSignal){
  const rows:{name:string;arguments:Record<string,unknown>;value:unknown}[]=[];
  for(const read of reads){
    // Leave room for a decision and its receipt. One read at a time also
    // prevents overlapping prompts for personal information.
    if(!budget.canReadAhead())break;
    const internal=context.names.includes(read.name);
    if(internal){
      if(read.name!=='get_user_status'||read.arguments.mode!=='latest')continue;
    }else if(!turn?.beforeRound().includes(read.name)||read.name==='search_shared_music'||classify(read.name,read.arguments).risk>2)continue;
    const tool=tools.find(t=>t.name===read.name);
    if(!tool?.validateArguments(read.arguments))continue;
    const call={...read,callId:'snapshot:'+rows.length};
    budget.batch([call]);
    let value:unknown;
    if(internal){
      value=await context.read(call,signal);
      budget.result(value);
    }else{
      // The bridge verifies the live grant, receipt schema and byte budget.
      const [result]=await turn!.resolve([call]);
      value=result!.value;
    }
    rows.push({...read,value});
  }
  return rows;
}
