import type {Usage} from '../contracts.ts';

export type RequestMetrics = {tools?:string[];status?:number;durationMs:number; usage?:Usage; completed?:boolean};
export type ToolMetrics = {calls:number; durationMs:number; rounds:RequestMetrics[]; actualUsage?:Usage};
export function aggregate(rounds: RequestMetrics[]): Usage|undefined {
  const usage: Usage = {};
  for (const field of ['input','output','total'] as const) {
    const sum = rounds.reduce<number|undefined>((total, round) => {
      const value = round.usage?.[field];
      return total === undefined || value === undefined ? undefined : total + value;
    }, 0);
    if (sum !== undefined && Number.isSafeInteger(sum)) usage[field]=sum;
  }
  return rounds.length && Object.keys(usage).length ? usage : undefined;
}
