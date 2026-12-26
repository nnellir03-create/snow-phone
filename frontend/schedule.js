function createSchedule({localDay,voiceAddressText}){
const characterScheduleHours=[0,5,8,11,14,17,20,23];
function normalizeSchedule(text){
  const lines=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).join('\n');
  return parseCharacterSchedule(lines)?lines:null;
}
function parseCharacterSchedule(text){
  const lines=text.trim().split(/\r?\n/);
  if(lines.length!==characterScheduleHours.length)return;
  const activities=lines.map((line,index)=>{
    const start=String(characterScheduleHours[index]).padStart(2,'0')+':00';
    return line.startsWith(start+' ')?line.slice(start.length+1).trim():'';
  });
  if(activities.every(Boolean))return activities;
}
function readCharacterActivity(char,now){
  const schedule=char.chatDaily?.schedule;
  if(schedule?.day!==localDay(now)||typeof schedule.text!=='string')return;
  const activities=parseCharacterSchedule(schedule.text);
  const index=characterScheduleHours.findLastIndex(hour=>hour<=now.getHours());
  return activities?.[index];
}
function currentCharacterSchedule(char,now=new Date()){
  return readCharacterActivity(char,now)||(globalThis.SnowPhoneModelClient?.ownerBudget?voiceAddressText(char.permissions?.[11]?'今日尚未生成，请在后台权限核对任务状态。':'角色尚未开启后台生成日程。',char.permissions?.[11]?'No schedule yet. Check background permissions.':'Schedule generation is off.'):'暂无');
}

  return {normalizeSchedule,parseCharacterSchedule,readCharacterActivity,currentCharacterSchedule};
}
