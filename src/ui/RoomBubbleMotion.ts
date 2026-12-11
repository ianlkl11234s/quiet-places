import {seededRandom} from '../shared/math/seededRandom.ts';

export interface BubbleAnchor {
  id: string;
  x: number;
  y: number;
  scale: number;
  delay?: number;
}

export const ROOM_BUBBLE_SEED_KEY='quiet-places.room-bubbles.seed';

interface FlowWave {
  kx: number;
  ky: number;
  omega: number;
  phase: number;
  amplitude: number;
}

export interface BubbleBody extends BubbleAnchor {
  anchorX: number;
  anchorY: number;
  vx: number;
  vy: number;
  radius: number;
  maxSpeed: number;
  flowStrength: number;
  shape: number;
  shapeVelocity: number;
  shapeFrequency: number;
  shapePhase: number;
  angle: number;
  filmThickness: number;
  filmPhase: number;
  filmSpeed: number;
  arrivalState: 'settled'|'waiting'|'rising'|'capturing';
  arrivalElapsed: number;
  arrivalOpacity: number;
  arrivalDelay: number;
  arrivalOffsetX: number;
  arrivalOffsetY: number;
  terminalRiseSpeed: number;
  riseTimeConstant: number;
  captureFrequency: number;
}

export interface BubbleMotionModel {
  time: number;
  bodies: BubbleBody[];
  waves: FlowWave[];
}

export interface BubblePresentation {
  dx: number;
  dy: number;
  stretchX: number;
  stretchY: number;
  angle: number;
  opacity: number;
  arriving: boolean;
}

export interface BubblePointer {
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
  pressed: boolean;
}

const TAU=Math.PI*2;
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));

export function hashBubbleSeed(value:string):number {
  let hash=2166136261;
  for(let i=0;i<value.length;i++){hash^=value.charCodeAt(i);hash=Math.imul(hash,16777619);}
  return hash>>>0;
}

/** A small analytic curl field: smooth, deterministic and divergence-free by construction. */
export function createBubbleMotionModel(anchors:readonly BubbleAnchor[],seed:number):BubbleMotionModel {
  const random=seededRandom(seed);
  const waves=Array.from({length:4},()=>{
    const angle=random()*TAU;
    const spatial=TAU*(.7+random()*1.25);
    return {
      kx:Math.cos(angle)*spatial,
      ky:Math.sin(angle)*spatial,
      omega:(.075+random()*.11)*(random()>.5?1:-1),
      phase:random()*TAU,
      amplitude:(.55+random()*.35)/spatial,
    };
  });
  const bodies=anchors.map(anchor=>({
    ...anchor,
    x:anchor.x/100,
    y:anchor.y/100,
    anchorX:anchor.x/100,
    anchorY:anchor.y/100,
    vx:0,
    vy:0,
    radius:.047*anchor.scale,
    maxSpeed:.022+random()*.014,
    flowStrength:.014+random()*.01,
    shape:1,
    shapeVelocity:0,
    shapeFrequency:.52+random()*.48,
    shapePhase:random()*TAU,
    angle:random()*TAU,
    filmThickness:330+random()*310,
    filmPhase:random()*TAU,
    filmSpeed:.028+random()*.035,
    arrivalState:'settled' as const,
    arrivalElapsed:0,
    arrivalOpacity:.88,
    arrivalDelay:(anchor.delay??0)/1000+random()*.06,
    arrivalOffsetX:(random()-.5)*.15,
    arrivalOffsetY:.78+random()*.08,
    terminalRiseSpeed:.165+random()*.025,
    riseTimeConstant:.6+random()*.18,
    captureFrequency:1.7+random()*.25,
  }));
  return {time:0,bodies,waves};
}

export type BubbleArrivalOffsets=ReadonlyMap<string,{x?:number;y:number}>;

/** Starts beneath each anchor; quadratic drag shapes the rise before critical damping captures it. */
export function startBubbleArrival(model:BubbleMotionModel,offsets?:BubbleArrivalOffsets):void {
  for(const body of model.bodies){
    const offset=offsets?.get(body.id);
    body.arrivalState='waiting';body.arrivalElapsed=0;body.arrivalOpacity=0;
    body.x=body.anchorX+(offset?.x??body.arrivalOffsetX);
    body.y=body.anchorY+(offset?.y??body.arrivalOffsetY);
    body.vx=0;body.vy=-body.terminalRiseSpeed*.42;body.shape=1;body.shapeVelocity=0;
  }
}

