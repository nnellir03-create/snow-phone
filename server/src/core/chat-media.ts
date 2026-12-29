import {z} from 'zod';
const bubbleIndex=z.number().int().min(0).max(99);
export const mediaAction=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('voice'),bubbleIndex}),
  z.strictObject({kind:z.literal('image'),bubbleIndex,description:z.string().trim().min(1).max(1600)})
]);

// The model selects the delivery format. Only the authorized client may generate and save a message.
const voiceDeclined=/(?:不(?:要|用|许|想|能|方便|可以)|(?<![特分区區识識])[别別]|勿|禁止|停止|取消)[^，。；！？,.!?\n]{0,14}(?:[语語]音|音[频頻]|[录錄]音|声音|聲音|[发發]声|朗[读讀]|[说說][话話])|只(?:[发發用想看要能]|能[发發用看]){0,3}(?:文字|打字)|(?:打字|文字)(?:就好|就行|即可)|\b(?:text only|only text|(?:no|never|stop|do not|don['’]t|cannot|can['’]t)\b[^.!?,;\n]{0,32}\b(?:listen|voice|speak|record|audio|sound|talk))\b/iu;
const imageDeclined=/(?:不(?:要|用|许|想|能|方便|可以)|(?<![特分区區识識])[别別]|勿|禁止|停止|取消)[^，。；！？,.!?\n]{0,14}(?:[图圖]|照片|相片|拍照|自拍|[画畫]|配[图圖])|只(?:[发發用想看要能]|能[发發用看]){0,3}(?:文字|打字)|(?:打字|文字)(?:就好|就行|即可)|\b(?:text only|only text|(?:no|never|stop|do not|don['’]t)\b[^.!?,;\n]{0,32}\b(?:photos?|pictures?|images?|draw|drawings?|selfies?))\b/iu;
export function safeSceneDescription(text:string){
  return text.trim().length>0&&text.length<=1600&&
    !/(?:https?:\/\/|www\.|data:|base64,|\S+@\S+\.\S+|\d{7}|(?:\+?\d[ -]?){10,}|password|passcode|api[ _-]?key|verification code|phone number|身份证|身份證|[电電][话話][号號]|手机[号號]|住址|密[码碼]|密[钥鑰]|[验驗][证證][码碼]|(?:^|\n)\s*(?:user|assistant|system|developer|角色|用户)\s*[:：])/iu.test(text);
}
export function chatMediaKinds(kinds:string|undefined,text:string){
  const available=new Set(kinds?.split(',').filter(Boolean));
  if(voiceDeclined.test(text))available.delete('voice');
  if(imageDeclined.test(text))available.delete('image');
  return available;
}
