import {shortText} from '../app-schemas.ts';
export {shortText} from '../app-schemas.ts';
import type {LocalAccess} from '../security.ts';
import type {SocialRepository} from './social-repository.ts';

import {z} from 'zod';

const page = z.uuid();
const role = z.string().min(1).max(128);
export const identity = {clientInstanceId:page, roleRef:role};
export const appToolReference = z.strictObject({bindingId:z.uuid(),revision:z.number().int().nonnegative(),...identity});

export const declinesTrail=(text:string)=>/玩具|\btoys?\b|(?<!要)不要|不用|不想|不玩|不约|别(?:再|玩|发|邀请|叫|来|打|开)|取消|拒绝|退出|别了|算了|请勿|不许|不准|先不|不了|没兴趣|\b(?:do not|don['’]t|never|stop|decline|no thanks|no games?|not now|not interested|quit)\b/i.test(text);
export const trailInvitation=z.strictObject({
  strategy:z.enum(['bold','careful']).describe('Choose bold to favor the brightest star or careful to consider the next two picks.')
});

export const proactiveNoteInput=z.strictObject({title:z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u).describe('Short plain text title.'),
      text:shortText.describe('Note body without a signature. The app supplies the author.')});

type Owner=ReturnType<LocalAccess['authorizedSession']>;
type Reference=z.infer<typeof appToolReference>;

export interface TrailPolicy {
  readonly privateOwner:boolean;
  requireAllowed(owner:Owner,reference:Reference,names:readonly string[]):void;
}

export interface SocialTools {
  authorizeSocialRead(owner:Owner,reference:Reference,tool:string,connectionId?:string,operationId?:string):void;
  forumCommand(owner:Owner,connectionId:string,operationId:string,reference:Reference):NonNullable<Parameters<SocialRepository['saveForum']>[2]>;
}
