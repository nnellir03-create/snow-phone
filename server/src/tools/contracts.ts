import {z} from 'zod';

export type WireTool={name:string;description:string;inputSchema:Record<string,unknown>};
export type Tool=WireTool & {validateArguments:(value:unknown)=>boolean};
export type Execute=(calls:readonly ToolCall[],signal:AbortSignal)=>Promise<readonly ToolResult[]>;

export const toolObject = z.record(z.string(), z.unknown());
export const callShape = z.object({
  id: z.string().min(1).max(256).optional(),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/),
  arguments: toolObject
});
export type ToolCall = z.infer<typeof callShape> & {callId: string};
export type ToolResult = {callId: string; value: z.infer<typeof toolObject>};
