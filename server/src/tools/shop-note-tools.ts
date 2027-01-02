import {z} from 'zod';

const ref=z.uuid().describe('Use the reference returned by the matching search in this turn.');
const selection=z.strictObject({ref});
const search=z.strictObject({
  query:z.string().trim().max(80).optional().describe('Optional words to match in this application.'),
  offset:z.number().int().min(0).max(100000).optional().describe('Use the next offset from the preceding page to continue.')
});
const title=z.string().max(64);
const cents=z.number().int().positive();
const page=(row:z.ZodType)=>z.strictObject({status:z.literal('ok'),rows:z.array(row).max(3),
  total:z.number().int().nonnegative(),nextOffset:z.number().int().positive().optional()});
const product={ref,title,cents,category:z.string().max(28),description:z.string().max(85)};
const order={ref,title,cents,sent:z.boolean(),arrival:z.number().int().optional()};
const saved=z.strictObject({status:z.literal('ok')});
const sent=z.union([z.strictObject({status:z.literal('ok'),delivered:z.literal(true).optional(),title:z.string().max(80),orderId:z.string().max(150),cents}),
  z.strictObject({status:z.literal('unavailable')})]);
export const deliverNow=z.boolean().optional().describe('Set true to deliver this simulated gift immediately as part of this order. Respect any request not to expedite.');
const namedShopping=z.strictObject({
  deliverNow,
  ref:ref.optional(),
  productName:z.string().trim().min(1).max(64).describe('Exact saved product title. Use instead of ref if the user already named the product.').optional()
}).refine(v=>(v.ref!==undefined)!==(v.productName!==undefined));
const namedTakeout=z.strictObject({
  ref:ref.optional(),
  dishName:z.string().trim().min(1).max(64).describe('Exact menu item title. Use instead of ref if known.').optional(),
  shopName:z.string().trim().min(1).max(64).describe('Exact restaurant title to disambiguate an item.').optional()
}).refine(v=>(v.ref!==undefined)!==(v.dishName!==undefined)&&(!v.shopName||!!v.dishName));
const gift='Send one simulated gift to the user at the quoted price from your character funds. Respect refusals. Do not repeat orders or spend on a read-only request. Wait for a successful receipt.';
export const shopNoteTools=[
  {name:'browse_takeout',pack:'meals',permission:'takeout.order',risk:2,
    description:'Search all saved restaurants, categories and dishes. Each quote includes packing and delivery in cents.',
    input:search,output:page(z.strictObject({...product,shop:title,minutes:z.number().int().positive(),
      packingCents:z.number().int().nonnegative(),deliveryCents:z.number().int().nonnegative()}))},
  {name:'read_takeout_orders',pack:'meals',permission:'takeout.order',risk:2,
    description:'Find meals sent or received by this character, including pending payment requests, arrival and saved reviews.',
    input:search,output:page(z.strictObject({...order,shop:title,review:z.string().max(96).optional(),
      status:z.enum(['pending','declined','paid','delivering','completed'])}))},
  {name:'send_takeout_gift',pack:'meals',permission:'takeout.order',risk:3,
    description:'Choose a uniquely matching exact menu item by name, or use a reference returned by browse_takeout. If the name is missing or ambiguous, no order is placed. '+gift,input:namedTakeout,output:sent},
  {name:'respond_takeout_proxy',pack:'meals',permission:'takeout.order',risk:3,
    description:'Accept or decline a pending simulated payment request the user sent to this character. This updates the order status only.',
    input:selection.extend({decision:z.enum(['accept','decline']).describe('Decide whether to start delivery or decline the request.')}),output:saved},
  {name:'browse_shopping',pack:'presents',permission:'shopping.order',risk:2,
    description:'Search products and the current character’s saved recommendations by keyword or category. Prices are in cents.',
    input:search,output:page(z.strictObject({...product,recommended:z.boolean()}))},
  {name:'read_shopping_orders',pack:'presents',permission:'shopping.order',risk:2,
    description:'Find gifts sent or received by this character and their delivery status. Arrival times are in Unix milliseconds.',
    input:search,output:page(z.strictObject({...order,status:z.enum(['preparing','shipped','delivered'])}))},
  {name:'send_shopping_gift',pack:'presents',permission:'shopping.order',risk:3,
    description:'Choose a uniquely matching exact saved product by name, or use a reference returned by browse_shopping. If the name is missing or ambiguous, no order is placed. '+gift,input:namedShopping,output:sent},
  {name:'expedite_shopping_gift',pack:'presents',permission:'shopping.order',risk:3,
    description:'Deliver a pending simulated gift you sent. Use onlyPending for the sole outstanding gift, or a verified order reference when there are several.',
    input:z.strictObject({ref:ref.optional(),onlyPending:z.literal(true).optional()}).refine(v=>!!v.ref!==!!v.onlyPending),
    output:z.union([saved,z.strictObject({status:z.literal('unavailable')})])},
  {name:'search_signed_notes',pack:'notes',permission:'notes.read',risk:2,
    description:'Search notes signed by this character. The user approves sharing excerpts. Respect privacy and past refusals.',
    input:search,output:page(z.strictObject({ref,title,excerpt:z.string().max(96),editable:z.boolean()}))},
  {name:'edit_signed_note',pack:'notes',permission:'notes.read',risk:3,
    description:'Propose a revision to an editable note you signed, after search_signed_notes. The user reviews the exact change before saving.',
    input:selection.extend({title:z.string().trim().min(1).max(120).optional().describe('New note title. Omit to keep the original.'),
      text:z.string().trim().min(1).max(400).describe('Complete proposed note body in the appropriate reply language.')}),output:saved},
  {name:'set_signed_note_star',pack:'notes',permission:'notes.read',risk:3,
    description:'Propose marking or unmarking one note you signed after search_signed_notes. Only the user can confirm this change.',
    input:selection.extend({starred:z.boolean().describe('True to mark as a favorite, false to unmark.')}),output:saved}
] as const;
