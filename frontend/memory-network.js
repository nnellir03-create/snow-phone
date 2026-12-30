function createMemoryNetwork({view,session,esc,active,tr,btn,status,motionEnabled,relationNames}){
  // Lay out the visible nodes in a disk. Keep text upright as the map rotates.
  function layoutConcepts(points,links){
    points.forEach((a,i)=>{
      const angle=i*2.4,r=Math.sqrt(i/points.length);
      a.x=r*Math.cos(angle);a.y=r*Math.sin(angle);
    });
    function pull(a,b,force){
      const dx=(b.x-a.x)*force,dy=(b.y-a.y)*force;
      a.dx+=dx;a.dy+=dy;b.dx-=dx;b.dy-=dy;
    }
    for(const edge of links)edge.force=.06*Math.min(2,Math.sqrt(edge.weight));
    for(let step=0;step<110;step++){
      for(const a of points){a.dx=-a.x*.075;a.dy=-a.y*.075;}
      for(let i=0;i<points.length;i++){
        const a=points[i];
        for(let j=0;j<i;j++){
          const b=points[j],distance=(a.x-b.x)**2+(a.y-b.y)**2;
          pull(a,b,-.26/(points.length*(distance+.001)));
        }
      }
      for(const {a,b,force} of links)pull(a,b,force);
      for(const a of points){
        const scale=Math.min(1,(.12-step*.001)/(Math.hypot(a.dx,a.dy)||1));
        a.x+=a.dx*scale;a.y+=a.dy*scale;
      }
    }
    const extent=Math.max(.01,...points.map(a=>Math.hypot(a.x,a.y)));
    for(const a of points){a.x/=extent;a.y/=extent;}
  }
  let unmountNetwork;
  function mountNetwork(){
    unmountNetwork?.();unmountNetwork=null;
    const svg=view.querySelector('svg.mem-graph');
    if(!svg)return;
    const s=session(),p=s.screen,{edges}=p.data,space=p.key==='spaceGraph';
    const nodes=space?p.data.nodes.map(n=>({...n,label:n.title})):p.data.nodes;
    const map=svg.parentElement,layer=svg.querySelector('[data-viewport]'),matches=map.querySelector('.mem-matches');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)');
    const camera=p.camera??={x:0,y:0,k:1};
    const picker=map.querySelector('.mem-locate select');
    if(picker)picker.onchange=()=>focusNode(picker.value===''?undefined:Number(picker.value));
    const pointers=new Map();
    let points,links,labelOrder,width,height,time=p.time||0,last=0,frame,dragged;
    // Keep the overview bounded. Bring selected neighbors into view on demand.
    const ranked=nodes.map((data,i)=>({data,i}))/* standalone */.sort((a,b)=>space?0:b.data.freq-a.data.freq)/* end standalone */;
    const overview=ranked.slice(0,30);
    const neighbors=new Map();
    let overviewLayout;
    function build(){
      const focus=nodes[p.focus];
      if(focus&&picker&&!neighbors.size){
        for(const n of nodes)neighbors.set(n.id,new Set());
        for(const edge of edges){
          neighbors.get(edge.source)?.add(edge.target);
          neighbors.get(edge.target)?.add(edge.source);
        }
      }
      const near=neighbors.get(focus?.id);
      const visible=new Set();
      if(near){
        visible.add(p.focus);
        for(const {data,i} of ranked){
          if(visible.size===30)break;
          if(near.has(data.id))visible.add(i);
        }
      }
      for(const {i} of overview)if(visible.size<30)visible.add(i);
      // A change of selection within this layout must not move nodes or discard keyboard focus.
      if(points&&points.every(a=>visible.has(a.i)))return;
      if(!focus&&overviewLayout){
        ({points,links}=overviewLayout);
        for(const a of points){a.x=a.startX;a.y=a.startY;}
        layer.replaceChildren(...overviewLayout.children);
        return;
      }
      points=Array.from(visible,i=>({data:nodes[i],i,r:/* standalone */space?/* end standalone */5/* standalone */:Math.min(9,2.4+1.8*Math.sqrt(Math.max(1,nodes[i].freq)))/* end standalone */}));
      const byId=new Map(points.map(a=>[a.data.id,a]));
      links=[];
      for(const e of edges){
        const a=byId.get(e.source),b=byId.get(e.target);
        if(a&&b&&a!==b)links.push({a,b,weight:Math.max(1,e.weight)});
      }
      layoutConcepts(points,links);
      layer.innerHTML=links.map(e=>'<line data-edge x2="1" stroke-width="'+Math.min(2,.68+.28*e.weight)+'" opacity="'+Math.min(.64,.4+.06*e.weight)+'"/>').join('')+
        points.map(({i,r,data})=>{
          const label=Array.from(data.label);
          return '<g data-node="'+i+'" role="button" tabindex="0" class="'+(/* standalone */data.anchor?'anchor':/* end standalone */'')+'" aria-label="'+esc(data.label)+'">'+
            '<circle r="'+r+'"/><circle class="halo" r="'+(r+15)+'"/><circle class="orbit" r="'+(r+5)+'"/>'+
            '<circle fill="transparent" r="18"/><text>'+esc(label.length>7?label.slice(0,6).join('')+'…':data.label)+'</text></g>';
        }).join('');
      layer.querySelectorAll('[data-edge]').forEach((el,i)=>links[i].el=el);
      if(space&&map.closest('#snow-space'))for(const e of links){
        const arrow=document.createElementNS('http://www.w3.org/2000/svg','path');
        arrow.setAttribute('d','M-6 -3L0 0L-6 3');
        arrow.setAttribute('fill','none');
        arrow.setAttribute('stroke','currentColor');
        arrow.setAttribute('pointer-events','none');
        e.arrow=layer.insertBefore(arrow,layer.querySelector('[data-node]'));
      }
      layer.querySelectorAll('[data-node]').forEach((el,i)=>{
        const a=points[i];
        a.el=el;a.orbit=el.querySelector('.orbit');
        a.text=el.querySelector('text');a.half=a.text.getComputedTextLength()/2;
      });
      if(!focus){
        for(const a of points){a.startX=a.x;a.startY=a.y;}
        overviewLayout={points,links,children:Array.from(layer.children)};
      }
    }
    function focusNode(i){
      p.focus=i;
      if(picker)picker.value=i??'';
      const prior=points;
      if(!points||picker)build();
      const node=nodes[i],lit=new Set([i]);
      for(const {a,b,el} of links){
        const linked=a.i===i||b.i===i;
        if(linked){lit.add(a.i);lit.add(b.i);}
        el.classList.toggle('lit',linked);el.classList.toggle('dim',!!node&&!linked);
      }
      for(const a of points){
        a.el.setAttribute('aria-pressed',String(a.i===i));
        a.el.classList.toggle('dim',!!node&&!lit.has(a.i));
      }
      if(!node)matches.replaceChildren();
      else{
        const /* standalone */ids=new Set(node.buckets),/* end standalone */items=/* standalone */space?/* end standalone */active(s).filter(m=>m.id===node.id&&m.readable&&
          m.material?.space===p.data.space&&m.material.version===node.version)/* standalone */:(p.data.items??active(s)).filter(m=>ids.has(m.id)&&!m.hidden)/* end standalone */;
        const directed=space||p.data.mode==='space'?edges.filter(e=>e.source===node.id||e.target===node.id).map(e=>{
          const neighbor=nodes.find(n=>n.id===(e.source===node.id?e.target:e.source));
          return neighbor?'<small data-keep-language>'+esc([e.source===node.id?'→':'←',neighbor.label,Object.hasOwn(relationNames(),e.type)?relationNames()[e.type]:e.type,e.weight,e.description].join(' '))+'</small>':'';
        }).join(''):'';
        const documentMatch=space&&node.kind==='document'&&s.documents?.some(d=>
          d.id===node.id&&d.version===node.version&&d.authorized&&(!d.space||d.space===p.data.space));
        const glass=space&&map.closest('#snow-space');
        const item=items[0];
        matches.innerHTML=glass&&(item||documentMatch)?'<div class="peek"><div class="flow"><b data-keep-language>'+esc(node.label)+'</b>'+
          '<button type="button" data-graph-action="close" aria-label="'+tr('关闭','Close')+'">×</button></div>'+
          '<span class="desc" data-keep-language>'+esc(item?.text?.slice(0,85)||tr('参考资料','Document'))+'</span><div class="actions">'+
          btn('linksView',edges.filter(e=>e.source===node.id||e.target===node.id).length+tr(' 条关联',' links'),'plain')+
          (item?.chatQuote?'':btn('linkFrom:'+esc(node.id),tr('关联','Link'),'soft'))+
          btn((item?'detail:':'catRead:')+esc(node.id),item?tr('查看详情','View details'):tr('查看资料','View document'),'primary')+'</div></div>':
          '<header><strong data-keep-language>'+esc(node.label)+'</strong><button type="button" data-graph-action="close" aria-label="'+tr('关闭','Close')+'">×</button></header>'+directed+
          (space&&(documentMatch||items.some(m=>!m.chatQuote))?btn('linkFrom:'+esc(node.id),tr('关联','Link'),'soft'):'')+
          (documentMatch?btn('catRead:'+esc(node.id),tr('查看资料原文','Open document')+' · v'+node.version,'mem-row'):
            items.map(m=>btn('detail:'+esc(m.id),'<span data-keep-language>'+esc(m.title)+'</span>'+(space?'':'<span>›</span>'),'mem-row')).join('')||status(tr('暂无可查看的记忆','No memories available')));
        matches.scrollTop=0;
      }
      const point=points.find(a=>a.i===i);
      labelOrder=point?[point,...points.filter(a=>a!==point)]:points;
      if(prior===points)placeLabels();
      else draw();
      if(node){
        const x=point.px*camera.k+camera.x,y=point.py*camera.k+camera.y;
        const bottom=height-matches.offsetHeight-38;
        if(x<30||x>width-30)camera.x+=width/2-x;
        if(y<72||y>bottom)camera.y+=(bottom+72)/2-y;
      }
      applyCamera();
    }
    function applyCamera(){
      const {x,y,k}=camera;
      layer.setAttribute('transform','translate('+x+' '+y+') scale('+k+')');
    }
    function draw(){
      const angle=time*.012,cos=Math.cos(angle),sin=Math.sin(angle);
      const rx=Math.max(1,width/2-52),ry=Math.max(1,height/2-100),cy=height/2+10;
      for(const a of points){
        const phase=time*.75+a.i*2.4;
        a.px=width/2+rx*(a.x*cos-a.y*sin)+5*Math.sin(phase);
        a.py=cy+ry*(a.x*sin+a.y*cos)+6*Math.cos(phase*.82);
        const pulse=Math.sin(time*2.2+a.i);
        a.el.setAttribute('transform','translate('+a.px.toFixed(2)+' '+a.py.toFixed(2)+')');
        a.el.firstElementChild.setAttribute('r',a.r*(1+.12*pulse));
        a.orbit.setAttribute('r',a.r+6+1.6*pulse);
      }
      for(const {a,b,el,arrow} of links){
        const dx=b.px-a.px,dy=b.py-a.py,d=Math.hypot(dx,dy)||1;
        if(arrow)arrow.setAttribute('transform','matrix('+[dx/d,dy/d,-dy/d,dx/d,b.px-14*dx/d,b.py-14*dy/d].join(' ')+')');
        el.setAttribute('transform','matrix('+[dx,dy,-dy/d,dx/d,a.px,a.py].join(' ')+')');
      }
      placeLabels();
    }
    // Prefer upright labels below the point. Give the selected label priority in dense clusters.
    function placeLabels(){
      const boxes=[];
      for(const a of labelOrder){
        let visible=false;
        for(const offset of [a.r+20,-a.r-11]){
          const top=a.py+offset-12,left=a.px-a.half,right=a.px+a.half;
          if(boxes.some(b=>left<b.right+4&&right>b.left-4&&Math.abs(top-b.top)<17))continue;
          if(points.some(b=>a!==b&&b.px>left-b.r-2&&b.px<right+b.r+2&&b.py>top-b.r-2&&b.py<top+16+b.r))continue;
          boxes.push({left,right,top});
          if(a.offset!==offset){a.offset=offset;a.text.setAttribute('y',offset);}
          visible=true;break;
        }
        a.text.style.display=visible?'':'none';
      }
    }
    function zoom(factor,x=width/2,y=height/2){
      const k=Math.max(.55,Math.min(5,camera.k*factor));
      camera.x=x-(x-camera.x)*k/camera.k;camera.y=y-(y-camera.y)*k/camera.k;camera.k=k;
      applyCamera();
    }
    function position(e){
      const rect=svg.getBoundingClientRect();
      return {x:e.clientX-rect.left,y:e.clientY-rect.top};
    }
    svg.onwheel=e=>{
      e.preventDefault();
      const {x,y}=position(e);
      zoom(Math.exp(-e.deltaY*.002),x,y);
    };
    svg.onpointerdown=e=>{
      if(e.button!==0||pointers.size>=2)return;
      const pt=position(e),el=e.target.closest('[data-node]');
      pointers.set(e.pointerId,{...pt,start:pt,node:points.find(a=>a.el===el)});
      dragged=pointers.size>1;
      svg.setPointerCapture(e.pointerId);
    };
    svg.onpointermove=e=>{
      const old=pointers.get(e.pointerId);
      if(!old)return;
      const pt=position(e),other=[...pointers.values()].find(v=>v!==old);
      if(!dragged&&Math.hypot(pt.x-old.start.x,pt.y-old.start.y)<4)return;
      dragged=true;
      const dx=pt.x-old.x,dy=pt.y-old.y;
      if(other){
        const distance=q=>Math.hypot(q.x-other.x,q.y-other.y);
        camera.x+=dx/2;camera.y+=dy/2;
        zoom(distance(pt)/Math.max(1,distance(old)),(pt.x+other.x)/2,(pt.y+other.y)/2);
      }else if(old.node){
        const angle=time*.012,x=dx/(camera.k*Math.max(1,width/2-52)),y=dy/(camera.k*Math.max(1,height/2-100));
        old.node.x+=x*Math.cos(angle)+y*Math.sin(angle);
        old.node.y+=y*Math.cos(angle)-x*Math.sin(angle);
        draw();
      }else{camera.x+=dx;camera.y+=dy;applyCamera();}
      Object.assign(old,pt);
    };
    function toggle(i){focusNode(p.focus===i?undefined:i);}
    svg.onpointerup=e=>{
      const old=pointers.get(e.pointerId);
      pointers.delete(e.pointerId);
      if(old&&!dragged)toggle(old.node?.i);
      for(const remaining of pointers.values())remaining.node=null;
    };
    svg.onpointercancel=svg.onlostpointercapture=e=>pointers.delete(e.pointerId);
    svg.onkeydown=e=>{
      const el=e.target.closest('[data-node]');
      if(e.key==='Escape')focusNode();
      else if(el&&['Enter',' '].includes(e.key)){e.preventDefault();toggle(Number(el.dataset.node));}
      if(el&&!el.isConnected)(points.find(a=>a.i===Number(el.dataset.node))?.el??picker)?.focus({preventScroll:true});
    };
    map.onclick=e=>{
      const action=e.target.closest('[data-graph-action]')?.dataset.graphAction;
      if(action==='in'||action==='out')zoom(action==='in'?1.25:.8);
      if(action==='close')focusNode();
      if(action==='fit'){
        Object.assign(camera,{k:1,x:0,y:0});time=0;points=null;focusNode();
      }
    };
    function resize(){
      if(width===svg.clientWidth&&height===svg.clientHeight)return;
      width=svg.clientWidth;height=svg.clientHeight;draw();
    }
    const observer=new ResizeObserver(resize);
    width=svg.clientWidth;height=svg.clientHeight;
    focusNode(space&&map.closest('#snow-space')&&!Object.hasOwn(p,'focus')?overview[0]?.i:p.focus);
    observer.observe(svg);
    function animate(now){
      if(!svg.isConnected)return;
      if(now-last>=32){
        if(!pointers.size){time+=Math.min(64,now-last)/1000;draw();}
        last=now;
      }
      frame=requestAnimationFrame(animate);
    }
    function motion(){
      cancelAnimationFrame(frame);
      if(!reduced.matches&&motionEnabled()!==false&&!document.hidden)frame=requestAnimationFrame(animate);
    }
    reduced.addEventListener('change',motion);
    document.addEventListener('visibilitychange',motion);
    motion();
    unmountNetwork=()=>{
      p.time=time;observer.disconnect();cancelAnimationFrame(frame);
      reduced.removeEventListener('change',motion);
      document.removeEventListener('visibilitychange',motion);
    };
  }
  return {mountNetwork};
}
