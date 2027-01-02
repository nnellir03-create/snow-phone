export const signalNames=['schedule','memory','interaction','activity','mood'] as const;
export const eventNames=['calendar','sense','reminder'] as const;
export type Signal=typeof signalNames[number];
export type External=typeof eventNames[number];
export type WakeInput={
  active:boolean;since:number;signals:Partial<Record<Signal,number>>;
  allowedAt?:(at:number)=>boolean;combine?:boolean;deferRun?:boolean;preciseOnly?:boolean;
  events:{id:string;at:number;kind:External;origin?:'calendar'}[];random?:()=>number;
};
