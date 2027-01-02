import {z} from 'zod';

// Shared validation only. Permissions and saved state are checked by the caller.
export const shortText=z.string().trim().min(1).max(400).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u);

export const dreamSpecies=z.enum(['pinkrose','lilybell','sweetpea','cosmos','ranunculus','forgetmenot',
  'hydrangea','tulip','alyssum','pansy','fuchsia','muscari','delphinium','daffodil','peony','anemone','camellia','poppy']);
export const tasks=['water','sun','dust','prune'] as const;
const contribution=z.object({task:z.enum(tasks),at:z.int().nonnegative()});
export const dreamPlant=z.object({
  species:dreamSpecies,started:z.int().nonnegative(),
  days:z.array(z.object({day:z.iso.date(),user:contribution.optional(),char:contribution.optional()})
    .refine(row=>!!(row.user||row.char))).max(7).refine(rows=>new Set(rows.map(row=>row.day)).size===rows.length)
});

export type DailyKind='schedule'|'diary';
export const scheduleHours=['00','05','08','11','14','17','20','23'] as const;
export function validSchedule(text:string){
  const lines=text.trim().split(/\r?\n/);
  return lines.length===scheduleHours.length&&scheduleHours.every((h,i)=>
    lines[i]!.startsWith(h+':00 ')&&Boolean(lines[i]!.slice(6).trim()));
}
