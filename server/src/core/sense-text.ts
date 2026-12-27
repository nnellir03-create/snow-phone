// Keep raw coordinates and biometric readings out of durable model-generated
// notes, even when a provider ignores the prompt. Ordinary dates and counts are valid.
const coordinates=/[-+]?\d{1,3}\.\d+\s*[,; ]\s*[-+]?\d{1,3}\.\d+|(?:latitude|longitude|纬度|经度)\s*[:=]?\s*[-+]?\d/i;
const reading=/(?:heart\s*rate|pulse|spo2|hrv|blood oxygen|stress score|心率|心跳|脉搏|血氧|压力值)\D{0,12}\d|\d\s*(?:bpm\b|次\s*\/\s*分)/i;
export function safeSenseText(content:string){
  const normalized=content.normalize('NFKC');
  return !coordinates.test(normalized)&&!reading.test(normalized)&&!/[\u0000-\u001f\u007f]/u.test(content);
}
