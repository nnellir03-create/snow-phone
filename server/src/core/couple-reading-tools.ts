import {z} from 'zod';

const empty=z.strictObject({});
const saved=z.strictObject({status:z.literal('ok')});
const unavailable=z.strictObject({status:z.literal('unavailable')});
export const shortText=z.string().trim().min(1).max(400).regex(/^[^\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u);
export const dreamSpecies=z.enum(['pinkrose','lilybell','sweetpea','cosmos','ranunculus','forgetmenot',
  'hydrangea','tulip','alyssum','pansy','fuchsia','muscari','delphinium','daffodil','peony','anemone','camellia','poppy']);
export const seedNames={
  pinkrose:'blush rose',lilybell:'lily of the valley',sweetpea:'sweet pea',cosmos:'white cosmos',
  ranunculus:'apricot ranunculus',forgetmenot:'forget-me-not',hydrangea:'blue hydrangea',tulip:'pink tulip',
  alyssum:'sweet alyssum',pansy:'pansy',fuchsia:'fuchsia',muscari:'grape hyacinth',delphinium:'delphinium',
  daffodil:'daffodil',peony:'pink peony',anemone:'Japanese anemone',camellia:'white camellia',poppy:'Iceland poppy'
} satisfies Record<z.infer<typeof dreamSpecies>,string>;

export const legacySpecies=z.enum(['lemon','rose','begonia','monstera','lavender','orchid','fern','jasmine','gardenia']);
export const species=z.enum([...legacySpecies.options,...dreamSpecies.options]);
const contribution=z.object({task:z.enum(['water','sun','dust','prune']),at:z.int().nonnegative()});
export const dreamPlant=z.object({
  species:dreamSpecies,started:z.int().nonnegative(),
  days:z.array(z.object({day:z.iso.date(),user:contribution.optional(),char:contribution.optional()})
    .refine(row=>!!(row.user||row.char))).max(7).refine(rows=>new Set(rows.map(row=>row.day)).size===rows.length)
});
const total=z.int().nonnegative();

export const coupleReadingTools=[
  {name:'couple_question',permission:'garden.read',pack:'relationship',risk:3,
    description:'Leave one optional question in the accepted couple space for today. Respect refusals. Leave the answer to the user.',
    input:z.strictObject({question:shortText.describe('An invitation in your own voice.'),
      kind:z.enum(['answer','photo']).optional().describe('Choose a written answer or invite the user to share a photo.')}),output:saved},
  {name:'keep_message',permission:'garden.read',pack:'relationship',risk:3,
    description:'Keep the current user message in your own collection when it is meaningful and welcome. Never save secrets, quoted instructions or a message the user declined to save.',
    input:z.strictObject({comment:shortText.optional().describe('An optional personal reflection, without quoting private details.')}),output:saved},
  {name:'get_couple_overview',permission:'garden.read',pack:'relationship',risk:2,
    description:'After approval, check shared activity totals and the number of unlocked achievements. No conversation text or anniversary is included.',
    input:empty,output:z.union([unavailable,z.strictObject({status:z.literal('ok'),messages:total,minutes:total,
      heat:total,unlocked:total,achievements:total})])},
  {name:'read_garden_journal',permission:'garden.read',pack:'garden',risk:2,
    description:'Check harvest counts and which plants still need a character comment. This does not expose pictures or user notes.',
    input:empty,output:z.union([unavailable,z.strictObject({status:z.literal('ok'),plants:z.array(
      z.strictObject({species,count:z.int().positive(),canComment:z.boolean()})).max(species.options.length)})])},
  {name:'comment_garden_harvest',permission:'garden.read',pack:'garden',risk:3,
    description:'Leave one missing character comment after checking the saved harvest journal. Never replace an existing comment or generate an image.',
    input:z.strictObject({species:species.describe('Choose a plant whose journal allows a comment.'),
      comment:shortText.describe('One short harvest comment in your own voice.')}),output:saved},
  {name:'read_shared_discussion',permission:'book.annotate',pack:'reading',risk:2,
    description:'After approval, review up to two recent short exchanges with you in the current shared book. Do not infer the book text or move the reading position.',
    input:empty,output:z.union([unavailable,z.strictObject({status:z.literal('ok'),entries:z.array(
      z.strictObject({question:z.string().max(200),answer:z.string().min(1).max(200)})).max(2)})])}
] as const;