export function settleBubbleArrival(model:BubbleMotionModel):void {
  for(const body of model.bodies){
    body.arrivalState='settled';body.arrivalElapsed=0;body.arrivalOpacity=.88;
    body.x=body.anchorX;body.y=body.anchorY;body.vx=0;body.vy=0;body.shape=1;body.shapeVelocity=0;
  }
}

function curlVelocity(model:BubbleMotionModel,x:number,y:number){
  let vx=0,vy=0;
  for(const wave of model.waves){
    const cosine=Math.cos(wave.kx*x+wave.ky*y+wave.omega*model.time+wave.phase);
    vx+=wave.amplitude*wave.ky*cosine;
    vy-=wave.amplitude*wave.kx*cosine;
  }
  return {x:vx/model.waves.length,y:vy/model.waves.length};
}

/** Fixed-step, damped motion. It is a UI approximation, not a fluid or soap-film solve. */
export function stepBubbleMotion(model:BubbleMotionModel,dt:number,pinned:ReadonlySet<string>=new Set(),pointer?:Readonly<BubblePointer>):void {
  const step=clamp(dt,0,1/30);
  if(step===0)return;
  model.time+=step;
  const accelerations=model.bodies.map(body=>{
    body.arrivalElapsed+=step;
    if(body.arrivalState==='waiting'){
      if(body.arrivalElapsed>=body.arrivalDelay){body.arrivalState='rising';body.arrivalElapsed=0;}
      return {x:0,y:0,contact:0};
    }
    if(body.arrivalState==='rising'){
      const flow=curlVelocity(model,body.x,body.y);
      const upwardSpeed=Math.max(0,-body.vy),ratio=upwardSpeed/body.terminalRiseSpeed;
      const upwardAcceleration=body.terminalRiseSpeed/body.riseTimeConstant*Math.max(0,1-ratio*ratio);
      return {x:flow.x*body.flowStrength*.7-body.vx*.82,y:-upwardAcceleration,contact:0};
    }
    if(body.arrivalState==='capturing'){
      const flow=curlVelocity(model,body.x,body.y),frequency=body.captureFrequency;
      return {
        x:(body.anchorX-body.x)*frequency*frequency-body.vx*2*frequency+flow.x*body.flowStrength*.12,
        y:(body.anchorY-body.y)*frequency*frequency-body.vy*2*frequency,
        contact:0,
      };
    }
    const held=pinned.has(body.id),flow=curlVelocity(model,body.x,body.y);
    const spring=held ? .72 : .065,damping=held ? 5.2 : .72,flowGain=held ? 0 : body.flowStrength;
    return {
      x:(body.anchorX-body.x)*spring+flow.x*flowGain-body.vx*damping,
      y:(body.anchorY-body.y)*spring+flow.y*flowGain-body.vy*damping-.00018,
      contact:0,
    };
  });

  if(pointer?.active)model.bodies.forEach((body,index)=>{
    if(pinned.has(body.id)||body.arrivalState==='waiting')return;
    const dx=body.x-pointer.x,dy=body.y-pointer.y,distance=Math.hypot(dx,dy)||.0001;
    const radius=body.radius+.15;
    if(distance>=radius)return;
    const influence=(1-distance/radius)**2;
    const arrivalGain=body.arrivalState==='settled'?1:.32;
    const pressure=influence*(pointer.pressed?.18:.1)*arrivalGain;
    accelerations[index].x+=dx/distance*pressure+pointer.vx*influence*.08;
    accelerations[index].y+=dy/distance*pressure+pointer.vy*influence*.08;
    accelerations[index].contact=Math.max(accelerations[index].contact,influence*.025);
  });

  for(let i=0;i<model.bodies.length;i++)for(let j=i+1;j<model.bodies.length;j++){
    const a=model.bodies[i],b=model.bodies[j];
    if(a.arrivalState==='waiting'||b.arrivalState==='waiting')continue;
    const dx=b.x-a.x,dy=b.y-a.y,distance=Math.hypot(dx,dy)||.0001;
    const overlap=a.radius+b.radius+.008-distance;
    if(overlap<=0)continue;
    const nx=dx/distance,ny=dy/distance,force=overlap*.72;
    accelerations[i].x-=nx*force;accelerations[i].y-=ny*force;
    accelerations[j].x+=nx*force;accelerations[j].y+=ny*force;
    accelerations[i].contact=Math.max(accelerations[i].contact,overlap);
    accelerations[j].contact=Math.max(accelerations[j].contact,overlap);
  }

  model.bodies.forEach((body,index)=>{
    const acceleration=accelerations[index];
    if(body.arrivalState==='waiting')return;
    const minX=.30+body.radius,maxX=.98-body.radius,minY=.035+body.radius,maxY=.96-body.radius;
    const settled=body.arrivalState==='settled';
    if(settled&&body.x<minX)acceleration.x+=(minX-body.x)*1.4;
    if(settled&&body.x>maxX)acceleration.x-=(body.x-maxX)*1.4;
    if(settled&&body.y<minY)acceleration.y+=(minY-body.y)*1.4;
    if(settled&&body.y>maxY)acceleration.y-=(body.y-maxY)*1.4;
    body.vx+=acceleration.x*step;body.vy+=acceleration.y*step;
    const speed=Math.hypot(body.vx,body.vy);
    const speedLimit=settled?body.maxSpeed:body.terminalRiseSpeed*1.08;
    if(speed>speedLimit){const factor=speedLimit/speed;body.vx*=factor;body.vy*=factor;}
    body.x+=body.vx*step;body.y+=body.vy*step;
    if(settled&&(body.x<minX||body.x>maxX)){body.x=clamp(body.x,minX,maxX);body.vx*=-.18;}
    if(settled&&(body.y<minY||body.y>maxY)){body.y=clamp(body.y,minY,maxY);body.vy*=-.18;}
    if(body.arrivalState==='rising'){
      const remaining=body.y-body.anchorY;
      const captureDistance=Math.max(.125,body.terminalRiseSpeed/body.captureFrequency*1.45);
      if(remaining<=captureDistance)body.arrivalState='capturing';
    }else if(body.arrivalState==='capturing'){
      if(body.y<body.anchorY){body.y=body.anchorY;body.vy=Math.max(0,body.vy);}
      if(Math.hypot(body.x-body.anchorX,body.y-body.anchorY)<.002&&Math.hypot(body.vx,body.vy)<.004){
        body.arrivalState='settled';body.x=body.anchorX;body.y=body.anchorY;body.vx=0;body.vy=0;
      }
    }
    if(body.arrivalState!=='settled')body.arrivalOpacity=.88*(1-Math.exp(-body.arrivalElapsed/.42));
    else body.arrivalOpacity=.88;
    const normalizedSpeed=Math.min(1,Math.hypot(body.vx,body.vy)/(settled?body.maxSpeed:body.terminalRiseSpeed));
    const mode=settled?Math.sin(model.time*body.shapeFrequency+body.shapePhase)*.012:0;
    const target=1+normalizedSpeed*.035+mode+Math.min(.025,acceleration.contact*.6);
    body.shapeVelocity+=(target-body.shape)*9.5*step-body.shapeVelocity*4.1*step;
    body.shape=clamp(body.shape+body.shapeVelocity*step,.955,1.065);
    if(speed>body.maxSpeed*.035){
      const targetAngle=Math.atan2(body.vy,body.vx),delta=Math.atan2(Math.sin(targetAngle-body.angle),Math.cos(targetAngle-body.angle));
      body.angle+=delta*(1-Math.exp(-2.2*step));
    }
  });
}

