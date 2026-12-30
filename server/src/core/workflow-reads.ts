import type {ToolCall} from '../b1/tool-turns.ts';

export type Read=Pick<ToolCall,'name'|'arguments'>;
export type ReadResult=Read&{value:Record<string,unknown>;complete:boolean};

// A name is not a grant. The caller checks the live tool, projected schema,
// current user, source and role before either consulting or populating the cache.
export const pagedReads=new Set(['browse_shopping','browse_takeout','read_shopping_orders','read_takeout_orders','search_signed_notes']);
export const memoryLookups=new Set(['get_memory_by_title','query_memory_links','recall_character_memory']);
const reads=new Set([
  ...pagedReads,'get_calendar_events','get_upcoming_events','get_character_schedule',
  'read_daily_checkins','read_relationship_date','read_character_diary','read_visible_moments',
  'read_notes','get_couple_overview','get_garden_status','get_garden_tasks','read_garden_journal',
  'read_shared_reading_position','read_shared_discussion','inspect_phone_app',
  ...memoryLookups,
  'get_user_status','get_local_time'
]);

const standaloneReads=new Set(['read_character_letters','breathe_character_memory','explore_memory_network']);
export const isWorkflowRead=(name:string,account=false)=>reads.has(name)||!account&&standaloneReads.has(name);

// Only these fixed projections of mixed local tools can be prepared before the decision.
// External search, plugins, writes, invitations and page interactions never qualify.
export const canPrepare=({name,arguments:args}:Read,account=false)=>isWorkflowRead(name,account)||
  name==='manage_shared_music'&&args.action==='list'||
  name==='use_x_forum'&&(args.action==='browse'||args.action==='inbox');

export function readKey({name,arguments:args}:Read){
  // The authorized read schemas have flat arguments. Page zero is also the default.
  const keys=Object.keys(args).filter(k=>!(pagedReads.has(name)&&k==='offset'&&args.offset===0)).sort();
  return JSON.stringify([name,keys.map(k=>[k,args[k]])]);
}

function complete(value:Record<string,unknown>,read:Read){
  if(value.truncated||value.hasMore||value.nextOffset!==undefined||value.nextCursor!==undefined)return false;
  if(typeof value.status==='string'&&!['ok','empty','found','recorded','live'].includes(value.status))return false;
  if(read.name==='get_user_status'){
    if(read.arguments.mode==='live'&&value.status!=='live')return false;
    if(read.arguments.mode==='history'&&Array.isArray(value.records)&&value.records.length>=12)return false;
  }
  if(Array.isArray(value.notes)&&value.notes.some(item=>item.nextOffset!==undefined))return false;
  return true;
}

// Never share results between attempts or roles. Preserve a page's exact receipt,
// including its cursor. Coverage means that the cached pages cover the query.
export class TurnReads{
  constructor(readonly account=false){}
  private readonly results=new Map<string,ReadResult>();
  private readonly pending=new Map<string,Read>();
  clear(){this.results.clear();this.pending.clear()}
  get(read:Read){
    const row=this.results.get(readKey(read));
    return row&&structuredClone(row);
  }
  get size(){return this.results.size}
  rows(){return structuredClone([...this.results.values()])}
  deferred(){return structuredClone([...this.pending.values()])}
  defer({name,arguments:args}:Read){
    const read={name,arguments:args};
    if(!canPrepare(read,this.account))return;
    const key=readKey(read);
    if(!this.results.has(key))this.pending.set(key,structuredClone(read));
  }
  remember({name,arguments:args}:Read,value:Record<string,unknown>){
    const read={name,arguments:args};
    if(!canPrepare(read,this.account))return;
    const key=readKey(read);
    this.pending.delete(key);
    const paged=pagedReads.has(name);
    const stored=structuredClone({...read,value,complete:!paged&&complete(value,read)});
    this.results.set(key,stored);
    if(!paged)return;
    const {pages,covered}=this.coverage(read);
    for(const row of pages)row.complete=covered;
  }
  // Workflow selection sees a joined catalog only after every page is verified.
  // The original receipts and cursors remain available through get().
  lookup(read:Read){
    const first=this.results.get(readKey(read));
    if(!first)return;
    if(!first.complete||!pagedReads.has(read.name)||read.arguments.offset)return structuredClone(first.value);
    const {pages,covered}=this.coverage(read,first);
    if(!covered)return structuredClone(first.value);
    const rows=pages.flatMap(page=>page.value.rows as unknown[]);
    return structuredClone({...first.value,rows,nextOffset:undefined});
  }
  private coverage({name,arguments:args}:Read,first?:ReadResult){
    const pages:ReadResult[]=[];
    let offset=0;
    let covered=false;
    const page=(offset:number)=>this.results.get(readKey({name,arguments:{...args,offset}}));
    let row=first??page(0);
    const total=row?.value.total;
    while(row){
      if(row.value.total!==total||!Array.isArray(row.value.rows)||row.value.status!=='ok')break;
      pages.push(row);
      const end=offset+row.value.rows.length;
      if(end===total&&complete(row.value,row)){covered=true;break}
      if(end===offset||row.value.nextOffset!==end)break;
      offset=end;
      row=page(offset);
    }
    return {pages,covered};
  }
}
