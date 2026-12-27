// Scene coordinates are 400 units wide. The pool is a static plate. Branch joints,
// ripples, drifting petals, pulse bells and trailing filaments are drawn separately.
function createDreamScene(plants){
  const {ids,paired}=plants;
  const {PI,sin,cos}=Math,turn=PI*2;
  const art={};
  let epoch;
  const loading=new Map();
  const base=['pool','pot','hedge','leaves','heads0','heads1','heads2','bank','sprigs','jellies','cane',
    'foliage0','foliage1','foliage2'];
  async function decode(key){
    const img=new Image();
    img.src='frontend/garden/'+key+'.webp';
    await img.decode();
    art[key]=key==='cane'?roseJoints(img):key.startsWith('petals')?moonlitPetals(img,key):
      key.startsWith('heads')||key.startsWith('foliage')||key==='leaves'||key==='sprigs'?backlight(img,key):img;
  }
  function load(plant){
    const keys=base.slice();
    const i=ids.indexOf(plant?.species);
    if(i>0&&plant.days.length>=6){
      keys.push('petals'+Math.floor(i/6));
      if(i===16)keys.push('petals0'); // Second, side-facing camellia.
    }
    return Promise.all(keys.map(key=>{
      if(!loading.has(key))loading.set(key,decode(key).catch(error=>{loading.delete(key);throw error;}));
      return loading.get(key);
    }));
  }
  // Match the rose's warm rim and cool reflected light. Retain the darker
  // folds behind the lit petal edges, particularly on pale and blue blooms.
  function moonlitPetals(image,key){
    const canvas=document.createElement('canvas');
    const w=canvas.width=image.width,h=canvas.height=image.height,side=w/3;
    const g=canvas.getContext('2d');
    g.drawImage(image,0,0);
    const pixels=g.getImageData(0,0,w,h),data=pixels.data;
    const offset=Number(key.at(-1))*6;
    for(let y=0;y<h;y++){
      for(let x=0;x<w;x++){
        const p=(y*w+x)*4;
        if(!data[p+3])continue;
        const i=offset+(y>=side?3:0)+Math.floor(x/side);
        const r=data[p],green=data[p+1],b=data[p+2];
        const l=.26*r+.61*green+.13*b;
        const cold=b>r+6;
        const light=1-(.36*(x%side)+.64*(y%side))/side;
        const bright=Math.min(1,Math.max(0,(l-118)/103));
        const rim=light*bright;
        const chroma=(i===17?.025:cold?.14:.095);
        const ambient=(i===9||i===11)?.13:.055;
        const base=l+(l-189)*.12+ambient*(235-l);
        data[p]=base+(r-l)*(1+chroma)+rim*(cold?15:32);
        data[p+1]=base+(green-l)*(1+chroma)+rim*9;
        data[p+2]=base+(b-l)*(1+chroma)+rim*18+(1-bright)*6;
      }
    }
    g.putImageData(pixels,0,0);
    return canvas;
  }
  // Light each tile once, in its own coordinate system. Thin petals transmit
  // more light near the upper lip. Leaves receive a cooler bounce from the pool.
  function backlight(image,key){
    const tile=document.createElement('canvas');
    const w=tile.width=image.width,h=tile.height=image.height;
    const g=tile.getContext('2d');
    g.drawImage(image,0,0);
    const pixels=g.getImageData(0,0,w,h),rgba=pixels.data;
    const foliage=key.startsWith('foliage');
    const side=w/3;
    for(let y=0;y<h;y++){
      const petals=!foliage&&key!=='leaves'&&(key!=='sprigs'||y<side);
      const lift=1-(y%side)/side;
      const cosmos=key==='foliage0'&&y>=side;
      const alyssum=key==='foliage1'&&y<side;
      const poppy=key==='foliage2'&&y>=side;
      for(let x=0;x<w;x++){
        const k=4*(y*w+x);
        if(!rgba[k+3])continue;
        const r=rgba[k],green=rgba[k+1],b=rgba[k+2];
        const l=.26*r+.61*green+.13*b;
        const rose=y<320&&(key==='sprigs'||key==='heads0'&&x<320);
        const light=petals?(.08+.21*lift)*Math.min(1,(260-l)/60):.025+.08*lift;
        const chroma=petals?.19:.035;
        // Preserve the colour in thread-like leaflets when downsampling,
        // and soften the white edge of the hairy poppy against the water.
        const fine=cosmos&&x<side||alyssum&&x>=side*2;
        const downy=poppy&&x>=side*2;
        if(fine)rgba[k+3]*=2-rgba[k+3]/255;
        if(downy)rgba[k+3]*=Math.min(1,Math.max(0,(231-l)/65));
        const shade=key==='leaves'&&(x<320)?.86:fine?.74:downy?.83:1;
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
  // Close-up tiles are measured at the calyx, independent of the small bank flowers.
  const closeBase=[
    [.481,.885],[.059,.841],[.476,.872],[.539,.874],[.542,.889],[.454,.944],
    [.503,.891],[.484,.91],[.514,.906],[.509,.843],[.494,.059],[.495,.955],
    [.519,.958],[.613,.929],[.494,.885],[.53,.909],[.483,.893],[.501,.856]
  ];
  const habit={
    // Main blossom size, stem height above soil, calyx width, wind response.
    pinkrose:[99,120,0,.79],lilybell:[96,94,0,1],sweetpea:[74,154,12,1.26],
    cosmos:[76,149,12,1.3],ranunculus:[91,112,16,.94],forgetmenot:[54,110,0,1.2],
    hydrangea:[117,94,0,.64],tulip:[91,124,0,.88],alyssum:[65,68,0,1],
    pansy:[75,92,14,1.12],fuchsia:[72,166,0,1.1],muscari:[72,112,0,1.04],
    delphinium:[100,119,0,1.1],daffodil:[79,131,0,1],peony:[113,107,20,.76],
    anemone:[76,146,10,1.21],camellia:[90,128,16,.6],poppy:[90,133,0,1.45]
  };
  function tile(ctx,atlas,index,pivot,x,y,size,angle,flip=1){
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.scale(flip,1);
    const side=atlas.width===atlas.height?atlas.width:atlas.width/3;
    ctx.drawImage(atlas,index%3*side,Math.floor(index%6/3)*side,side,side,
      -size*pivot[0],-size*pivot[1],size,size);
    ctx.restore();
  }
  function leaf(ctx,index,...args){tile(ctx,art.leaves,index,leafBase[index],...args);}
  // The first slot is the cup beneath a single bloom. Each other slot is
  // that species' own botanical cutting, pivoted at the foot of the petiole.
  function cutting(ctx,index,...args){
    tile(ctx,art['foliage'+Math.floor(index/6)],index,[.5,.96],...args);
  }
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
  function petalPattern(plant,close=true){
    if(plant&&plant.days.length>=6&&paired(plant))return portrait(plant,close?320:96,close);
  }
  // Rebuild the same markings from saved care days. Never persist a bitmap.
  function portrait(plant,size,close=true){
    const i=ids.indexOf(plant.species);
    if(i<0)return;
    const tile=document.createElement('canvas');
    tile.width=tile.height=size;
    tile.setAttribute('aria-hidden','true');
    const g=tile.getContext('2d');
    g.scale(size/320,size/320);
    const atlas=art[(i&&close?'petals':'heads')+Math.floor(i/6)];
    g.drawImage(atlas,i%3*320,Math.floor(i%6/3)*320,320,320,0,0,320,320);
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
    load(plant).then(()=>{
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
    cutting(ctx,0,0,1,cluster?10:15,0,1.33);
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
  // A little of the real soil in front of each stem hides the cut at its foot.
  function soil(ctx,rise,spread){
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-22*spread,3*rise);
    for(const [x,y] of [[-18,-1.5],[-14,-1.9],[-9,-.7],[-6,-1.8],[-3,-1.1],[.6,-2.2],
      [3,-.6],[7,-1.7],[11,-.8],[14,-1.9],[18,-1.3],[22,3],[22,7],[-22,7]])ctx.lineTo(x*spread,y*rise);
    ctx.clip();
    ctx.drawImage(art.pot,-62.5,-19,125,116);
    ctx.restore();
    ctx.save();
    ctx.scale(spread,rise*.23);
    const shade=ctx.createRadialGradient(1,0,1,2,0,22);
    shade.addColorStop(0,'#231019a3');shade.addColorStop(.53,'#29171c6e');shade.addColorStop(1,'#361c1b00');
    oval(ctx,2,0,22,22,shade);
    ctx.restore();
    for(const [x,y,r] of [[-12,-.7,1.32],[-7,.3,1.12],[-5,-.3,.84],[-2.9,-1.4,1.74],[.8,-.8,1.92],
      [3.5,.3,.89],[7,-.43,1.17],[11,-1.34,1.21]]){
      oval(ctx,x*spread,y*rise,r*rise,r*rise*.73,'#392524');
      oval(ctx,(x-.1)*spread,(y-.41)*rise,r*rise*.87,r*rise*.47,'#604136');
      oval(ctx,(x-.4)*spread,(y-.62)*rise,r*rise*.49,r*rise*.22,'#ac8273');
    }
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
    const [size,height,cup,flex]=habit[plant.species];
    const stage=days-1+opening;
    const progress=(start,duration)=>Math.max(0,Math.min(1,(stage-start)/duration));
    const growth=[0,.14,.29,.48,.72,.87,.96,1];
    const rise=growth[days-1]+(growth[days]-growth[days-1])*opening;
    const spread=rise*(.56+.44*rise);
    const gust=(sin(t*1.16)*.021+sin(t*.53)*.018)*flex+sway;
    const bulb=[1,7,11,13].includes(i);
    const woody=i===6||i===10||i===16;
    const bark=i===16?['#5e3f35','#91684b','#9b8f53']:
      i===10?['#6b3f3b','#ad645e','#b58a65']:
      i===14?['#865047','#8d8255','#96a04e']:
      bulb?['#455742','#6a8850','#a7b76f']:
      woody?['#594332','#817447','#93a55a']:['#515331','#788842','#a2ab58'];
    const shoots=[],tips=[];
    // Coordinates describe the mature plant, with y measured upwards from the soil.
    // Sway increases with height and lags towards the ends of spreading branches.
    function place(x,y){
      const h=y*rise;
      const bend=gust+.009*flex*sin(t*1.5-x*.019-h*.009);
      return [x*spread+bend*h*h/143,-h+x*spread*gust*.36];
    }
    function node([x,y],r,angle){
      ctx.save();
      ctx.translate(x,y);
      ctx.rotate(angle*.58);
      const neck=ctx.createLinearGradient(-r,0,r,0);
      neck.addColorStop(0,bark[1]);neck.addColorStop(.38,'#b8a56b');
      neck.addColorStop(.67,bark[1]);neck.addColorStop(1,bark[0]);
      oval(ctx,0,0,r,r*1.28,neck);
      line(ctx,-r*.88,-r*.16,0,r*.35,r*.92,-r*.44,r*.27,'#4e292888');
      line(ctx,-r*.8,-r*.39,-r*.32,-r*.11,r*.29,-r*.4,r*.19,'#ffe4acb3');
      ctx.restore();
    }
    // A cubic shoot departs at the branch angle, then turns to meet its
    // blossom. Both daughter shoots and petioles sample this same centreline.
    function branch(origin,cx,cy,x,y,width,neck){
      const basal=typeof origin==='number';
      const start=basal?place(origin,0):origin;
      const length=basal&&!origin?1:progress(basal?1.3:1.8,2.6);
      const extend=([a,b])=>[start[0]+(a-start[0])*length,start[1]+(b-start[1])*length];
      const [mx,my]=extend(place(cx,cy)),end=extend(place(x,y));
      const dx=end[0]-start[0],dy=end[1]-start[1],span=Math.hypot(dx,dy);
      if(!span)return ()=>start;
      const handle=Math.min(span*.38,36*rise);
      const heading=neck+gust*.92;
      const a=[(start[0]+2*mx)/3,(start[1]+2*my)/3];
      const b=[end[0]-handle*sin(heading),end[1]+handle*cos(heading)];
      const girth=(width+(woody?.42:.61))*(.58+.42*rise)*(.6+.4*length);
      const foot=girth*(basal?(woody?.78:.66):.6),tip=girth*(bulb?.49:.415);
      // The centreline and radius both vary gently between internodes. Sample
      // the local normal so the wood keeps its volume even around a hooked bud.
      const phase=.21*x+.09*y;
      const roughness=(woody?.19:bulb?.042:.10)*girth*Math.min(1,span/48);
      const at=u=>{
        const v=1-u;
        const kink=roughness*4*u*v*sin(u*span*.119+phase);
        return [v**3*start[0]+3*v*v*u*a[0]+3*v*u*u*b[0]+u**3*end[0]-kink*dy/span,
                v**3*start[1]+3*v*v*u*a[1]+3*v*u*u*b[1]+u**3*end[1]+kink*dx/span];
      };
      const segments=6+Math.ceil(span/5);
      const rings=[];
      const lit=dy-.32*dx<0?1:-1;
      for(let k=0;k<=segments;k++){
        const u=k/segments;
        const [x,y]=at(u),[x0,y0]=at(u-.012),[x1,y1]=at(u+.012);
        const twist=sin(phase+u*span*.21);
        const swell=(1-u)*foot+u*tip+girth*.12*Math.exp(-18*u);
        const radius=swell+roughness*.29*twist;
        const d=radius*lit/(Math.hypot(x1-x0,y1-y0)||1);
        rings.push({x,y,a:(y1-y0)*d,b:(x0-x1)*d,twist});
      }
      // Longitudinal fibres catch broken pools of pink and amber light. A
      // transparent penumbra turns away from the light on the opposite side.
      function band(from,to,drape,...colors){
        const paint=ctx.createLinearGradient(...start,...end);
        colors.forEach((ink,j)=>paint.addColorStop(j/(colors.length-1),ink));
        ctx.beginPath();
        for(const {x,y,a,b,twist} of rings){
          const at=from+twist*drape;
          ctx.lineTo(x+a*at,y+b*at);
        }
        for(let j=segments;j>=0;j--){
          const {x,y,a,b,twist}=rings[j];
          const at=to+twist*drape*.4;
          ctx.lineTo(x+a*at,y+b*at);
        }
        ctx.closePath();ctx.fillStyle=paint;ctx.fill();
      }
      band(-1,1,0,basal?bark[0]:bark[1],bark[1],bark[2],bark[1],bark[2],bark[2],bark[1]);
      band(-1,-.18,.04,'#281a27a6','#49293466','#371c24a2','#291b2d43','#6142358c');
      band(-.02,.76,.16,'#e59d3b22','#ffde9e93','#f4d4882e','#ffe8c698','#fafa9e19','#fff2a772');
      band(.72,1,.085,'#fcd9ae1c','#ffd3cde3','#ffe59a95','#ffe8d3ed','#fff7d967');
      if(girth>3.1){
        band(.02,.23,.2,'#623c2966','#76493216','#59332588','#71402220','#64282949');
        band(.26,.44,.14,'#f6dc8837','#fff6d8b9','#ffea9700','#fff0cba9','#fee49e21');
        band(-.83,-.59,.08,'#ee96a33d','#efa2a507','#ffdbce77','#ffaeac24');
      }
      if(!basal&&length>.3)node(start,girth*.73,Math.atan2(a[0]-start[0],start[1]-a[1]));
      return at;
    }
    // At first the leaves are folded towards the stem. The blade opens and
    // turns independently of its petiole, which remains rooted at the node.
    function foliage(p,angle,w,narrow=1,petiole=0){
      const side=angle<0?-1:1;
      const fraction=progress((bulb?.41:1.04)+Math.max(0,-p[1])*.006,3.5);
      const extent=w*fraction;
      if(extent<2)return;
      const breeze=.046*flex*sin(t*1.37+p[0]*.06+p[1]*.019+angle);
      const tilt=angle*(.57+.43*fraction)+gust+breeze;
      const flip=side*narrow*(.57+.43*fraction);
      const reach=petiole*fraction;
      let [x,y]=p;
      if(reach>0){
        const mx=x+sin(tilt)*reach*.4,my=y-reach*.83;
        x+=sin(tilt)*reach;y-=(cos(tilt)+.35)*reach;
        const width=Math.min(2.55,extent*.042);
        line(ctx,...p,mx,my,x,y,width,bark[1]);
        line(ctx,p[0]-.2,p[1],mx-.2,my-.35,x,y-.4,width*.4,'#fce5aaa8');
        node(p,width*.91,tilt);
      }
      shoots.push({x,y,extent,tilt,flip});
    }
    function fan(p,shape){
      for(const blade of shape)foliage(p,...blade);
    }
    function head(stem,scale=1,angle=0,kind='open',flip=1){
      const [x,y]=stem(1);
      const tilt=angle+gust*.95+.024*sin(1.56*t+x*.05);
      const main=!tips.length;
      tips.push({x,y,scale,tilt,kind,flip,main,stem});
    }
    // On the rose the cane artwork has its own stem. For the other seedlings,
    // attach the first pair to the developing stem, or let the bulb send up blades.
    if(i===0&&stage<3){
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
        head(branch(0,-12,66,0,height,3.25,.17),1,-.15);
        head(branch(-8,-14,39,-23,66,2.7,-.33),.8,-.04,'open',-1);
        head(branch(9,12,39,31,59,2.65,.62),.66,.3);
        fan(place(-6,0),[[-.63,105,.83],[-.09,92,-.74],[-1.02,74,.9]]);
        fan(place(8,0),[[.38,76,.87],[1.01,91,.76],[.15,66,-.91]]);
        break;
      }
      case 'sweetpea':{
        // Climbing shoots kink towards the light and carry paired leaflets
        // and a curling terminal tendril on the same rachis.
        const vine=branch(0,-23,47,-16,81,3.28,.48);
        const leader=branch(vine(1),29,117,14,height,2.38,-.04);
        const low=branch(vine(.33),23,37,54,79,2.21,.18);
        head(leader,1,.21);
        head(branch(vine(.82),-69,91,-62,120,2.18,-.3),.82,-.33,'open',-1);
        head(low,.77,.2);
        foliage(vine(.29),-1.25,64,.78,8);
        foliage(low(.58),1.7,48,.79,6);
        foliage(vine(.57),1.03,55,-.72,8);
        foliage(vine(.89),-1.19,44,.71,6);
        foliage(leader(.32),1.35,51,.71,8);
        foliage(leader(.67),-1.22,62,-.72,8);
        break;
      }
      case 'cosmos':{
        const stalk=branch(0,3,89,-24,height,2.69,-.13);
        const east=branch(stalk(.38),43,83,70,113,2.28,.43);
        const west=branch(stalk(.16),-61,51,-82,90,2.17,-.31);
        head(stalk,1,-.11);
        head(east,.75,.4);
        head(west,.6,-.36);
        head(branch(stalk(.6),48,131,49,172,1.91,.03),.69,.15,'bud');
        fan(stalk(.14),[[-1.51,53,.84,7],[1.19,73,.89,7]]);
        fan(stalk(.4),[[-.95,58,.87,5],[.53,49,.74,6]]);
        foliage(east(.52),1.37,38,.79,5);
        foliage(west(.55),-1.09,43,.95,5);
        foliage(stalk(.65),.87,29,.59,4);
        break;
      }
      case 'ranunculus':{
        const stem=branch(0,27,62,28,height,3.75,.11);
        const left=branch(-9,-27,24,-57,64,3.14,-.37);
        head(stem,1,.13);
        head(left,.81,-.35);
        head(branch(8,56,18,74,51,2.67,.48),.66,.43);
        head(branch(-6,-28,86,-40,135,2.65,-.22),.96,-.13,'bud');
        foliage(left(.57),-1.7,43,.82,8);
        foliage(stem(.53),1.33,43,.91,9);
        foliage(stem(.7),-.91,34,.85,7);
        fan(place(-2,0),[[-1.23,50,.79,13],[-.42,64,.96,12],[.46,46,.71,9],[1.22,52,.85,11]]);
        break;
      }
      case 'forgetmenot':{
        const spray=branch(0,16,58,-17,height,2.65,-.35);
        head(spray,1,-.31);
        // Slender alternating side sprays turn outwards at the tips.
        for(const dir of [-1,1]){
          const twig=branch(spray(.23+dir*.06),39*dir,46,62*dir,72+dir*9,2.04,dir*.48);
          head(twig,1.07,dir*.41);
          head(branch(twig(.5),73*dir,57,84*dir,56,1.57,dir*1.25),.75,dir*.69);
          head(branch(twig(.67),43*dir,80,31*dir,85+dir*11,1.58,-dir*.08),.86,dir*.14);
          foliage(twig(.25),dir*1.63,46,.82);
          foliage(twig(.5),-dir*.35,33,.84);
          foliage(twig(.77),dir*1.08,26,.97);
        }
        head(branch(spray(.72),9,118,39,125,1.77,.69),.76,.65);
        foliage(spray(.49),-1.24,43,.9);
        foliage(spray(.61),.91,34,.8);
        fan(place(0,0),[[-1.18,45,.77],[-.6,54],[.35,44,.86],[1.03,51]]);
        break;
      }
      case 'hydrangea':{
        // A woody fork carries two tiers of broad opposite leaves.
        const main=branch(0,-27,58,-33,height,4.73,-.09);
        const side=branch(main(.15),41,14,57,57,4.17,.22);
        head(main,1,-.11);
        head(side,.79,.18);
        fan(main(.79),[[-1.78,81,.87,13],[.93,55,.68,10]]);
        fan(main(.33),[[-1.91,60,.68,14],[.86,44,.69,7]]);
        fan(side(.86),[[1.64,69,.88,11],[-2.25,49,.71,8]]);
        foliage(side(.44),2.12,42,.74,8);
        break;
      }
      case 'tulip':{
        const tall=branch(0,-8,89,16,height,5.14,.21);
        head(tall,1,.19);
        head(branch(-9,-23,39,-58,79,4.05,-.49),.72,-.45);
        foliage(tall(.26),.36,109,.96);
        fan(place(-3,0),[[-.31,98,.87],[.6,92,.9],[-.9,76,.79],[-.12,69,-.63]]);
        break;
      }
      case 'alyssum':{
        head(branch(0,-8,36,-12,height,2.68,-.05),1);
        // Fine, silver-leaved stems radiate from a low, spreading crown.
        for(const d of [-1,1]){
          for(let n=1;n<=3;n++){
            const stem=branch(d*n*5,d*n*18,26,d*n*26,67-n*15+sin(d*n*5)*8,2.23-.14*n,d*.21*n);
            head(stem,1-.072*n,d*.17*n);
            foliage(stem(.29),d*1.32,54-n*3,.97);
            foliage(stem(.57),-d*.62,52-n*3,.87);
          }
          fan(place(d*9,0),[[d*.33,56,.87],[d*.78,62,1.06],[d*1.33,72,.97]]);
        }
        head(branch(4,32,29,21,36,1.95,.27),.88,.26);
        head(branch(-5,-17,15,-21,21,1.72,-.19),.7,-.17);
        break;
      }
      case 'pansy':{
        head(branch(0,11,73,-16,height,2.94,-.18),1,-.17);
        head(branch(10,43,16,54,59,2.58,.29),.84,.32);
        head(branch(-9,-47,8,-68,35,2.34,-.47),.73,-.41);
        head(branch(3,38,66,24,97,2.34,.18),.74,.38,'bud');
        fan(place(-7,0),[[-1.14,46,.87,14],[-.56,56,.78,15],[.22,59,.94,13]]);
        fan(place(11,0),[[1.29,44,.79,12],[.77,49,.88,12],[-.74,35,.79,9]]);
        break;
      }
      case 'fuchsia':{
        // Nodding lanterns hang from the tips of the arching branchlets.
        const cane=branch(0,-23,44,-9,92,4.05,.17);
        const leader=branch(cane(1),14,128,6,height,3.27,.09);
        const low=branch(cane(.45),-48,72,-65,73,2.74,-1.3);
        const high=branch(cane(.98),19,144,62,141,3.04,1.65);
        const spur=branch(leader(.36),-27,161,-53,154,2.22,-1.66);
        head(branch(high(1),72,140,73,118,1.91,PI-.13),1,-.07);
        head(branch(low(1),-79,70,-74,54,1.96,PI-.19),.78,.13);
        head(branch(spur(1),-67,150,-63,138,1.95,PI-.08),.82,.07);
        head(branch(high(.45),25,110,23,96,1.83,PI+.14),.97,.15,'bud');
        fan(cane(.28),[[-1.27,45,.78,6],[1.69,57,.88,6]]);
        fan(cane(.79),[[-.74,48,.83,5],[1.7,41,.72,5]]);
        fan(low(.59),[[-1.64,39,.73,4],[-.68,32,.78,6]]);
        foliage(high(.44),.53,46,.74,4);
        foliage(high(.98),1.91,44,.83,5);
        foliage(spur(.92),-1.47,47,.74,5);
        foliage(spur(.43),-.67,34,.72,4);
        fan(leader(1),[[-.43,41,.85,4],[1.19,35,.7,5]]);
        break;
      }
      case 'muscari':{
        head(branch(0,4,71,-13,height,3.89,-.13),1,-.14);
        head(branch(7,22,46,43,84,3.28,.32),.87,.27);
        head(branch(-9,-28,26,-51,58,2.97,-.34),.76,-.37);
        head(branch(15,10,31,19,43,2.46,.14),.55,.05,'bud');
        fan(place(-3,0),[[-.15,114,.7],[-.82,88,.97]]);
        fan(place(5,0),[[.61,104,.87],[.27,84,-.92]]);
        break;
      }
      case 'delphinium':{
        const spire=branch(0,-14,61,-4,height,4.07,.06);
        head(spire,1,.06);
        head(branch(spire(.31),42,57,51,80,2.89,.24),.7,.25);
        head(branch(spire(.23),-51,45,-59,61,2.64,-.23),.65,-.27);
        foliage(spire(.76),1.11,44,.79,5);
        foliage(spire(.65),-1.09,52,.86,6);
        foliage(spire(.42),.95,63,.88,7);
        foliage(spire(.25),-1.33,69,.88,8);
        fan(place(-2,0),[[-.49,64,.9,7],[.49,49,.95,8],[1.27,67,.91,9]]);
        break;
      }
      case 'daffodil':{
        const first=branch(0,16,103,-25,height,4.42,-.89);
        const second=branch(13,32,69,57,82,3.71,.91);
        head(first,1,-.41);
        head(second,.84,.49);
        fan(place(-4,0),[[-.34,126,.68],[-.01,96,-.57],[-.83,106,.71]]);
        fan(place(5,0),[[.18,151,.65],[.44,113,-.61],[.88,94,.55]]);
        break;
      }
      case 'peony':{
        const main=branch(0,-6,58,-29,height,4.92,-.13);
        const side=branch(4,43,31,63,62,3.93,.31);
        const tip=branch(main(.44),35,67,61,135,3.22,.33);
        head(main,1,-.11);
        head(side,.75,.29);
        head(tip,1.33,.36,'bud');
        foliage(main(.77),-1.41,72,.86,13);
        foliage(main(.36),-1.14,61,.92,14);
        foliage(side(.74),1.74,61,.81,13);
        foliage(tip(.57),-.42,54,.77,8);
        foliage(tip(.34),1.09,45,.71,7);
        foliage(main(.19),1.32,56,-.79,12);
        break;
      }
      case 'anemone':{
        // A whorl of bracts sits at the fork below each fine flower stalk.
        const stem=branch(0,-18,74,4,height,2.88,.13);
        const right=branch(stem(.4),58,72,78,95,2.24,.34);
        const left=branch(stem(.51),-59,87,-60,112,2.19,-.16);
        head(stem,1,.11);
        head(left,.81,-.26);
        head(right,.74,.34);
        head(branch(stem(.67),39,120,55,149,1.93,.21),.85,.25,'bud');
        head(branch(left(.26),-76,83,-84,74,1.77,-1.47),.84,-1.18,'bud');
        for(const point of [stem(.4),stem(.53),right(.58),left(.26)])
          fan(point,[[-1.76,26,.77],[1.4,29,.8]]);
        fan(place(0,0),[[-1.14,59,.82,12],[-.35,44,.91,10],[.45,51,.79,11],[1.19,55,.85,13]]);
        break;
      }
      case 'camellia':{
        const trunk=branch(0,21,34,9,56,5.52,-.32);
        const top=branch(trunk(1),10,97,43,height,4.13,.21);
        const limb=branch(trunk(.7),-47,48,-64,78,3.66,-.41);
        const west=branch(top(.36),-31,109,-26,141,2.99,-.07);
        const east=branch(trunk(.9),65,48,88,81,2.84,.72);
        head(top,1,.22);
        head(limb,.79,-.38);
        head(west,1.15,-.13,'bud');
        head(east,.88,.68,'bud');
        foliage(limb(.52),-.44,44,.86,4);
        foliage(limb(.83),-1.85,54,.89,5);
        foliage(west(.74),-1.11,52,.78,6);
        foliage(top(.45),1.58,52,.78,5);
        foliage(top(.77),-.73,43,.74,5);
        foliage(top(.84),1.54,58,.79,6);
        foliage(west(.48),.17,33,.68,4);
        foliage(east(.8),1.99,46,.79,6);
        foliage(trunk(.49),1.37,51,-.8,7);
        foliage(trunk(.23),-1.26,41,.77,5);
        break;
      }
      case 'poppy':{
        const first=branch(0,-1,99,-42,height,2.89,-.38);
        const next=branch(10,58,36,68,80,2.56,.36);
        const hook=branch(4,14,102,43,151,2.26,.36);
        head(first,1,-.23);
        head(next,.8,.45);
        head(branch(hook(1),65,217,79,172,2.03,PI-.13),.92,2.98,'bud');
        fan(place(-4,0),[[-1.11,81,.75],[-.66,64,.85],[-.22,88,.83]]);
        fan(place(5,0),[[.31,71,.76],[1.09,87,.77],[.78,54,-.85]]);
        break;
      }
    }
    // The crown opens before the laterals. Hold the cup on the actual neck
    // as the blossom tips in the wind, so it never floats off its pedicel.
    for(const {x,y,extent,tilt,flip} of shoots)cutting(ctx,i,x,y,extent,tilt,flip);
    if(i!==0&&rise>0)soil(ctx,rise,spread);
    for(const {x,y,scale,tilt,kind,flip,main,stem} of tips){
      if(i!==0&&main&&!bulb&&stage<3){
        const w=22*progress(0,1.3)*(1-progress(2,1));
        for(const dir of [-1,1])leaf(ctx,1,...stem(.68),w,dir*(.49+rise)+gust,dir*.78);
      }
      const formation=progress(main?4:4.23,1);
      if(formation<1&&i!==10){
        const w=(main?20:14)*progress(main?.1:2,1.9)*(1-formation);
        if(w>1){
          if(i===0)leaf(ctx,0,x,y,w,tilt,.78);
          else cutting(ctx,i,x,y,w,tilt,.78);
        }
      }
      if(!formation)continue;
      const opened=kind==='bud'?0:main?.68*progress(5,1)+.32*progress(6,1):progress(6,1);
      if(opened<.48)bud(ctx,i,x,y,scale*formation*(1-opened),tilt);
      if(!opened)continue;
      const radius=size*scale*opened;
      if(cup){
        const [px,py]=stem(.95);
        const neck=Math.atan2(x-px,py-y);
        const width=cup*scale*opened;
        cutting(ctx,0,x-sin(neck)*width*.36,y+cos(neck)*width*.36,width*.79,neck,1.3);
      }
      if(kind==='left'||kind==='right')sprig(ctx,Number(kind==='left'),x,y,radius,tilt);
      else if(i===0)bloom(ctx,i,pattern,x,y,radius,tilt,flip);
      else{
        const side=i===16&&!main;
        const slot=side?0:i;
        const marked=pattern&&!side;
        const artboard=marked?pattern:art['petals'+Math.floor(slot/6)];
        tile(ctx,artboard,marked?0:slot,closeBase[slot],x,y,radius,tilt,flip);
      }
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
        w:spike?32:i===6?25:18+3*cos(j*1.47),angle:.26*sin(j+1),pattern:petalPattern(plant,false)};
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
        const i=ids.indexOf(dream.active?.species);
        if(i>0)cutting(ctx,i,-30-52*p+12*sin(p*8),-69+151*p*p,29,-.9+p*5);
        else leaf(ctx,0,-30-52*p+12*sin(p*8),-69+151*p*p,29,-.9+p*5);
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
    load(dream.active).then(()=>{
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