export function bubblePresentation(body:BubbleBody):BubblePresentation {
  const stretchX=Math.sqrt(body.shape),stretchY=1/stretchX;
  // A rising bubble broadens across its travel direction; settled drift keeps the existing flow-aligned response.
  const presentationAngle=body.angle+(body.arrivalState==='settled'?0:Math.PI/2);
  return {
    dx:(body.x-body.anchorX)*100,
    dy:(body.y-body.anchorY)*100,
    stretchX,
    stretchY,
    angle:presentationAngle*180/Math.PI,
    opacity:body.arrivalOpacity,
    arriving:body.arrivalState!=='settled',
  };
}

/** Three-wavelength thin-film approximation for a restrained UI colour lookup. */
export function thinFilmRgb(thicknessNm:number,cosIncident:number,ior=1.33):readonly [number,number,number] {
  const cosine=clamp(cosIncident,.04,1);
  const sinTransmitted=Math.sqrt(Math.max(0,1-cosine*cosine))/ior;
  const cosTransmitted=Math.sqrt(Math.max(0,1-sinTransmitted*sinTransmitted));
  const r0=((1-ior)/(1+ior))**2;
  const fresnel=r0+(1-r0)*(1-cosine)**5;
  const channel=(wavelength:number)=>{
    const phase=4*Math.PI*ior*thicknessNm*cosTransmitted/wavelength+Math.PI;
    const interference=.5+.5*Math.cos(phase);
    return clamp(fresnel+(1-fresnel)*interference*.72,0,1);
  };
  return [channel(650),channel(510),channel(475)];
}

