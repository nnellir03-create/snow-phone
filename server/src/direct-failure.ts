export class DirectFailure extends Error {
  constructor(readonly code: string, readonly status = 502, readonly upstreamMessage?: string,
    readonly upstream?: {upstreamStatus:number;upstreamCode?:string;upstreamParam?:string}) { super(code); }
}
