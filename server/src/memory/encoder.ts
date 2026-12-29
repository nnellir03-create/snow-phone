export type Encoder={version:string;dimensions:number;
  prime?:()=>void;
  encode:(inputs:string[],signal:AbortSignal,background?:boolean,beforeDispatch?:()=>void)=>Promise<Float32Array[]>};