function filmGradient(body:BubbleBody,time:number){
  const stops=[] as string[];
  for(let index=0;index<=8;index++){
    const angle=index/8*TAU;
    const thickness=body.filmThickness+42*Math.sin(angle*2+body.filmPhase+time*body.filmSpeed)+18*Math.sin(angle*5-body.filmPhase*.7-time*.019);
    const cosIncident=.22+.74*Math.abs(Math.cos(angle-body.filmPhase*.35));
    const [r,g,b]=thinFilmRgb(thickness,cosIncident);
    stops.push(`rgba(${Math.round(r*210+25)},${Math.round(g*210+25)},${Math.round(b*210+25)},.19) ${index*12.5}%`);
  }
  return `conic-gradient(from ${body.filmPhase}rad,${stops.join(',')})`;
}

export interface RoomBubbleMotionController {
  setAnchors(anchors:readonly BubbleAnchor[]):void;
  setReduced(reduced:boolean):void;
  startArrival():void;
  start():void;
  stop():void;
  dispose():void;
}

export function createRoomBubbleMotionController(root:HTMLElement,buttons:readonly HTMLButtonElement[],seed:number,reduced=false):RoomBubbleMotionController {
  const byId=new Map(buttons.map(button=>[button.dataset.place??'',button]));
  let model=createBubbleMotionModel([],seed),raf=0,last=0,accumulator=0,isRunning=false,isReduced=reduced,filmFrame=0;
  const pointer:BubblePointer={x:0,y:0,vx:0,vy:0,active:false,pressed:false};
  let pointerX=0,pointerY=0,pointerTime=0;
  let cachedRect={left:0,top:0,width:0,height:0};
  const refreshRect=()=>{const r=root.getBoundingClientRect();cachedRect={left:r.left,top:r.top,width:r.width,height:r.height};return cachedRect;};
  const onResize=()=>{if(isRunning)refreshRect();};
  window.addEventListener('resize',onResize,{passive:true});
  const updatePointer=(event:PointerEvent)=>{
    if(event.pointerType==='touch')return;
    const rect=cachedRect.width>0&&cachedRect.height>0?cachedRect:refreshRect();
    if(rect.width<=0||rect.height<=0)return;
    const now=performance.now(),x=(event.clientX-rect.left)/rect.width,y=(event.clientY-rect.top)/rect.height;
    if(pointer.active&&pointerTime){
      const elapsed=Math.max(.016,(now-pointerTime)/1000),rawX=clamp((x-pointerX)/elapsed,-.45,.45),rawY=clamp((y-pointerY)/elapsed,-.45,.45);
      pointer.vx+=(rawX-pointer.vx)*.32;pointer.vy+=(rawY-pointer.vy)*.32;
    }
    pointer.x=x;pointer.y=y;pointer.active=true;pointer.pressed=event.buttons===1;pointerX=x;pointerY=y;pointerTime=now;
  };
  const clearPointer=()=>{pointer.active=false;pointer.pressed=false;pointer.vx=0;pointer.vy=0;pointerTime=0;};
  root.addEventListener('pointermove',updatePointer,{passive:true});
  root.addEventListener('pointerdown',updatePointer,{passive:true});
  root.addEventListener('pointerup',updatePointer,{passive:true});
  root.addEventListener('pointerleave',clearPointer,{passive:true});
  root.addEventListener('pointercancel',clearPointer,{passive:true});
  const resetPresentation=()=>buttons.forEach(button=>{
    button.style.setProperty('--bubble-motion-x','0px');button.style.setProperty('--bubble-motion-y','0px');
    button.style.setProperty('--bubble-stretch-x','1');button.style.setProperty('--bubble-stretch-y','1');button.style.setProperty('--bubble-tilt','0deg');button.style.setProperty('--bubble-copy-tilt','0deg');
    button.style.setProperty('--bubble-opacity','.88');
  });
  const render=()=>{
    const rect=cachedRect.width>0&&cachedRect.height>0?cachedRect:refreshRect(),mobile=rect.width<=760;
    for(const body of model.bodies){
      const button=byId.get(body.id);if(!button)continue;
      const pose=bubblePresentation(body),mobileFactor=mobile&&!pose.arriving ? .16 : 1;
      button.style.setProperty('--bubble-motion-x',`${pose.dx/100*rect.width*mobileFactor}px`);
      button.style.setProperty('--bubble-motion-y',`${pose.dy/100*rect.height*mobileFactor}px`);
      button.style.setProperty('--bubble-stretch-x',String(pose.stretchX));button.style.setProperty('--bubble-stretch-y',String(pose.stretchY));button.style.setProperty('--bubble-tilt',`${pose.angle}deg`);button.style.setProperty('--bubble-copy-tilt',`${-pose.angle}deg`);
      button.style.setProperty('--bubble-opacity',String(pose.opacity));
      if(filmFrame%8===0)button.style.setProperty('--film-gradient',filmGradient(body,model.time));
    }
    filmFrame++;
  };
  const frame=(now:number)=>{
    raf=0;if(!isRunning||isReduced||document.hidden)return;
    if(last===0)last=now;
    accumulator+=Math.min((now-last)/1000,.05);last=now;
    const pinned=new Set(buttons.filter(button=>button.matches(':hover,:focus-visible')).map(button=>button.dataset.place??''));
    let steps=0;while(accumulator>=1/60&&steps<4){stepBubbleMotion(model,1/60,pinned,pointer);accumulator-=1/60;steps++;}
    render();raf=requestAnimationFrame(frame);
  };
  const controller:RoomBubbleMotionController={
    setAnchors(anchors){model=createBubbleMotionModel(anchors,seed);last=0;accumulator=0;filmFrame=0;refreshRect();resetPresentation();render();},
    setReduced(value){isReduced=value;if(value){controller.stop();settleBubbleArrival(model);render();}},
    startArrival(){
      refreshRect();
      if(isReduced){settleBubbleArrival(model);render();return;}
      const rootRect=cachedRect,offsets=new Map<string,{x:number;y:number}>();
      for(const body of model.bodies){
        const button=byId.get(body.id),rect=button?.getBoundingClientRect();
        const targetY=rect&&rootRect.height>0?(rect.top+rect.height/2-rootRect.top)/rootRect.height:body.anchorY;
        const riseDistance=Math.max(.1,Math.min(.34+body.arrivalOffsetY*.04,.955-targetY));
        offsets.set(body.id,{x:body.arrivalOffsetX,y:riseDistance});
      }
      startBubbleArrival(model,offsets);last=0;accumulator=0;render();controller.start();
    },
    start(){if(isRunning||isReduced)return;refreshRect();isRunning=true;last=0;raf=requestAnimationFrame(frame);},
    stop(){isRunning=false;if(raf)cancelAnimationFrame(raf);raf=0;last=0;accumulator=0;},
    dispose(){controller.stop();window.removeEventListener('resize',onResize);root.removeEventListener('pointermove',updatePointer);root.removeEventListener('pointerdown',updatePointer);root.removeEventListener('pointerup',updatePointer);root.removeEventListener('pointerleave',clearPointer);root.removeEventListener('pointercancel',clearPointer);resetPresentation();},
  };
  return controller;
}
