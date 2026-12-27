// Scene coordinates are 400 units wide. The pool is a static plate. Branch joints,
// ripples, drifting petals, pulse bells and trailing filaments are drawn separately.
function createDreamScene(plants){
  const {ids,paired}=plants;
  const {PI,sin,cos}=Math,turn=PI*2;
  const art={};
  let loading,epoch;
  function load(){
    return loading??=Promise.all(['pool','pot','hedge','leaves','heads0','heads1','heads2','bank','sprigs','jellies','cane'].map(async key=>{
      if(art[key])return;
      const img=new Image();
      img.src='frontend/garden/'+key+'.webp';
      await img.decode();
      art[key]=key==='cane'?roseJoints(img):
        key.startsWith('heads')||key==='leaves'||key==='sprigs'?backlight(img,key):img;
    })).catch(error=>{loading=undefined;throw error;});
  }
  // Light each tile once, in its own coordinate system. Thin petals transmit
  // more light near the upper lip. Leaves receive a cooler bounce from the pool.
  function backlight(image,key){
    const tile=document.createElement('canvas');
    const w=tile.width=image.width,h=tile.height=image.height;
    const g=tile.getContext('2d');
    g.drawImage(image,0,0);
    const pixels=g.getImageData(0,0,w,h),rgba=pixels.data;
    for(let y=0;y<h;y++){
      const petals=key!=='leaves'&&(key!=='sprigs'||y<320);
      const lift=1-(y%320)/320;
      for(let x=0;x<w;x++){
        const k=4*(y*w+x);
        if(!rgba[k+3])continue;
        const r=rgba[k],green=rgba[k+1],b=rgba[k+2];
        const l=.26*r+.61*green+.13*b;
        const rose=y<320&&(key==='sprigs'||key==='heads0'&&x<320);
        const light=petals?(.08+.21*lift)*Math.min(1,(260-l)/60):.025+.08*lift;
        const chroma=petals?.19:.035;
        const shade=key==='leaves'&&(x<320)?.86:1;
        rgba[k]=shade*(r+(r-l)*chroma+light*((rose?274:304)-r));
        rgba[k+1]=shade*(green+(green-l)*chroma+light*(255-green)*(rose?.27:1));
        rgba[k+2]=shade*(b+(b-l)*chroma+light*(266-b)*(rose?.72:1));
      }
    }
    g.putImageData(pixels,0,0);
    return tile;
  }
  // Pivots are measured at each blossom's connection to the stem in the 3 x 2 atlases.
  const pivots=[
    [.56,.766],[.1,.81],[.45,.84],[.52,.83],[.50,.82],[.47,.77],
    [.51,.85],[.49,.84],[.50,.84],[.52,.9],[.5,.06],[.52,.9],
    [.51,.93],[.45,.9],[.46,.9],[.50,.9],[.46,.89],[.45,.88]
  ];
  const leafBase=[[.445,.95],[.46,.93],[.48,.93],[.08,.854],[.48,.88],[.26,.91]];
  const habit={
    // Main blossom size, stem height above soil, foliage tile, wind response.
    pinkrose:[99,120,0,.79],lilybell:[90,94,1,1],sweetpea:[66,154,1,1.26],
    cosmos:[72,149,7,1.3],ranunculus:[91,112,4,.94],forgetmenot:[50,110,1,1.2],
    hydrangea:[117,94,0,.64],tulip:[91,124,5,.88],alyssum:[65,68,1,1],
    pansy:[75,92,4,1.12],fuchsia:[72,166,1,1.1],muscari:[67,112,5,1.04],
    delphinium:[93,119,8,1.1],daffodil:[79,131,5,1],peony:[117,107,8,.76],
    anemone:[73,146,4,1.21],camellia:[86,128,1,.6],poppy:[90,133,2,1.45]
  };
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
      band.addColorStop(0,'#ffedf100');band.addColorStop(.52,'#fff3bb47');band.addColorStop(1,'#ffcfdb00');
      g.fillStyle=band;
      g.beginPath();g.moveTo(0,-14);g.bezierCurveTo(40,-61,21,-108,0,-144);
      g.bezierCurveTo(8,-74,6,-61,0,-14);g.fill();
      line(g,0,-14,-11,-80,-30,-94,1.8,'#b2eeff50');
      line(g,1,-14,23,-71,5,-117,1.8,'#fff1c373');
    }
    return tile;
  }
  function showPortrait(figure,plant){
    load().then(()=>{
      if(!figure.isConnected||figure.closest('[hidden]')||figure.querySelector('canvas'))return;
      const image=portrait(plant,320);
      if(image)figure.prepend(image);
    },()=>{}); // The main scene already provides an artwork retry.
  }
  const budColors=['#ed779c','#fffce7','#c39bdd','#ffefdc','#f8b080','#93acf0',
    '#99aada','#f384a3','#fffbe6','#9771dc','#ec508e','#7053c6','#8885d7',
    '#fadc79','#e983ac','#fdeaeb','#fff0cc','#ee9869'];
  const sprigBase=[[.31,.8],[.756,.76],[.43,.921],[.51,.88],[.5,.88],[.5,.88]];
  function sprig(ctx,id,...args){tile(ctx,art.sprigs,id,sprigBase[id],...args);}
  function bud(ctx,i,x,y,scale,angle){
    if(i===0){sprig(ctx,2,x,y,35*scale,angle);return;}
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle+(i===10?PI:0));
    ctx.scale(scale,scale);
    const tint=budColors[i];
    const cluster=[1,5,6,8,11,12].includes(i);
    if(i===17||i===15){
      // The poppy carries its fuzzy, closed bud upside down on a hooked stalk.
      const h=i===17?12:7;
      const shell=ctx.createLinearGradient(-8,0,8,0);
      shell.addColorStop(0,'#526449');shell.addColorStop(.64,'#adba75');shell.addColorStop(1,'#797d51');
      oval(ctx,0,-h,7,h,shell);
      line(ctx,0,0,-4,-h,0,-2*h,.9,'#627947');
      if(i===17)for(let n=0;n<22;n++){
        const a=n*turn/22,px=7*cos(a),py=-h+h*sin(a);
        line(ctx,px,py,px+.5*cos(a),py+sin(a),px+1.7*cos(a),py+2*sin(a),.45,'#ffedc2aa');
      }
      ctx.restore();
      return;
    }else if(cluster){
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
      const rounded=[4,14,16].includes(i);
      const petal=ctx.createRadialGradient(-3,-19,1,0,-13,13);
      petal.addColorStop(0,'#fff5e9');petal.addColorStop(.55,tint);petal.addColorStop(1,'#aa6474');
      ctx.beginPath();ctx.moveTo(0,-1);
      ctx.bezierCurveTo(-13,-6,-11,rounded?-25:-17,1,-24);
      ctx.bezierCurveTo(11,rounded?-24:-17,13,-7,0,-1);
      ctx.fillStyle=petal;ctx.fill();
      ctx.beginPath();ctx.moveTo(-5,-6);
      ctx.quadraticCurveTo(-2,-17,8,-18);
      ctx.quadraticCurveTo(11,-8,0,-3);
      ctx.fillStyle=petal;ctx.fill();
      line(ctx,-5,-6,-2,-17,8,-18,1,'#fffcf5bd');
      line(ctx,-4,-11,-10,-17,1,-22,.9,'#fffbecbc');
      line(ctx,-1,-8,2,-15,8,-15,.75,'#b8546d61');
    }
    for(const side of [-1,1]){
      ctx.beginPath();ctx.moveTo(0,1);ctx.quadraticCurveTo(side*7,-3,side*9,-14);
      ctx.quadraticCurveTo(side*5,-8,-side*2,-4);ctx.closePath();
      ctx.fillStyle=side===1?'#63794d':'#989453';ctx.fill();
      line(ctx,0,0,side*7,-3,side*9,-14,.58,'#ddda9b');
    }
    ctx.restore();
  }
  // Cut at the two forks, with a little overlap inside each node. Each lateral
  // shoot rotates about its own joint. The four receptacles move with the wood.
  function roseJoints(image){
    const left='M0 379 L280 442 333 560 351 634 323 656 0 656Z';
    const right='M495 0 L495 276 355 358 361 406 436 479 380 568 405 589 768 589 768 0Z';
    return [
      ['M0 0H768V768H0Z'+left+right,182,111,318,639],
      [left,31,380,320,276],[right,353,20,390,570]
    ].map(([path,x,y,w,h])=>{
      const part=document.createElement('canvas');
      part.width=w;part.height=h;
      const g=part.getContext('2d');
      g.translate(-x,-y);
      g.clip(new Path2D(path),'evenodd');
      g.drawImage(image,0,0);
      return {part,x,y};
    });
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
    const [size,height,leafId,flex]=habit[plant.species];
    const stage=days-1+opening;
    const progress=(start,duration)=>Math.max(0,Math.min(1,(stage-start)/duration));
    const growth=[0,.14,.29,.48,.72,.87,.96,1];
    const rise=growth[days-1]+(growth[days]-growth[days-1])*opening;
    const spread=rise*(.56+.44*rise);
    const gust=(sin(t*1.16)*.021+sin(t*.53)*.018)*flex+sway;
    const woody=i===10||i===16;
    const shoots=[],tips=[];
    // Coordinates describe the mature plant, with y measured upwards from the soil.
    // Sway increases with height and lags towards the ends of spreading branches.
    function place(x,y){
      const h=y*rise;
      const bend=gust+.009*flex*sin(t*1.5-x*.019-h*.009);
      return [x*spread+bend*h*h/143,-h+x*spread*gust*.36];
    }
    function branch(origin,cx,cy,x,y,width=1.9){
      const basal=typeof origin==='number';
      const start=basal?place(origin,0):origin;
      const length=basal&&!origin?1:progress(basal?1.3:1.8,2.6);
      const extend=(point,k)=>start[k]+(point[k]-start[k])*length;
      const control=place(cx,cy),end=place(x,y);
      const mx=extend(control,0),my=extend(control,1),ex=extend(end,0),ey=extend(end,1);
      const at=u=>[(1-u)**2*start[0]+2*u*(1-u)*mx+u*u*ex,(1-u)**2*start[1]+2*u*(1-u)*my+u*u*ey];
      if(!length)return at;
      const thickness=width*(.58+.42*rise)*(.6+.4*length);
      const span=Math.hypot(ex-start[0],ey-start[1])||1;
      const nx=(ey-start[1])/span,ny=(start[0]-ex)/span;
      const base=thickness*(basal?(woody?.87:.68):.54),tip=thickness*.34;
      // The two contours converge towards the bud. Edges and veins follow
      // the curve itself, so a tilted shoot is still lit on the sunward side.
      const edge=(q,a)=>[q[0]+nx*a,q[1]+ny*a];
      const from=u=>edge(start,base*u);
      const mid=u=>edge([mx,my],(base+tip)*.49*u);
      const to=u=>edge([ex,ey],tip*u);
      const color=ctx.createLinearGradient(...start,ex,ey);
      color.addColorStop(0,woody?'#705133':'#596740');
      color.addColorStop(.47,woody?'#957d49':'#81974e');
      color.addColorStop(1,'#a9ad5f');
      ctx.beginPath();ctx.moveTo(...from(-1));ctx.quadraticCurveTo(...mid(-1),...to(-1));
      ctx.lineTo(...to(1));ctx.quadraticCurveTo(...mid(1),...from(1));ctx.fillStyle=color;ctx.fill();
      const lit=nx+.32*ny<0?1:-1;
      line(ctx,...from(.57*lit),...mid(.57*lit),...to(.57*lit),thickness*.28,'#ffedb29e');
      line(ctx,...from(-.75*lit),...mid(-.75*lit),...to(-.75*lit),thickness*.22,'#48385072');
      if(!basal&&length>.3){
        oval(ctx,...start,thickness*.8,thickness*.66,woody?'#986a4a':'#8e9b52');
        oval(ctx,start[0]-thickness*.29,start[1]-.24,thickness*.33,thickness*.25,'#ffefb0b0');
      }
      return at;
    }
    function foliage(p,angle,w,id=leafId,narrow=1){
      const breeze=.043*sin(t*1.37+p[0]*.06+p[1]*.019);
      const sign=angle<0?-1:1;
      const extent=w*progress(1.28,3.4);
      if(extent<2)return;
      shoots.push({p,id,extent,tilt:angle+gust+breeze,flip:sign*narrow});
    }
    function fan(p,shape,id=leafId,narrow=1){
      for(const [angle,width] of shape)foliage(p,angle,width,id,narrow);
    }
    // Strap leaves grow from a bulb in curved ribbons with a lit midrib.
    function blade(x,cx,cy,tx,ty,width){
      const u=progress(.45,4.4);
      if(!u)return;
      const [rx,ry]=place(x,0),[mx,my]=place(cx,cy);
      const [ex,ey]=place(tx+3*sin(t+tx),ty);
      const w=width*u;
      const fill=ctx.createLinearGradient(rx,ry,ex,ey);
      fill.addColorStop(0,'#45432e');fill.addColorStop(.64,'#6a815b');fill.addColorStop(1,'#86a084');
      ctx.beginPath();ctx.moveTo(rx-w*.28,ry);
      ctx.quadraticCurveTo(mx-w,my,ex,ey);
      ctx.quadraticCurveTo(mx+w,my,rx+w*.28,ry);
      ctx.fillStyle=fill;ctx.fill();
      ctx.beginPath();ctx.moveTo(rx,ry);
      ctx.quadraticCurveTo(mx,my,ex,ey);
      ctx.quadraticCurveTo(mx+w,my,rx+w*.28,ry);
      ctx.fillStyle='#2b345533';ctx.fill();
      for(const d of [-.9,-.6,-.23,.4,.91]){
        const shift=d*w;
        line(ctx,rx+shift*.26,ry,mx+shift,my,ex,ey,d===-.23?1.4:.6,d<.1?'#cad38169':'#26302047');
      }
      line(ctx,rx-.3,ry,mx,my,ex,ey,.7,'#eff0baac');
    }
    function head(stem,scale=1,angle=0,kind='open',flip=1){
      const [x,y]=stem(1);
      const tilt=angle+gust*.95+.024*sin(1.56*t+x*.05);
      const main=!tips.length;
      tips.push({x,y,scale,tilt,kind,flip,main});
    }
    // Seedlings carry a pair of opening leaves before their mature foliage appears.
    if(stage<3){
      const w=22*progress(0,1.3)*(1-progress(2,1));
      const [x,y]=place(0,height*.7);
      line(ctx,0,0,x*.2,y*.6,x,y,1.6,'#758345');
      for(const dir of [-1,1])leaf(ctx,1,x,y,w,dir*(.25+rise)+gust,dir*.8);
    }
    switch(plant.species){
      case 'pinkrose':{
        const factor=height/580*rise,lean=-.061+gust+.014*sin(t*.68);
        const side=progress(1.52,2.49);
        // The base remains planted; each young shoot gradually unfurls.
        const shoot=(n,ox,oy,angle,k,flowers)=>{
          if(!k)return;
          const {part,x,y}=art.cane[n];
          const ax=ox-351,ay=oy-735;
          const rx=factor*(ax*cos(lean)-ay*sin(lean));
          const ry=factor*(ax*sin(lean)+ay*cos(lean));
          const scale=factor*k;
          ctx.save();ctx.translate(rx,ry);ctx.rotate(angle);ctx.scale(scale,scale);
          ctx.drawImage(part,x-ox,y-oy);
          ctx.restore();
          for(const [px,py,width,tilt,kind] of flowers){
            const dx=px-ox,dy=py-oy;
            const tip=[rx+scale*(dx*cos(angle)-dy*sin(angle)),ry+scale*(dx*sin(angle)+dy*cos(angle))];
            head(()=>tip,width,tilt+angle-lean,kind);
          }
        };
        shoot(0,351,735,lean,1,[[271,156,1,-.035,'open']]);
        shoot(1,341,644,lean-.091+.55*(1-side)+.031*sin(1.23*t+.8),side,[[96,435,.64,.045,'left']]);
        shoot(2,390,575,lean+.084-.46*(1-side)+.019*sin(1.12*t-1.2),side,[
          [670,320,.61,-.12,'right'],[667,78,1.08,.08,'bud']]);
        oval(ctx,0,.6,6*rise,1.7*rise,'#321b1f99');
        for(const [x,y,r] of [[-3,.2,1.4],[-1,1,1.5],[.65,.33,.94],[2.1,.4,1.12]]){
          oval(ctx,x*rise,y*rise,r*rise,r*rise*.73,'#4c3836');
          oval(ctx,x*rise-.2,y*rise-.52,r*rise*.64,r*rise*.21,'#936d60');
        }
        break;
      }
      case 'lilybell':{
        // The bell tiles include the arching end of each scape.
        head(branch(0,-18,64,0,height,2.4),1,-.15);
        head(branch(-8,-28,46,-23,66),.8,-.04,'open',-1);
        head(branch(9,15,43,31,59),.66,.3);
        fan(place(-6,0),[[-.62,113],[-.1,91],[-1.12,76]],1,.73);
        fan(place(8,0),[[.52,93],[.94,76],[.07,72]],1,.84);
        break;
      }
      case 'sweetpea':{
        const vine=branch(0,-40,78,14,height,2.3);
        const low=branch(vine(.19),34,51,54,79);
        head(vine,1,.21);
        head(branch(vine(.49),-69,99,-62,120),.82,-.33,'open',-1);
        head(low,.77,.2);
        for(const knot of [vine(.23),vine(.46),vine(.8),low(.52)])
          fan(knot,[[-1.18,31],[.95,37]],1,.74);
        for(const [twig,u,d] of [[vine,.82,-1.23],[vine,.54,.92],[vine,.18,-.67]]){
          const [x,y]=twig(u),dx=39*d*spread,dy=-(22+u*34)*rise;
          ctx.beginPath();ctx.moveTo(x,y);
          ctx.bezierCurveTo(x+dx,y+dy*.1,x+dx*.53,y+dy,x+dx,y+dy);
          ctx.bezierCurveTo(x+dx*1.53,y+dy,x+dx,y+dy*.44,x+dx*.94,y+dy*.82);
          ctx.strokeStyle='#7a8547';ctx.lineWidth=.95;ctx.stroke();
        }
        break;
      }
      case 'cosmos':{
        const stalk=branch(0,-5,87,-24,height,1.75);
        head(stalk,1,-.11);
        head(branch(stalk(.38),57,96,70,113,1.35),.75,.4);
        head(branch(stalk(.16),-61,54,-82,90,1.4),.6,-.36);
        head(branch(stalk(.6),48,131,49,172,1.2),.69,.15,'bud');
        foliage(stalk(.16),-1.21,68,7,.64);
        foliage(stalk(.22),1.27,53,7,.62);
        foliage(stalk(.45),-.94,47,7,.53);
        foliage(stalk(.51),.91,47,7,.6);
        break;
      }
      case 'ranunculus':{
        const stem=branch(0,13,64,28,height,2.85);
        head(stem,1,.13);
        head(branch(-9,-51,48,-57,64,2.4),.81,-.35);
        head(branch(8,61,26,74,51),.66,.43);
        head(branch(-6,-48,104,-40,135),.96,-.13,'bud');
        fan(place(1,0),[[-.93,49],[-.25,66],[.53,51],[1.14,42]]);
        foliage(stem(.47),1.28,43,4,.86);
        foliage(stem(.61),-.93,40,4,.81);
        break;
      }
      case 'forgetmenot':{
        const spray=branch(0,21,61,-17,height);
        head(spray,1,-.31);
        for(const dir of [-1,1]){
          const twig=branch(spray(.25),52*dir,51,62*dir,72+dir*9,1.48);
          head(twig,1.07,dir*.41);
          head(branch(twig(.5),83*dir,57,84*dir,56,1.1),.75,dir*.69);
          head(branch(twig(.67),43*dir,82,31*dir,85+dir*11,1.1),.86,dir*.14);
          for(const u of [.2,.44,.77])foliage(twig(u),u===.44?-dir*.63:dir*1.59,38,1,.62);
        }
        head(branch(spray(.72),30,130,39,125,1.25),.76,.65);
        fan(spray(.58),[[-1.28,39],[1.36,34]],1,.59);
        fan(place(0,0),[[-.8,45],[-.33,57],[.37,64],[.89,44]],1,.67);
        break;
      }
      case 'hydrangea':{
        const main=branch(0,-23,30,-33,height,3.5);
        const side=branch(-6,32,29,57,57,3.1);
        head(main,1,-.11);
        head(side,.79,.18);
        fan(main(.82),[[-1.82,78],[1.06,66]]);
        fan(main(.43),[[-1.97,60],[.7,59]]);
        fan(side(.83),[[1.89,65],[-1.85,54]]);
        foliage(side(.34),2.02,53,0,.8);
        break;
      }
      case 'tulip':{
        const tall=branch(0,-12,90,16,height,4);
        head(tall,1,.19);
        head(branch(-9,-28,56,-58,79,3),.72,-.45);
        foliage(tall(.22),.18,116);
        fan(place(0,0),[[-.31,93],[.55,74],[-.04,69]],5,.88);
        break;
      }
      case 'alyssum':{
        head(branch(0,-22,39,-12,height),1);
        for(const d of [-1,1]){
          for(let n=1;n<=3;n++){
            const stem=branch(d*n*5,d*n*19,31,d*n*26,67-n*15+sin(d*n*5)*8,1.4);
            head(stem,1-.072*n,d*.17*n);
            for(const u of [.17,.46,.68])fan(stem(u),[[d*1.25,28],[-d*.76,36]],1,.64);
          }
          fan(place(d*15,0),[[d*.45,34],[d*.92,46],[d*1.24,39]],1,.74);
        }
        head(branch(4,32,29,21,36),.88,.26);
        head(branch(-5,-17,15,-21,21),.7,-.17);
        break;
      }
      case 'pansy':{
        head(branch(0,8,61,-16,height),1,-.17);
        head(branch(10,50,33,54,59),.84,.32);
        head(branch(-9,-43,17,-68,35),.73,-.41);
        head(branch(3,39,60,24,97),.74,.38,'bud');
        fan(place(-7,0),[[-1.13,54],[-.36,64],[.42,76]]);
        fan(place(13,0),[[1.14,50],[.39,50],[-.56,42]]);
        break;
      }
      case 'fuchsia':{
        // Nodding lanterns hang from the tips of the arching branchlets.
        const cane=branch(0,-32,93,6,height,3.25);
        const low=branch(cane(.25),-32,67,-65,73,2.25);
        const high=branch(cane(.58),25,137,62,141,2.45);
        const spur=branch(cane(.72),-41,155,-53,154);
        head(branch(high(1),72,139,73,118,1.25),1,-.07);
        head(branch(low(1),-76,70,-74,54,1.35),.78,.13);
        head(branch(spur(1),-62,158,-63,138,1.35),.82,.07);
        head(branch(high(.45),25,110,23,96,1.28),.97,.15,'bud');
        for(const joint of [cane(.2),cane(.46),low(.58),high(.45),cane(.82)])
          fan(joint,[[-1.08,42],[1.42,38]],0,.66);
        foliage(high(.99),1.16,31,0,.78);
        foliage(spur(.9),-1.2,36,0,.71);
        fan(cane(1),[[-.65,31],[.91,41]],0,.68);
        break;
      }
      case 'muscari':{
        head(branch(0,4,71,-13,height),1,-.14);
        head(branch(7,27,38,43,84),.87,.27);
        head(branch(-9,-35,36,-51,58),.76,-.37);
        head(branch(15,10,51,19,43),.55,.05,'bud');
        for(const d of [-1,1]){
          blade(d*11,47*d,113,96*d,38+13*d,10);
          blade(d*8,15*d,105,60*d,63+9*d,7);
          blade(d*3,d,98,32*d,106+d*4,7);
          blade(d*4,61*d,62,66*d,11,9);
        }
        break;
      }
      case 'delphinium':{
        const spire=branch(0,-17,46,-4,height,3.2);
        head(spire,1,.06);
        head(branch(spire(.31),42,57,51,80),.7,.25);
        head(branch(spire(.23),-51,45,-59,61),.65,-.27);
        for(const u of [.19,.44,.73]){
          const w=72-u*44;
          fan(spire(u),[[-1.24,w],[1.05,w]]);
        }
        fan(place(0,0),[[-.43,54],[.29,61]]);
        break;
      }
      case 'daffodil':{
        const first=branch(0,21,93,-25,height,3.6);
        const second=branch(13,49,64,57,82,2.8);
        head(first,1,-.41);
        head(second,.84,.49);
        foliage(first(.92),-.05,35,1,.28);
        foliage(second(.91),.21,28,1,.28);
        blade(-7,-22,75,-57,117,12);
        blade(-4,-6,84,-2,104,13);
        blade(7,14,114,54,143,12);
        blade(11,24,71,88,65,11);
        blade(-14,-39,86,-90,71,11);
        break;
      }
      case 'peony':{
        const main=branch(0,-3,48,-29,height,3.6);
        const side=branch(4,48,27,63,62,3);
        const tip=branch(main(.44),35,67,61,135,2.45);
        head(main,1,-.11);
        head(side,.75,.29);
        head(tip,1.33,.36,'bud');
        foliage(main(.75),-1.42,63);
        foliage(main(.39),-.94,53);
        foliage(side(.78),1.72,56);
        foliage(tip(.45),.66,52);
        fan(place(0,0),[[-1.25,48],[.53,58]]);
        break;
      }
      case 'anemone':{
        // A whorl of bracts sits at the fork below each fine flower stalk.
        const stem=branch(0,-18,74,4,height,1.95);
        const right=branch(stem(.4),58,72,78,95,1.46);
        const left=branch(stem(.51),-59,87,-60,112,1.45);
        head(stem,1,.11);
        head(left,.81,-.26);
        head(right,.74,.34);
        head(branch(stem(.67),39,120,55,149,1.27),.85,.25,'bud');
        head(branch(left(.26),-76,83,-84,74,1.23),.84,-1.18,'bud');
        for(const point of [stem(.4),stem(.53),right(.58),left(.26)])
          fan(point,[[-1.6,21],[1.46,26]],8);
        fan(place(0,0),[[-1.1,62],[-.35,44],[.49,58],[.92,56]]);
        break;
      }
      case 'camellia':{
        const trunk=branch(0,18,39,9,56,4.8);
        const top=branch(trunk(1),13,102,43,height,3.65);
        const limb=branch(trunk(.7),-43,57,-64,78,2.86);
        head(top,1,.22);
        head(limb,.79,-.38);
        head(branch(top(.36),-26,107,-26,141,2.4),1.15,-.13,'bud');
        head(branch(trunk(.9),65,48,88,81,2.65),.88,.68,'bud');
        for(const [point,a] of [[trunk(.38),-1.09],[trunk(.48),1.34],[limb(.49),-.27],
          [limb(.81),-1.84],[top(.42),1.45],[top(.62),-.71],[top(.82),.81]]){
          foliage(point,a,54,0,.8);
        }
        break;
      }
      case 'poppy':{
        const first=branch(0,-6,79,-42,height,1.84);
        const next=branch(10,59,42,68,80,1.63);
        const hook=branch(4,21,114,43,151,1.56);
        head(first,1,-.23);
        head(next,.8,.45);
        head(branch(hook(1),68,212,79,172,1.44),.92,2.98,'bud');
        fan(place(-5,0),[[-1.02,73],[-.61,60],[-.13,83]],2,.69);
        fan(place(5,0),[[.47,69],[1.09,75],[.8,42]],2,.75);
        break;
      }
    }
    // Draw the foliage in front of the stalks, then open the crown before the side flowers.
    ctx.save();
    ctx.globalAlpha=.98;
    for(const {p,id,extent,tilt,flip} of shoots){
      if(id<6)leaf(ctx,id,...p,extent,tilt,flip);
      else sprig(ctx,id-3,...p,extent,tilt,flip);
    }
    ctx.restore();
    for(const {x,y,scale,tilt,kind,flip,main} of tips){
      const formation=progress(main?4:4.23,1);
      if(formation<1&&i!==10){
        const w=(main?20:14)*progress(main?.1:2,1.9)*(1-formation);
        if(w>1)leaf(ctx,i===0?0:1,x,y,w,tilt,.78);
      }
      if(!formation)continue;
      const opened=kind==='bud'?0:main?.68*progress(5,1)+.32*progress(6,1):progress(6,1);
      if(opened<.48)bud(ctx,i,x,y,scale*formation*(1-opened),tilt);
      if(!opened)continue;
      const radius=size*scale*opened;
      if(kind==='left'||kind==='right')sprig(ctx,Number(kind==='left'),x,y,radius,tilt);
      else bloom(ctx,i,pattern,x,y,radius,tilt,flip);
    }
  }
  // Keep celestial bodies on a uniform scale. Only the water and the foreground
  // ledge change depth when the phone is taller than the original artwork.
  function courtyard(ctx,h){
    const {width:w,height}=art.pool;
    const zoom=Math.max(1,Math.min(1.085,h/712));
    const sourceWidth=w/zoom,x=(w-sourceWidth)/2,sky=630*400/sourceWidth;
    const horizon=Math.min(h*.374,sky),edge=h*.766;
    ctx.drawImage(art.pool,x,0,sourceWidth,630,0,horizon-sky,400,sky);
    ctx.drawImage(art.pool,x,630,sourceWidth,635,0,horizon-.5,400,edge-horizon+.5);
    // Diffuse the caustics at depth, keeping clear tile lines by the near lip.
    const haze=ctx.createLinearGradient(0,horizon,0,edge);
    haze.addColorStop(0,'#f3c5e723');
    haze.addColorStop(.34,'#b7b3e350');
    haze.addColorStop(.73,'#a79dd64c');
    haze.addColorStop(1,'#cca6e420');
    ctx.fillStyle=haze;ctx.fillRect(0,horizon,400,edge-horizon);
    ctx.drawImage(art.pool,0,1265,w,height-1265,0,edge-.4,400,h-edge+.4);
    return {zoom,horizon,edge};
  }

  // Alternating left and right plantings. The rows below group the sites
  // into separate, uneven drifts on each bank. Measurements are distance
  // from the wall, depth over the lip, vine width, variety and lean.
  const drifts=[
    [19,8,70,0,-.18],  [14,8,62,2,-.28],
    [69,1,46,1,-.16],  [44,3,49,0,.19],
    [12,-7,62,2,.46],  [92,4,42,1,.19],
    [122,4,32,2,.28],  [51,10,47,1,-.26],
    [83,9,44,0,.41],   [72,-7,39,0,-.32],
    [43,12,48,1,-.36], [138,1,26,0,.34],
    [134,2,24,1,.11],  [101,6,33,2,-.19],
    [58,-9,52,2,-.26], [20,-9,55,1,.38],
    [98,4,29,1,-.41],  [151,3,18,1,.24],
    [145,1,17,0,.19],  [127,-1,22,2,.18],
    [5,17,36,1,.22],   [65,4,42,0,-.09],
    [116,-5,34,0,-.09],[31,18,38,2,.48]
  ];
  // Use the actual flowering tips from the same rose, lavender and camellia
  // vines that grow up the columns. Fade the cut into the foliage behind.
  function vineTip(id){
    const c=document.createElement('canvas');
    c.width=art.hedge.width/3;c.height=294;
    const g=c.getContext('2d');
    g.drawImage(art.hedge,-id*c.width,c.height-art.hedge.height);
    const fade=g.createLinearGradient(0,0,0,60);
    fade.addColorStop(0,'transparent');fade.addColorStop(1,'white');
    g.globalCompositeOperation='destination-in';
    g.fillStyle=fade;g.fillRect(0,0,c.width,c.height);
    return c;
  }
  function climbers(ctx,beds,{zoom,horizon}){
    if(beds.length<16)return;
    const kinds=[...new Set(beds.flatMap(({species})=>
      species==='pinkrose'?[0]:species==='sweetpea'?[1]:['lilybell','camellia'].includes(species)?[2]:[]))];
    if(!kinds.length)return;
    const width=art.hedge.width/3;
    for(const [n,[x,w,base]] of [[11,81,21],[333,38,8],[394,54,6],[104,32,7]].entries()){
      const amount=Math.min(1,(beds.length-15-n*2)/5);
      if(amount<=0)continue;
      const height=3*width*amount;
      ctx.save();
      ctx.translate(n===1||n===3?200+(x-200)*zoom:x,horizon+base);
      if(n===1||n===2)ctx.scale(-1,1);
      ctx.globalAlpha=n===0?.94:.75;
      ctx.drawImage(art.hedge,width*kinds[n%kinds.length],3*width-height,width,height,
        -w*.5,-3*w*amount,w,3*w*amount);
      ctx.restore();
    }
  }
  function shores(ctx,beds,layout){
    const near=[],targets=[],slots=drifts.map(()=>[]);
    for(const [index,plant] of beds.entries()){
      const i=ids.indexOf(plant.species);
      if(i>=0)slots[index%slots.length].push({i,index,plant});
    }
    if(!beds.length)return {near,targets};
    const {horizon,edge,zoom}=layout;
    const tips=[0,1,2].map(vineTip),patches=[];
    const accents=[1,0,4,4,5,4,2,5,4,4,1,3,3,0,5,4,5,5];
    climbers(ctx,beds,layout);
    for(const [j,group] of slots.entries()){
      if(!group.length)continue;
      const [d,depth,w,id,lean]=drifts[j],dir=j%2?-1:1;
      const x=dir===1?d:400-d;
      const u=(.5+(d-200)/zoom/400)*art.pool.width;
      // The bare ledge runs from (0,744) to (370,630) in pool.webp.
      const y=horizon+(edge-horizon)*114/635*Math.max(0,1-u/370)+depth;
      const {index,plant,i}=group.at(-1),scale=w/70;
      const sprigs=group.slice(-2).reverse().map(({i},n)=>accents[i]);
      const spike=[1,11,12].includes(i);
      const b={x,y,dir,scale,i,px:8+11*sin(j*1.74),py:i===10?-45:-12-9*(1+sin(j*2.29)),
        w:spike?32:i===6?25:18+3*cos(j*1.47),angle:.26*sin(j+1),pattern:petalPattern(plant,96)};
      targets.push({x,y:y-13*scale,scale,index});
      patches.push({b,tip:tips[id],sprigs,lean});
    }
    // Draw in depth order. A few clusters spill past the lip, while others
    // sit back from it. The submerged copy begins immediately at the leaves.
    for(const {b,tip,sprigs,lean} of patches.sort((a,b)=>a.b.y-b.b.y)){
      ctx.save();
      ctx.translate(b.x,b.y);ctx.scale(b.scale*b.dir,b.scale);
      const alpha=Math.min(1,.46+.61*b.scale);
      function cluster(){
        ctx.save();ctx.rotate(lean);
        ctx.drawImage(tip,-35,-83,70,86);
        ctx.restore();
        for(const [n,id] of sprigs.entries()){
          const size=n?42:57;
          ctx.drawImage(art.bank,id%3*384,Math.floor(id/3)*384,384,384,
            n?-47:18-size*.5,n?-48:-size*.84,size,size);
        }
      }
      ctx.save();ctx.transform(1,-.15,0,-.49,0,-6);
      ctx.globalAlpha=.37*alpha;cluster();
      ctx.restore();
      ctx.save();ctx.transform(1,-.14,0,.24,0,-3);
      glow(ctx,1,0,47,'rgba(36,30,64,'+(.69*alpha)+')');
      ctx.restore();
      ctx.globalAlpha=alpha;cluster();
      ctx.restore();
      if(b.scale>.68)near.push(b);
      else runner(ctx,b,0);
    }
    return {near,targets};
  }
  function runner(ctx,b,wind){
    ctx.save();
    ctx.translate(b.x,b.y);ctx.scale(b.scale*b.dir,b.scale);
    ctx.globalAlpha=Math.min(1,.39+.61*b.scale);
    const x=b.px-wind*b.py;
    if(b.py<-25)line(ctx,7,-13,9,b.py*.7,x,b.py,1.05,'#9b9968');
    bloom(ctx,b.i,b.pattern,x,b.py,b.w,b.angle+wind);
    ctx.restore();
  }
  function bankWind(ctx,banks,t){
    for(const [n,b] of banks.near.entries()){
      for(let i=0;i<8;i++){
        const dx=sin(i*29)*26+3*cos(t*1.5+i);
        const x=b.x+dx*b.scale*b.dir,y=b.y+(6+i*2.7+sin(t*2+i)-dx*.19)*b.scale;
        const r=(6+4*sin(i+t))*b.scale;
        oval(ctx,x,y,r,.68*b.scale,i%3?'#ffdcef38':'#68587524');
      }
      runner(ctx,b,sin(t*1.16+n*2.7)*.05+.034*cos(1.62*t+n));
    }
  }
  function jelly(ctx,x,y,r,t,dir,meeting){
    const beat=sin(t*2.14),drift=.13*sin(.61*t);
    ctx.save();
    ctx.translate(x+(1-meeting)*dir*r*.32*sin(t*.5),y+(1-meeting)*r*(.22*cos(.79*t)+.07*beat));
    ctx.rotate(dir*(.3+drift));
    ctx.scale(dir*r/22,r/22);
    glow(ctx,0,-1,37+3*beat,'#ffd8ff5e');
    // Filaments trail the swimming bell with a phase delay increasing toward
    // their tips. Highlights travel down the longest strands on each pulse.
    for(let n=-4;n<=4;n++){
      const base=n*4.4;
      const length=66+15*sin(n*8)-3*Math.abs(n);
      ctx.beginPath();
      ctx.moveTo(base,4);
      for(let j=1;j<=20;j++){
        const u=j/20,s=u*u;
        const X=base*(1-.6*u)-17*s+u*(6*sin(1.84*t-6*u+n*.52)+3*sin(12*u-t+n));
        const Y=3+length*u+1.5*u*sin(2.14*t-5*u);
        ctx.lineTo(X,Y);
      }
      ctx.strokeStyle=n%2?'#ffeaffae':'#ffbaf39e';
      ctx.lineWidth=n%3?.44:.68;
      ctx.stroke();
    }
    ctx.drawImage(art.jellies,-33.7,-14.3,65.2,97.8);
    ctx.globalCompositeOperation='screen';
    glow(ctx,0,-3,15+beat*3,'rgba(255,176,213,'+(.28+.2*beat)+')');
    for(let n=0;n<13;n++){
      const a=PI*n/12;
      const p=(t*.54+n*.37)%1;
      const u=p*p;
      glow(ctx,19*cos(a)*(1-.56*p)-19*u+4*p*sin(2*t-6*p+n),3+3*sin(a)+p*56,1.5-p,'#fff6ccbe');
    }
    ctx.restore();
  }
  function ripples(ctx,x,y,r,age){
    for(let n=0;n<3;n++){
      const a=age-.14*n;
      if(a<=0||a>=1)continue;
      ctx.save();
      ctx.globalAlpha*=(1-a)**1.2;
      const width=r*Math.sqrt(a);
      ctx.beginPath();
      ctx.ellipse(x,y,width,width*.24,0,0,turn);
      ctx.lineWidth=1.5;ctx.strokeStyle='#655e9e85';ctx.stroke();
      ctx.translate(0,-1);
      ctx.beginPath();ctx.ellipse(x,y-1,width,width*.24,0,.1,PI*1.75);
      ctx.lineWidth=1.15;ctx.strokeStyle='#fff5eb';ctx.stroke();
      ctx.restore();
    }
  }
  function water(ctx,{horizon,edge,zoom},t){
    // Intersecting travelling wave fronts, clipped to the pool's perspective.
    const depthRange=edge-horizon;
    const rim=horizon+depthRange*.2;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0,rim);ctx.lineTo(169,horizon+5);ctx.lineTo(231,horizon+5);
    ctx.lineTo(400,rim);ctx.lineTo(400,edge);ctx.lineTo(0,edge);
    ctx.closePath();ctx.clip();
    // Reflected arch lights break into moving, short highlights. Distant
    // wave fronts get closer together and narrower at the vanishing point.
    for(const [n,col] of [28,65,106,195,251,329,361].entries()){
      for(let j=0;j<29;j++){
        const d=(j+.5)/29;
        const phase=6*d+1.45*t+n*.67;
        const y=horizon+depthRange*d**1.56+2.2*d*sin(phase*1.4);
        const slope=sin(phase+j*2.84)+.54*sin(j*1.1-2*t);
        const x=200+(col-200)*zoom+(2+7*d)*slope+cos(phase)*2*d;
        const width=(2.2+7.4*d)*(1+.5*sin(phase*2));
        ctx.globalAlpha=(.06+.12*d)*(.6+.4*cos(phase*3));
        line(ctx,x-width,y,x,y+2*slope,x+width,y+slope,1.2+d,'#ffe6f2');
        line(ctx,x-width*.88,y+2,x,y+2+1.4*slope,x+width*.9,y+2,.85+d,'#755881');
      }
    }
    ctx.globalCompositeOperation='screen';
    for(let i=0;i<116;i++){
      const depth=(i+.5)/116;
      const y=horizon+depthRange*depth**1.5+1.3*sin(t*1.2+i*.48);
      const offset=sin(i*13+t*1.2)*6+cos(i*.45-t*1.6)*4;
      const col=[26,63,132,200,283,347,382][i%7];
      const x=200+(col-200)*zoom+offset,amplitude=depth*1.4+.35;
      const length=(16+(1+sin(t*1.8+i))*22)*(.55+depth);
      ctx.globalAlpha=.04+.13*(1+cos(t*2-i*.49))*.5;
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
  // Work in plant coordinates, with the soil as origin. Only the flower,
  // leaves and glaze receive the moving reflections, never the empty space.
  function poolLight(g,t){
    g.save();
    g.globalCompositeOperation='source-atop';
    const beam=sin(.79*t)*27+sin(t*1.19)*14;
    const key=g.createLinearGradient(-118+beam,-167,93+beam,-42);
    key.addColorStop(0,'#fff6d800');
    key.addColorStop(.14,'#fff3d738');
    key.addColorStop(.37,'#ffeff00d');
    key.addColorStop(.61,'#ffe1f100');
    key.addColorStop(.86,'#ffe9cc2c');
    key.addColorStop(1,'#f4e2ff00');
    g.fillStyle=key;g.fillRect(-169,-250,338,246);
    // Soft caustic bands shift phase in step with the travelling pool highlights.
    for(let i=0;i<4;i++){
      const phase=t*1.45+i*2.1;
      const y=46-59*i+11*sin(phase*.7);
      g.save();
      g.translate(0,y);g.rotate(.24*cos(phase*.7));
      const sheen=g.createLinearGradient(0,-17,0,17);
      sheen.addColorStop(0,'#ffeefb00');
      sheen.addColorStop(.48,i%2?'#c6f3ff1b':'#fff4df34');
      sheen.addColorStop(1,'#ffeefb00');
      g.fillStyle=sheen;g.fillRect(-167,-17,334,34);
      g.restore();
    }
    for(const side of [-1,1]){
      const x=side*(32+9*sin(t*1.45+side)),y=45+11*cos(t+side);
      glow(g,x,y,19,'#fff8d55b');
      glow(g,x,y,6,'#fff6d466');
    }
    g.restore();
  }
  function mount(panel,dream,motion,showBed){
    const canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d');
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const plate=document.createElement('canvas');
    const subject=document.createElement('canvas'),fg=subject.getContext('2d');
    let ready=false,disposed=false,frame,last=-100,h,gesture,enabled,pattern,layout,banks,tool;
    // Keep the same wind and water phase as the UI remounts after tending a plant.
    const start=epoch??=performance.now(),waves=[];
    let finger,swept=false;
    function wave(x,y,radius){
      if(waves.length===8)waves.shift();
      waves.push({x,y,radius,at:performance.now()});
    }
    function resize(){
      const box=canvas.getBoundingClientRect();
      if(disposed||!ready||!box.width||!box.height)return;
      h=400*box.height/box.width;
      const density=Math.min(2.5,devicePixelRatio||1,1080/box.width);
      canvas.width=plate.width=Math.round(box.width*density);
      canvas.height=plate.height=Math.round(box.height*density);
      const scale=Math.min(1.14,h/710)*canvas.width/400;
      subject.width=Math.ceil(344*scale);
      subject.height=Math.ceil(366*scale);
      fg.scale(subject.width/344,subject.height/366);
      fg.translate(172,264);
      fg.lineCap='round';
      fg.imageSmoothingQuality='high';
      const back=plate.getContext('2d');
      for(const g of [ctx,back]){
        g.setTransform(canvas.width/400,0,0,canvas.height/h,0,0);
        g.lineCap='round';
        g.imageSmoothingQuality='medium';
      }
      layout=courtyard(back,h);
      banks=shores(back,dream.beds||[],layout);
      draw(performance.now());
    }
    function draw(now){
      if(!ready||disposed||!h)return;
      const t=enabled?(now-start)/1000:0;
      ctx.drawImage(plate,0,0,400,h);
      water(ctx,layout,t);
      bankWind(ctx,banks,t);
      if(enabled){
        const cycle=t%5.8;
        const x=200+sin(7*Math.floor(t/5.8)+1)*129;
        if(cycle<2){
          ctx.globalAlpha=.48;
          ripples(ctx,x,h*.57,41,cycle/1.52);
          ctx.globalAlpha=1;
        }
      }
      while(waves.length&&now-waves[0].at>1600)waves.shift();
      for(const w of waves)ripples(ctx,w.x,w.y,w.radius,(now-w.at)/1200);
      for(let i=0;i<6;i++){
        let x=32+(i*137)%339+17*cos(t*.21+i);
        let y=h*(.47+.25*((i*43)%100)/100)+3*sin(t*.4+i);
        // A passing crest nudges floating petals in the direction of travel.
        for(const w of waves){
          const dx=x-w.x,dy=4*(y-w.y),d=Math.hypot(dx,dy);
          if(!d||d>=w.radius)continue;
          const age=(now-w.at)/1200-(d/w.radius)**2;
          if(age>0){
            const push=14*(1-d/w.radius)*sin(12*age)*Math.exp(-3.3*age);
            x+=dx/d*push;y+=dy/d*push*.5;
          }
        }
        oval(ctx,x-1,y+1.7,4.2,.9,'#86597a52');
        petal(ctx,x,y,.25*sin(t*.57+i*2),.47+.15*(i%3));
      }
      const since=gesture?(now-gesture.at)/1000:10;
      const kind=gesture?.type;
      const watching=kind==='watch'&&since<4;
      const pulse=watching?sin(since*PI/4)**2:0;
      const kick=kind==='jelly'&&since<2?sin(PI*since/2)*Math.exp(-1.3*since):0;
      const left=gesture?.far?0:kick,right=kick-left;
      jelly(ctx,110+pulse*74+22*left,(.12+.06*pulse)*h-32*left,23,t,1,pulse);
      jelly(ctx,300-pulse*83-18*right,(.265-.085*pulse)*h-24*right,13.5,t+1.9,-1,pulse);
      if((dream.invite||dream.touchedAt>Date.now()-120000)&&!watching)glow(ctx,110,.12*h,32,'#fff0af61');
      if(kind==='jelly'&&since<1.5){
        const x=gesture.far?300-18*right:110+22*left,y=h*(gesture.far?.265:.12)-32*left-24*right;
        glow(ctx,x,y,28+since*20,'rgba(255,226,241,'+(.55-since*.36)+')');
        for(let j=0;j<8;j++){
          const r=since*30+12;
          glow(ctx,x+r*cos(j*.78),y+r*sin(j*.78)-since*14,4,'rgba(255,244,190,'+(1-since/1.5)+')');
        }
      }
      if(watching){
        if(pulse>.91)glow(ctx,204,h*.18,45,'rgba(255,240,206,'+(pulse-.91)*7+')');
        ripples(ctx,182,h*.486,138,(since%2)/1.6);
        ripples(ctx,222,h*.48,117,((since+.33)%2)/1.6);
      }
      const s=Math.min(1.14,h/710),base=h*.822;
      ctx.save();
      ctx.translate(200,base);ctx.scale(s,s);
      ctx.save();
      ctx.scale(1,.2);
      const shadow=ctx.createRadialGradient(1,-21,14,3,-19,83);
      shadow.addColorStop(0,'#3623449c');
      shadow.addColorStop(.55,'#5035515c');
      shadow.addColorStop(1,'#633e6400');
      oval(ctx,3,-19,85,85,shadow);
      ctx.restore();
      ctx.translate(0,-96);
      fg.clearRect(-172,-264,344,366);
      fg.drawImage(art.pot,-62.5,-19,125,116);
      if(dream.active){
        const sway=since<2?.085*sin(since*9)*Math.exp(-since*1.8):0;
        const open=gesture?.grow?1-(1-Math.min(1,since))**3:1;
        paintPlant(fg,dream.active,t,sway,open,pattern);
      }
      poolLight(fg,t);
      ctx.drawImage(subject,-172,-264,344,366);
      if(dream.active?.days.length>=6){
        const p=t%14/4;
        if(p>0&&p<1)petal(ctx,-74-36*p+10*sin(p*9),-149+220*p*p,p*6,.85);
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
      if(!h||swept||!banks.targets.length)return;
      const r=canvas.getBoundingClientRect(),x=(event.clientX-r.left)*400/r.width,y=(event.clientY-r.top)*h/r.height;
      let closest,distance=Infinity;
      for(const bed of banks.targets){
        const d=Math.hypot(x-bed.x,y-bed.y);
        if(d<distance&&d<Math.max(15,40*bed.scale)){closest=bed;distance=d;}
      }
      if(closest)showBed(closest.index);
    });
    // A tap on the bank opens its story. A water stroke can cross it safely.
    function disturb(event){
      const down=event.type==='pointerdown';
      if(!event.isPrimary||!down&&event.pointerId!==finger?.id)return;
      if(down){finger=undefined;swept=false;}
      if(!h||!enabled)return;
      const r=canvas.getBoundingClientRect();
      const x=(event.clientX-r.left)*400/r.width,y=(event.clientY-r.top)*h/r.height;
      if(!down){
        if(Math.hypot(x-finger.x,y-finger.y)<14)return;
        swept=true;
      }
      if(y<layout.horizon+.001*(layout.edge-layout.horizon)*Math.abs(x-200)||y>layout.edge)return;
      if(down)canvas.setPointerCapture(event.pointerId);
      finger={id:event.pointerId,x,y};
      wave(x,y,down?96:50);
    }
    canvas.addEventListener('pointerdown',disturb);
    canvas.addEventListener('pointermove',disturb);
    canvas.addEventListener('lostpointercapture',()=>{finger=undefined;});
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
        if(h&&(type==='jelly'||type==='archive'))wave(far?304:103,h*.49,96);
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
