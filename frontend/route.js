function createRoute({state}){
let page='home', roleId='demo', back='contacts', appName='', editing=false, dragged=null;
const historyStack=[];
const role=()=>state.roles.find(r=>r.id===roleId);
const memoryHistory={
  push(memoryScreen){historyStack.push({page,roleId,back,appName,editing,memoryScreen});},
  parent(){return historyStack.at(-1)?.memoryScreen;},
  invalidate(){for(const entry of historyStack)delete entry.memoryScreen;}
};

  return {historyStack,role,memoryHistory,get page(){return page;},set page(value){page=value;},
    get roleId(){return roleId;},set roleId(value){roleId=value;},get back(){return back;},
    set back(value){back=value;},get appName(){return appName;},
    set appName(value){appName=value;},get editing(){return editing;},
    set editing(value){editing=value;},get dragged(){return dragged;},
    set dragged(value){dragged=value;}};
}
