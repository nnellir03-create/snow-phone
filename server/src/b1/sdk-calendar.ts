import {DirectFailure} from './client.ts';
import {runSingleTool} from './sdk-single-tool.ts';
import type {runToolTurns} from './tool-turns.ts';

// Only the isolated host selects a calendar operation. Never use model or request input.
export function calendarRunner(mode:true|'get_upcoming_events'):typeof runToolTurns {
  const name=mode==='get_upcoming_events'?mode:'get_calendar_events';
  return async(request,definitions,resolve,report,features,beforeRound)=>{
    const calendar=definitions.find(item=>item.name===name);
    if(!calendar)throw new DirectFailure('tool_not_registered');
    return runSingleTool(request,[calendar],resolve,report,features,beforeRound);
  };
}

export const runCalendar=calendarRunner(true);
