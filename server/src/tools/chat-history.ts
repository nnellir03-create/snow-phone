import {z} from 'zod';
import {chatHistoryV1} from '../prompts.ts';

const instant=z.iso.datetime({offset:true});
const query=z.strictObject({
  keyword:z.string().trim().min(1).max(100),
  sender:z.enum(['user','character']).optional(),
  from:instant.optional(),until:instant.optional()
}).refine(q=>!q.from||!q.until||Date.parse(q.from)<Date.parse(q.until));
const {$schema,...inputSchema}=z.toJSONSchema(query,{io:'input'});
export const historySearch={
  name:'search_chat_history',description:chatHistoryV1.search,inputSchema,
  validateArguments:(value:unknown)=>query.safeParse(value).success
};
export function historyQuery(value:unknown){
  const {keyword,sender,from,until}=query.parse(value);
  return {keyword,sender,from:from?Date.parse(from):undefined,until:until?Date.parse(until):undefined};
}
