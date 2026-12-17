import {DirectFailure} from './client.ts';
import {runSingleTool} from './sdk-single-tool.ts';
import type {runToolTurns} from './tool-turns.ts';

// The only route-facing SDK entry stays pinned to the original calendar pilot.
export const runCalendar:typeof runToolTurns=async(request,definitions,resolve,report,features,beforeRound)=>{
  const calendar=definitions.find(item=>item.name==='get_calendar_events');
  if(!calendar)throw new DirectFailure('tool_not_registered');
  return runSingleTool(request,[calendar],resolve,report,features,beforeRound);
};
