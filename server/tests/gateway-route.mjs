// Playwright 1.58 can remove the interceptor when the first of several
// pending responses finishes during unrouteAll. Drain them while it is installed.
export async function routeGateway(context,handle){
  const pending=new Set();
  await context.route('**/*',async route=>{
    const response=handle(route);
    pending.add(response);
    try{await response}finally{pending.delete(response)}
  });
  return async()=>{
    while(pending.size)await Promise.all(pending);
    await context.unrouteAll({behavior:'wait'});
  };
}
