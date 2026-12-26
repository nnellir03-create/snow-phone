import {isDeepStrictEqual} from 'node:util';

// Synthetic bridge fixtures have no SQLite profile. Keep their saved copy
// independent of the result sent through the real validation pipeline.
export function phoneReceipts(roleRef){
  const rows=new Map();
  return {
    record({operationId,turnId,toolName},value){
      rows.set(operationId,{turnId,toolName,value:structuredClone(value)});
    },
    receipt:(role,turn,name,_args,_selection,operationId)=>value=>{
      const row=rows.get(operationId);
      return role===roleRef&&row?.turnId===turn&&row.toolName===name&&isDeepStrictEqual(row.value,value);
    }
  };
}
