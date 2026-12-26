// Scene coordinates are 400 units wide. The pool is a static plate. Branch joints,
// ripples, drifting petals, pulse bells and trailing filaments are drawn separately.
function createDreamScene(plants){
  const {ids,paired}=plants;
  const {PI,sin,cos}=Math,turn=PI*2;
  const art={};
  let loading,epoch;
  function load(){
    return loading??=Promise.all(['pool','pot','hedge','leaves','heads0','heads1','heads2'].map(async key=>{
      if(art[key])return;
      const img=new Image();
      img.src='frontend/garden/'+key+'.webp';
      await img.decode();
      art[key]=img;
    })).catch(error=>{loading=undefined;throw error;});
  }
  // Pivots are measured at each blossom's connection to the stem in the 3 x 2 atlases.
  const pivots=[
    [.55,.85],[.1,.81],[.45,.84],[.52,.83],[.50,.82],[.47,.77],
    [.51,.85],[.49,.84],[.50,.84],[.52,.9],[.5,.06],[.52,.9],
    [.51,.93],[.45,.9],[.46,.9],[.50,.9],[.46,.89],[.45,.88]
  ];
  const leafBase=[[.54,.92],[.46,.93],[.48,.93],[.51,.87],[.48,.88],[.26,.91]];
  // Flower size, branch length, leaf type and sideways reach vary by growth habit.
  const habit=[
    [91,131,0,69],[93,105,1,49],[78,147,0,79],[69,151,2,86],[87,137,4,75],[62,121,1,67],
    [104,109,0,80],[86,129,5,65],[68,83,1,72],[72,99,4,76],[73,184,0,94],[67,120,5,55],
    [89,150,4,62],[82,142,5,79],[108,128,4,80],[74,133,4,91],[90,139,0,75],[78,160,2,88]
  ];
  function tile(ctx,atlas,index,pivot,x,y,size,angle,flip=1){
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.scale(flip,1);
    const side=Math.min(320,atlas.width);
    ctx.drawImage(atlas,index%3*side,Math.floor(index%6/3)*side,side,side,
      -size*pivot[0],-size*pivot[1],size,size);
    ctx.restore();
  }
  function leaf(ctx,index,...args){tile(ctx,art.leaves,index,leafBase[index],...args);}
  function flower(ctx,index,...args){tile(ctx,art['heads'+Math.floor(index/6)],index,pivots[index],...args);}
  function bloom(ctx,index,pattern,...args){
    if(pattern)tile(ctx,pattern,0,pivots[index],...args);
    else flower(ctx,index,...args);
  }
  function line(ctx,x,y,cx,cy,endX,endY,width,color){
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.quadraticCurveTo(cx,cy,endX,endY);
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  function oval(ctx,x,y,w,h,color){
    ctx.beginPath();
    ctx.ellipse(x,y,w,h,0,0,turn);
    ctx.fillStyle=color;
    ctx.fill();
  }
  function glow(ctx,x,y,r,color){
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,color);
    g.addColorStop(1,'rgba(255,225,240,0)');
    oval(ctx,x,y,r,r,g);
  }
  function petalPattern(plant,size=320){
    if(plant&&plant.days.length>=6&&paired(plant))return portrait(plant,size);
  }
  // Rebuild the same markings from saved care days. Never persist a bitmap.
  function portrait(plant,size){
    const i=ids.indexOf(plant.species);
    if(i<0)return;
    const tile=document.createElement('canvas');
    tile.width=tile.height=size;
    tile.setAttribute('aria-hidden','true');
    const g=tile.getContext('2d');
    g.scale(size/320,size/320);
    g.drawImage(art['heads'+Math.floor(i/6)],i%3*320,Math.floor(i%6/3)*320,320,320,0,0,320,320);
    g.globalCompositeOperation='source-atop';
    g.translate(158,154);
    g.rotate(plant.started%360*PI/180);
    // The two colours follow the petals. Transparency between bells and petals stays clear.
    for(const row of plant.days){
      if(!row.char||!row.user)continue;
      g.rotate((row.char.at<row.user.at?2.38:-2.38)+.23*plants.tools.indexOf(row.user.task));
      const band=g.createLinearGradient(0,0,0,-146);
      band.addColorStop(0,'#ffedf100');band.addColorStop(.52,'#fff3bb66');band.addColorStop(1,'#ffcfdb00');
      g.fillStyle=band;
      g.beginPath();g.moveTo(0,-14);g.bezierCurveTo(40,-61,21,-108,0,-144);
      g.bezierCurveTo(8,-74,6,-61,0,-14);g.fill();
      line(g,0,-14,-11,-80,-30,-94,2,'#b2eeff6b');
      line(g,1,-14,23,-71,5,-117,2,'#fff1c393');
    }
    return tile;
  }
  function showPortrait(figure,plant){
    load().then(()=>{
      if(!figure.isConnected||!figure.parentElement.open||figure.querySelector('canvas'))return;
      const image=portrait(plant,320);
      if(image)figure.prepend(image);
    },()=>{}); // The main scene already provides an artwork retry.
  }
  const budColors=['#ed779c','#fffce7','#c39bdd','#ffefdc','#f8b080','#93acf0',
    '#99aada','#f384a3','#fffbe6','#9771dc','#ec508e','#7053c6','#8885d7',
    '#fadc79','#e983ac','#fdeaeb','#fff0cc','#ee9869'];
  function bud(ctx,i,x,y,scale,angle){
    if(i===0){leaf(ctx,3,x,y,43*scale,angle);return;}
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle+(i===10?PI:0));
    ctx.scale(scale,scale);
    const tint=budColors[i];
    const cluster=[1,5,6,8,11,12].includes(i);
    if(cluster){
      // A raceme has several buds on short pedicels, a hydrangea forms a round head.
      const spike=[1,11,12].includes(i);
      for(let n=0;n<7;n++){
        const px=spike?sin(n*2)*4:cos(n*2.4)*7;
        const py=spike?-7-n*3:-12+sin(n*2.4)*5;
        line(ctx,0,0,0,py*.7,px,py,1.3,'#768254');
        oval(ctx,px,py,3.2,3.9,tint);
        oval(ctx,px-1.1,py-1,1.6,2.2,'#fffbe7a6');
      }
    }else{
      const rounded=[4,14,16,17].includes(i);
      const petal=ctx.createLinearGradient(-7,-22,6,-4);
      petal.addColorStop(0,'#fff0dd');petal.addColorStop(.55,tint);petal.addColorStop(1,'#a96f84');
      ctx.beginPath();ctx.moveTo(0,-1);
      ctx.bezierCurveTo(-13,-6,-8,rounded?-23:-17,1,-24);
      ctx.bezierCurveTo(8,rounded?-22:-17,13,-7,0,-1);
      ctx.fillStyle=petal;ctx.fill();
      line(ctx,-3,-6,-5,-16,2,-22,1.1,'#fff5ddb0');
    }
    for(const side of [-1,1]){
      ctx.beginPath();ctx.moveTo(0,1);ctx.quadraticCurveTo(side*7,-3,side*9,-14);
      ctx.quadraticCurveTo(side*5,-8,-side*2,-4);ctx.closePath();
      ctx.fillStyle=side===1?'#617443':'#909653';ctx.fill();
    }
    ctx.restore();
  }
  function paintPlant(ctx,plant,t,sway,opening,pattern){
    const i=ids.indexOf(plant.species);
    if(i<0)return;
    const days=plant.days.length;
    if(!days){
      oval(ctx,0,0,6,3,'#e1ad80');
      oval(ctx,0,-1,4,1.6,'#ffe0b2');
      return;
    }
    const [size,height,leafId,reach]=habit[i];
    const growth=[0,.15,.28,.46,.72,.87,.96,1];
    const length=height*(growth[days-1]+(growth[days]-growth[days-1])*opening);
    const wind=sin(t*1.2)*.022+sin(t*.53)*.019+sway;
    const lily=i===1,hanging=i===10,blade=leafId===5||lily;
    const bush=[4,6,8,9,14,16].includes(i),spike=[11,12].includes(i);
    const lean=lily?-33:spike?5:i===2?12:bush?-14:-22;
    const stem=(x,y,midX,midY,ex,ey,width)=>{
      line(ctx,x,y,midX,midY,ex,ey,width,'#6b623e');
      line(ctx,x-.36,y,midX-.36,midY,ex-.36,ey,width*.45,'#c4b476');
    };
    const stems=[[lean,1,1,-.13],[reach,.71,.63,.28],[-reach,.47,.64,-.64],[reach*.83,1.08,.84,.36]];
    if(bush){
      stems[1]=[reach*.91,.62,.81,.28];
      stems[2]=[-reach*.86,.52,.71,-.31];
      stems[3]=[reach*.64,1.16,.94,.23];
    }else if(spike||blade){
      stems[1]=[reach*.77,.72,.81,.17];
      stems[2]=[-reach,.59,.68,-.24];
    }else if(hanging){
      stems[1]=[reach,.87,.84,.09];
      stems[2]=[-reach*.89,.71,.79,-.19];
    }else if(i===2||i===5){
      stems[1]=[reach*.82,.6,.72,.36];
      stems[2]=[-reach*.89,.74,.81,-.42];
      stems[3]=[-reach*.65,1.04,.92,-.24];
    }
    const leafSize=blade?height*.95:43;
    const joints=[];
    const trunkX=lean*length/height+wind*length*1.1;
    for(let k=0;k<Math.min(blade||hanging?3:4,Math.max(1,days-1));k++){
      const [offset,rise,scale,angle]=stems[k];
      const f=k?Math.min(1,(days-k)*.36):1;
      const x=offset*length/height*f+wind*length*(k%2?.8:1.1);
      const y=-length*rise*f;
      const anchor=blade||hanging||!k?0:k===3?.33:k===1?.14:.07;
      const baseY=-length*anchor;
      const baseX=trunkX*(.52*(1-anchor)*anchor+anchor*anchor);
      const midX=x*(hanging&&k?.68:k===2?.29:.26);
      const midY=hanging?y-length*.22:(baseY+y)*.5-(k===1?.13*length:0);
      stem(baseX,baseY,midX,midY,x,y,k?1.75:2.7);
      // Points along the same quadratic, so leaves never detach as a stem sways.
      const leaves=blade?1:k?(bush||hanging?2:1):Math.min(days+1,4);
      for(let j=0;j<leaves;j++){
        const u=blade?.01:hanging?.12+.12*j:k?(k===3?.43:leaves===1?.62:.28+.42*j):.26+.6*(j+1)/leaves;
        const dir=(j+k)%2?1:-1;
        const px=(1-u)**2*baseX+2*(1-u)*u*midX+u*u*x,py=(1-u)**2*baseY+2*(1-u)*u*midY+u*u*y;
        const a=dir*(blade?.04+k*.18:1.19+.21*sin(j*2+k+.43*t)+(k===2?.66:0))+wind;
        ctx.globalAlpha=.9;
        leaf(ctx,leafId,px,py,leafSize*Math.min(1,(days+1)/5)*(k?.82:1)*(1-.06*j),a,dir);
        ctx.globalAlpha=1;
      }
      if(!blade&&(days<5||days===5&&k>0)){
        leaf(ctx,leafId,x,y,Math.min(23,days*6),angle,.85);
      }
      if(i===2&&days>3){
        ctx.beginPath();
        ctx.moveTo(x,y);
        ctx.bezierCurveTo(x+18,y-38,x+40,y-26,x+27,y-18);
        ctx.bezierCurveTo(x+19,y-14,x+20,y-24,x+26,y-22);
        ctx.strokeStyle='#829168';ctx.lineWidth=.85;ctx.stroke();
      }
      joints.push({x,y,scale,angle:angle+wind*.6});
    }
    for(const [k,{x,y,scale,angle}] of joints.entries()){
      if(days<5||k>0&&days===5)continue;
      const opened=k===0?days>=6:k<3&&days===7;
      const spread=opened?(days===6?.68*opening:k===0?.68+.32*opening:opening):0;
      if(!opened||spread<.5)bud(ctx,i,x,y,scale,angle);
      if(opened&&spread>0){
        const radius=size*scale*spread;
        const sign=k===2?-1:1;
        bloom(ctx,i,pattern,x,y,radius,angle,sign);
      }
    }
  }
  // Follow the two banks in perspective. Keep the very first flower visible as
  // the collection fills out, adding later plantings in the gaps of each group.
  function shores(ctx,beds,h){
    const slots=Array.from({length:24},()=>[]);
    const near=[],targets=[];
    for(const [j,bed] of beds.entries()){
      const i=ids.indexOf(bed.species);
      if(i>=0)slots[j%slots.length].push(i);
    }
    function vine(dir){
      const climbers=beds.filter(bed=>['sweetpea','pinkrose','camellia','lilybell'].includes(bed.species));
      if(!climbers.length)return;
      const v=Math.min(1,(beds.length-15)/9),length=h*v*(dir===1?.31:.27);
      const curve=u=>dir===1?13*sin(7*u)-9*u:10*sin(9*u+.7)+4*u;
      ctx.save();
      ctx.translate(dir===1?13:387,h*.422);ctx.scale(dir,1);
      ctx.beginPath();ctx.moveTo(0,0);
      const amount=Math.ceil(length/6);
      for(let j=0;j<=amount;j++)ctx.lineTo(curve(j/amount),-length*j/amount);
      ctx.lineWidth=2;ctx.strokeStyle='#535533';ctx.stroke();
      for(let j=0;j<=amount;j++){
        const x=curve(j/amount),y=-length*j/amount;
        const angle=sin(j*4.8)*1.1+1.25;
        leaf(ctx,0,x,y,18+9*cos(j*1.7),angle,j%4?-1:1);
        leaf(ctx,0,x-2,y,19+5*sin(j*1.25),-angle,j%4?1:-1);
        if((j+1)%5===0||j%7===0){
          const i=ids.indexOf(climbers[j%climbers.length].species);
          flower(ctx,i,x+12*cos(j*2),y,18+10*sin(j*4.1+dir),dir*sin(j+.2)*.7,j%3?-1:1);
        }
      }
      ctx.restore();
    }
    if(beds.length>=16){vine(1);vine(-1);}
    for(let j=slots.length-1;j>=0;j--){
      const group=slots[j];
      if(!group.length)continue;
      const depth=Math.floor(j/2)/11,dir=j%2?-1:1;
      const v=1-(1-depth)**1.48;
      const x=dir===1?14+135*v:386-133*v;
      const y=h*(.442-.064*v)+2*cos(2.1*j);
      const scale=1-.74*v;
      const index=j+slots.length*(group.length-1);
      targets.push({x,y:y-19*scale,scale,index});
      const pattern=petalPattern(beds[index],80);
      ctx.save();
      ctx.translate(x,y);
      ctx.scale(scale*dir,scale);
      ctx.globalAlpha=.99-v*.22;
      // Short broken reflections continue the colour of the bank just into the pool.
      for(let n=0;n<6;n++){
        const tint=['#f8b4d252','#6f626c55','#f4dbbc4f'][n%3];
        oval(ctx,20+15*sin(2*n+j),2+2.4*n,19-2*n,1,tint);
      }
      ctx.drawImage(art.hedge,-75,-51,140,63);
      for(let a=0;a<8;a++){
        const px=-23+a*8,py=-4+5*cos(a-j);
        leaf(ctx,group[0]===1?1:0,px,py,18+14*(1+sin(j*2+a*.78)),(a-4)*.33,a%3?1:-1);
      }
      const count=Math.min(3+group.length,8);
      for(let a=0;a<count;a++){
        const i=group[a===0?group.length-1:(a-1)%group.length];
        const hanging=i===10,lily=i===1;
        const w=(a===0?36:19+6*cos(j*7+2*a))*(lily?1.24:1);
        const px=a===0?5:6+28*cos(a*4.6+j),py=-(a===0?24:6+(1+sin(a*1.45+j))*10)-(hanging?21:0);
        const angle=sin(j+a)*.45;
        const sign=lily?1:a%2?1:-1;
        if(j<4&&a===0){
          near.push({x,y,dir,scale,i,px,py,w,angle,sign,pattern});
          continue;
        }
        line(ctx,0,-4,px*.38,py,px,py,1.4,'#6c764a');
        bloom(ctx,i,a===0||group.length===1?pattern:undefined,px,py,w,angle,sign);
      }
      ctx.drawImage(art.hedge,-40,-20,95,34);
      ctx.restore();
    }
    return {near,targets};
  }
  function bankWind(ctx,near,t){
    for(const [n,b] of near.entries()){
      ctx.save();
      ctx.translate(b.x,b.y);
      ctx.scale(b.scale*b.dir,b.scale);
      const wind=sin(t*1.16+n*2.7)*.056+.032*cos(1.62*t+n);
      const x=b.px-wind*b.py;
      line(ctx,1,-3,3,b.py*.6,x,b.py,1.45,'#798254');
      bloom(ctx,b.i,b.pattern,x,b.py,b.w,b.angle+wind,b.sign);
      ctx.restore();
    }
  }
  function jelly(ctx,x,y,r,t){
    const pulse=sin(2.1*t);
    ctx.save();
    ctx.translate(x+r*.25*sin(t*.54),y+r*.31*sin(t*.81));
    ctx.rotate(.19*sin(t*.62));
    const w=r*(1-.085*pulse),depth=r*(.78+.1*pulse);
    glow(ctx,0,0,1.8*r,'#ffceff6b');
    for(let n=-4;n<=4;n++){
      const base=w*n*.19;
      ctx.beginPath();ctx.moveTo(base,0);
      const len=r*(2.35-.22*Math.abs(n)+.16*cos(n*4));
      for(let j=1;j<=12;j++){
        const u=j/12;
        ctx.lineTo(base*(1-.44*u)+r*u*(.38*sin(t*1.5-u*3+n*.38)+.09*sin(9*u+t+n)),len*u);
      }
      ctx.strokeStyle=n%2?'#fff5ffc9':'#ffb6f8ba';ctx.lineWidth=n%2?.54:1;ctx.stroke();
    }
    const g=ctx.createLinearGradient(0,-depth,0,w*.3);
    g.addColorStop(0,'#fff5ffdd');g.addColorStop(.32,'#f4bdffa1');
    g.addColorStop(.64,'#b2cdf774');g.addColorStop(1,'#ffb1eecc');
    ctx.beginPath();
    ctx.ellipse(0,0,w,depth,0,PI,turn);
    ctx.ellipse(0,0,w,.2*r,0,0,PI);
    ctx.fillStyle=g;ctx.fill();
    ctx.strokeStyle='#ffe9fff0';ctx.lineWidth=.94;ctx.stroke();
    oval(ctx,0,0,w*.92,r*.14,'#f6ccffb8');
    for(let k=-3;k<=3;k++){
      line(ctx,0,-depth,k*w*.27,-depth*.86,k*w*.27,0,.58,'#ffffff85');
      oval(ctx,k*w*.25,-.03*r,r*.055,r*.08,'#fff2c4db');
    }
    glow(ctx,-.34*w,-.6*depth,r*.32,'#fff');
    ctx.restore();
  }
  function ripples(ctx,x,y,r,age){
    for(let n=0;n<3;n++){
      const a=age-.14*n;
      if(a<=0||a>=1)continue;
      ctx.save();
      ctx.globalAlpha=(1-a)**1.2;
      const width=r*Math.sqrt(a);
      ctx.beginPath();
      ctx.ellipse(x,y,width,width*.24,0,0,turn);
      ctx.lineWidth=1.5;ctx.strokeStyle='#8c85d1';ctx.stroke();
      ctx.translate(0,-1);
      ctx.beginPath();ctx.ellipse(x,y-1,width,width*.24,0,.1,PI*1.75);
      ctx.lineWidth=1.2;ctx.strokeStyle='#ffefff';ctx.stroke();
      ctx.restore();
    }
  }
  function water(ctx,h,t){
    // Intersecting travelling wave fronts, clipped to the pool's perspective.
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0,h*.445);ctx.lineTo(169,h*.383);ctx.lineTo(231,h*.383);
    ctx.lineTo(400,h*.445);ctx.lineTo(400,h*.753);ctx.lineTo(0,h*.753);
    ctx.closePath();ctx.clip();
    // Reflected arch lights break into moving, short highlights. Distant
    // wave fronts get closer together and narrower at the vanishing point.
    for(const [n,col] of [27,65,106,194,251,323,355].entries()){
      for(let j=0;j<29;j++){
        const d=(j+.5)/29;
        const phase=6*d+1.45*t+n*.67;
        const y=h*(.38+.37*d**1.56)+2.2*d*sin(phase*1.4);
        const slope=sin(phase+j*2.84)+.54*sin(j*1.1-2*t);
        const x=col+(2+7*d)*slope+cos(phase)*2*d;
        const width=(2.2+7.4*d)*(1+.5*sin(phase*2));
        ctx.globalAlpha=(.06+.23*d)*(.6+.4*cos(phase*3));
        line(ctx,x-width,y,x,y+2*slope,x+width,y+slope,1.2+d,'#ffe6f2');
        line(ctx,x-width*.88,y+2,x,y+2+1.4*slope,x+width*.9,y+2,.85+d,'#755881');
      }
    }
    ctx.globalCompositeOperation='screen';
    for(let i=0;i<116;i++){
      const depth=(i+.5)/116;
      const y=h*(.383+.37*depth**1.5)+1.3*sin(t*1.2+i*.48);
      const offset=sin(i*13+t*1.2)*6+cos(i*.45-t*1.6)*4;
      const col=[26,63,132,200,283,347,382][i%7];
      const x=col+offset,amplitude=depth*1.4+.35;
      const length=(16+(1+sin(t*1.8+i))*22)*(.55+depth);
      ctx.globalAlpha=.08+.24*(1+cos(t*2-i*.49))*.5;
      line(ctx,x-length/2,y,x,y+amplitude*sin(i+t*1.8),x+length/2,y-.8,amplitude,i%3?'#ffc1db':'#d1f5ff');
    }
    ctx.restore();
  }
  function petal(ctx,x,y,angle,scale){
    ctx.save();
    ctx.translate(x,y);ctx.rotate(angle);ctx.scale(scale,scale);
    ctx.beginPath();ctx.moveTo(-7,-1);
    ctx.bezierCurveTo(-3,-5,-2,-1,1,-2);ctx.quadraticCurveTo(9,-5,6,1);
    ctx.quadraticCurveTo(-2,5,-7,-1);ctx.fillStyle='#ffd0e4';ctx.fill();
    line(ctx,-7,-1,1,6,6,1,.9,'#ef91c1');
    ctx.restore();
  }
  function mount(panel,dream,motion,showBed){
    const canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d');
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const plate=document.createElement('canvas');
    let ready=false,disposed=false,frame,last=-100,h,gesture,enabled,pattern,banks,tool;
    // Keep the same wind and water phase as the UI remounts after tending a plant.
    const start=epoch??=performance.now(),waves=[];
    function resize(){
      const box=canvas.getBoundingClientRect();
      if(disposed||!ready||!box.width||!box.height)return;
      h=400*box.height/box.width;
      const density=Math.min(2,devicePixelRatio||1);
      canvas.width=plate.width=Math.round(box.width*density);
      canvas.height=plate.height=Math.round(box.height*density);
      const back=plate.getContext('2d');
      back.drawImage(art.pool,0,0,plate.width,plate.height);
      for(const g of [ctx,back]){
        g.setTransform(canvas.width/400,0,0,canvas.height/h,0,0);
        g.lineCap='round';
      }
      banks=shores(back,dream.beds||[],h);
      draw(performance.now());
    }
    function draw(now){
      if(!ready||disposed||!h)return;
      const t=enabled?(now-start)/1000:0;
      ctx.drawImage(plate,0,0,400,h);
      water(ctx,h,t);
      bankWind(ctx,banks.near,t);
      if(enabled){
        const cycle=t%5.8;
        const x=200+sin(7*Math.floor(t/5.8)+1)*129;
        if(cycle<2){
          ctx.globalAlpha=.48;
          ripples(ctx,x,h*.57,41,cycle/1.52);
          ctx.globalAlpha=1;
        }
      }
      for(let i=0;i<6;i++){
        const x=32+(i*137)%339+15*cos(t*.21+i);
        const y=h*(.47+.25*((i*43)%100)/100)+3*sin(t*.4+i);
        petal(ctx,x,y,.25*sin(t*.57+i*2),.47+.15*(i%3));
      }
      for(const wave of waves)ripples(ctx,wave.x,wave.y,96,(now-wave.at)/1200);
      const since=gesture?(now-gesture.at)/1000:10;
      const kind=gesture?.type;
      const watching=kind==='watch'&&since<4;
      const pulse=watching?sin(since*PI/4):0;
      jelly(ctx,82+pulse*90,.195*h,19,t);
      jelly(ctx,321-pulse*95,.305*h-pulse*.095*h,13,t+1.9);
      if((dream.invite||dream.touchedAt>Date.now()-120000)&&!watching)glow(ctx,82,.195*h,32,'#fff0af75');
      if(kind==='jelly'&&since<1.5){
        const x=gesture.far?321:82,y=h*(gesture.far?.305:.195);
        glow(ctx,x,y,28+since*20,'rgba(255,226,241,'+(.86-since*.56)+')');
        for(let j=0;j<8;j++){
          const r=since*30+12;
          glow(ctx,x+r*cos(j*.78),y+r*sin(j*.78)-since*14,4,'rgba(255,244,190,'+(1-since/1.5)+')');
        }
      }
      if(watching){
        ripples(ctx,182,h*.486,138,(since%2)/1.6);
        ripples(ctx,222,h*.48,117,((since+.33)%2)/1.6);
      }
      const s=Math.min(1.14,h/715),base=h*.836;
      ctx.save();
      ctx.translate(200,base);ctx.scale(s,s);
      oval(ctx,0,-3,69,8,'#76516d42');
      oval(ctx,0,-4,49,6,'#442d5342');
      ctx.drawImage(art.pot,-58,-107,116,108);
      ctx.translate(0,-89);
      if(dream.active){
        const sway=since<2?.085*sin(since*9)*Math.exp(-since*1.8):0;
        const open=gesture?.grow?1-(1-Math.min(1,since))**3:1;
        paintPlant(ctx,dream.active,t,sway,open,pattern);
        if(dream.active.days.length>=6){
          const p=t%14/4;
          if(p>0&&p<1)petal(ctx,-74-36*p+10*sin(p*9),-149+220*p*p,p*6,.85);
        }
      }
      if(since<2&&kind==='water'){
        for(let i=0;i<22;i++){
          const p=(since-(i%7)*.095)/.78;
          if(p>0&&p<1){
            const x=-114+p*103+12*sin(i*27);
            oval(ctx,x,-136+135*p*p,1.6,1.6+2*p,'#b7eafe');
            oval(ctx,x-.4,-137+135*p*p,.6,1.5,'#fff');
          }
        }
      }
      if(since<1.9&&kind==='prune'){
        const p=since/1.9;
        ctx.globalAlpha=1-p*p;
        leaf(ctx,0,-30-52*p+12*sin(p*8),-69+151*p*p,29,-.9+p*5);
        ctx.globalAlpha=1;
      }
      if(since<2&&(kind==='sun'||kind==='dust'||kind==='plant')){
        const power=Math.max(0,sin(PI*since/2));
        if(kind==='sun')glow(ctx,0,-116,160,'rgba(255,242,188,'+power*.56+')');
        for(let i=0;i<22;i++){
          const x=88*sin(4*i+since*.45),y=-(i*17%153)-since*30;
          glow(ctx,x,y,5,'rgba(255,250,225,'+power+')');
        }
      }
      ctx.restore();
      if(tool){
        const {x,y,type}=tool;
        if(type==='water'){
          for(let k=0;k<9;k++){
            const a=(t*1.62+k/9)%1;
            oval(ctx,x+26+8*a+3*sin(k*4),y-22+88*a*a,1.25,1.6+3*a,'#d4f4ff');
          }
        }else if(type==='sun')glow(ctx,x,y,88,'#fff1b19e');
        else for(let k=0;k<7;k++)glow(ctx,x+38*cos(k-t),y+30*sin(k*3+t*2),5,'#fffcefcd');
      }
    }
    function loop(now){
      if(disposed||!enabled||!panel.isConnected)return;
      if(now-last>=32){
        if(!panel.parentElement.querySelector('dialog[open]'))draw(now);
        last=now;
      }
      frame=requestAnimationFrame(loop);
    }
    function resume(){
      cancelAnimationFrame(frame);
      enabled=motion&&!reduce.matches&&!document.hidden;
      if(enabled&&ready)frame=requestAnimationFrame(loop);
      else if(!document.hidden)draw(performance.now());
    }
    canvas.addEventListener('click',event=>{
      if(!h||!banks.targets.length)return;
      const r=canvas.getBoundingClientRect(),x=(event.clientX-r.left)*400/r.width,y=(event.clientY-r.top)*h/r.height;
      let closest,distance=Infinity;
      for(const bed of banks.targets){
        const d=Math.hypot(x-bed.x,y-bed.y);
        if(d<distance&&d<Math.max(15,40*bed.scale)){closest=bed;distance=d;}
      }
      if(closest)showBed(closest.index);
    });
    canvas.addEventListener('pointerdown',event=>{
      const r=canvas.getBoundingClientRect(),y=(event.clientY-r.top)/r.height;
      if(!h||y<.39||y>.754||!enabled)return;
      waves.push({x:(event.clientX-r.left)*400/r.width,y:y*h,at:performance.now()});
      if(waves.length>5)waves.shift();
    });
    const observer=new ResizeObserver(resize);
    observer.observe(canvas);
    document.addEventListener('visibilitychange',resume);
    reduce.addEventListener('change',resume);
    load().then(()=>{
      if(disposed)return;
      pattern=petalPattern(dream.active);
      ready=true;
      resume();
      resize();
    }).catch(()=>{if(!disposed)panel.classList.add('art-missing');});
    return {
      drag(type,x,y){
        if(!enabled||!h||!type){tool=undefined;return;}
        const box=canvas.getBoundingClientRect();
        tool={type,x:(x-box.left)*400/box.width,y:(y-box.top)*h/box.height};
      },
      touch(type,grow=false,far=false){
        if(!motion||reduce.matches)return;
        gesture={type,at:performance.now(),grow,far};
        if(h&&(type==='jelly'||type==='archive')){
          waves.push({x:far?304:103,y:h*.49,at:gesture.at});
          if(waves.length>5)waves.shift();
        }
      },
      dispose(){
        disposed=true;observer.disconnect();cancelAnimationFrame(frame);
        document.removeEventListener('visibilitychange',resume);
        reduce.removeEventListener('change',resume);
      }
    };
  }
  return {mount,showPortrait};
}
