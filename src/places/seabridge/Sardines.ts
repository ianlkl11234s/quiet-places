import * as THREE from 'three';
import {seededRandom} from '../../shared/math/seededRandom.ts';
import {headingQuaternion,stepHeading,tailBeatFrequency,type HeadingParams,type TailBeatParams} from '../../shared/biology/locomotion/index.ts';
import {commitSardineMatrices,createSardineVisuals,setSardineEnvironment,setSardineMatrix,setSardineMotion} from '../../creatures/sardine/index.ts';
import {ROOF_H,STAIR,stairProfile} from './Layout.ts';

/**
 * Seabridge sardine schools: the scene's one impossible thing — two sardine
 * schools swimming through the open air around the footbridge, roaming the
 * frame and now and then chasing each other.
 *
 * Boids (separation/alignment/cohesion) + a slow roaming goal per school + a
 * chase/flee episode state machine. Fixed 12 Hz step with render interpolation,
 * seeded and driven only by the player's elapsed time, so it is reproducible and
 * pause-safe. Speeds and episode timing are art calibration; schooling in a
 * real sardine school is not simulated. Units: m, s; website Y-up.
 */

type Box={min:[number,number,number];max:[number,number,number]};
type Mode='cruise'|'chase'|'flee';
interface Fish {p:THREE.Vector3;previous:THREE.Vector3;v:THREE.Vector3;heading:THREE.Vector3;yaw:number;pitch:number;bank:number;bend:number;previousBend:number;
 orientation:THREE.Quaternion;previousOrientation:THREE.Quaternion;length:number;phase:number;previousPhase:number;speedBL:number;previousSpeedBL:number;wander:number;school:number;}
interface School {goal:THREE.Vector3;centroid:THREE.Vector3;velocity:THREE.Vector3;mode:Mode;modeUntil:number;burst:number;path:number[];route:THREE.Vector3[]|null;waypoint:number;nextRoute:number;}

const STEP=1/12,DEG=Math.PI/180,FORWARD=new THREE.Vector3(0,0,-1);
/** Open-air volume the schools roam (town side of the bank, around and over the bridge). */
export const SARDINE_BOUNDS={min:new THREE.Vector3(-9,.75,-12.8),max:new THREE.Vector3(10,6.8,7)};
// Agile clupeid turning: faster yaw and roll than the arcade fusiliers (art calibration).
const HEADING:HeadingParams={maxYawRate:120*DEG,yawTau:.35,maxPitch:25*DEG,maxPitchRate:40*DEG,pitchTau:.5,holdSpeed:0,trackSpeed:0,maxBank:8*DEG,maxBend:.06,yawRateScale:60*DEG,bankTau:.25};
const TAIL:TailBeatParams={f0:.8,k:.7,maxFrequency:6};
const CRUISE_BL=2,CHASE_BL=4.2,FLEE_BL=5;

/** Nosing-line height of the main stair at depth z (0 on the footpath, deck level past the top). */
function stairLine(z:number){
 const s=stairProfile();
 return z>=0?0:z>s.f1End?-z/STAIR.run*STAIR.rise:z>s.landingEnd?s.f1Top:z>s.f2End?s.f1Top+(s.landingEnd-z)/STAIR.run*STAIR.rise:STAIR.rise*(STAIR.flight1+STAIR.flight2);
}

/**
 * Invisible collision proxies for the fish only (no visible geometry changes):
 * treads, side panels, roof and columns of the covered stair, and the entrance
 * canopy — so a school can stream up the stair under the roof and pass beneath
 * the canopy. The sloped parts are stepped every 0.4 m and err on the solid side.
 */
export function sardineObstacles():Box[]{
 const s=stairProfile(),hw=STAIR.width/2,boxes:Box[]=[],step=.4;
 for(let z=0;z>s.deckLandingEnd;z-=step){
  const z1=Math.max(z-step,s.deckLandingEnd),lo=Math.min(stairLine(z),stairLine(z1)),hi=Math.max(stairLine(z),stairLine(z1));
  boxes.push({min:[-hw,0,z1],max:[hw,hi,z]});                                   // treads and the solid mass below
  for(const side of [-1,1])boxes.push({min:[side<0?-hw-.1:hw-.05,0,z1],max:[side<0?-hw+.05:hw+.1,hi+1.25,z]}); // side panels
  boxes.push({min:[-hw-.45,lo+ROOF_H-.05,z1],max:[hw+.45,hi+ROOF_H+.4,z]});       // roof
 }
 const columnZ=[.25,-2.7,s.f1End,s.landingEnd,s.landingEnd-2.55,s.f2End,s.deckLandingEnd];
 for(const z of columnZ)for(const side of [-1,1])boxes.push({min:[side*(hw+.14)-.1,0,z-.1],max:[side*(hw+.14)+.1,stairLine(z)+ROOF_H+.3,z+.1]});
 // Entrance canopy roof and its columns.
 boxes.push({min:[-hw-.45,ROOF_H+.1,-.3],max:[hw+.45,ROOF_H+.6,2.4]});
 for(const side of [-1,1])boxes.push({min:[side*(hw+.14)-.1,0,2.15],max:[side*(hw+.14)+.1,ROOF_H+.4,2.35]});
 // Landing legs under the mid landing.
 for(const side of [-1,1])boxes.push({min:[side*(hw-.2)-.17,0,s.landingEnd+.03],max:[side*(hw-.2)+.17,s.f1Top,s.landingEnd+.37]});
 return boxes;
}

/**
 * Fly-through routes (waypoints): low over the weeds, under the entrance canopy
 * and up or down the covered stair, leaving or entering through the open gap
 * between the side panels and the roof at the mid landing.
 */
export function sardineRoutes():THREE.Vector3[][]{
 const s=stairProfile(),mid=(s.f1End+s.landingEnd)/2,gapY=s.f1Top+1.8;
 const V=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z);
 const up=[V(3.2,1.05,3.0),V(0,1.45,1.6),V(0,stairLine(-2.5)+1.45,-2.5),V(0,s.f1Top+1.5,mid),V(-3.6,gapY-.2,mid)];
 const down=[V(3.6,gapY-.2,mid),V(0,s.f1Top+1.5,mid),V(0,stairLine(-2.5)+1.45,-2.5),V(0,1.45,1.2),V(-3.2,1.0,3.0),V(-6.5,1.1,1)];
 const sweep=[V(-7,1.0,.5),V(-3.4,.95,3.1),V(1.2,1.0,3.5),V(4.2,1.0,1.4),V(7.5,1.25,-2)];
 const sweepBack=sweep.map(v=>v.clone()).reverse();
 return [up,down,sweep,sweepBack];
}

export interface SardineSchools {root:THREE.Group;update(elapsed:number):void;setEnvironment(texture:THREE.Texture|null,intensity:number):void;getDebug():{time:number;chases:number;flythroughs:number;penetrations:number;fish:{p:number[];speedBL:number}[];modes:Mode[]};dispose():void;}

export function createSardineSchools(options:{seed:number;count?:number;avoid?:THREE.Vector3[]}):SardineSchools{
 const random=seededRandom(options.seed>>>0),count=options.count??400,obstacles=sardineObstacles(),routes=sardineRoutes(),avoid=options.avoid??[];
 const phases=new Float32Array(count),lengths=new Float32Array(count),fish:Fish[]=[];
 const schools:School[]=[0,1].map(()=>({goal:new THREE.Vector3(),centroid:new THREE.Vector3(),velocity:new THREE.Vector3(),mode:'cruise' as Mode,modeUntil:0,burst:0,route:null,waypoint:0,nextRoute:4+random()*10,
  // Per-axis roaming frequencies (rad/s) and phases: slow, non-repeating-looking loops.
  path:[.031+.012*random(),.043+.01*random(),.027+.012*random(),random()*6.28,random()*6.28,random()*6.28]}));
 for(let i=0;i<count;i++){
  const school=i<count/2?0:1,start=new THREE.Vector3(school?5:-5,3+random()*1.2,school?-2:1);
  const p=start.add(new THREE.Vector3((random()-.5)*2.4,(random()-.5)*1.2,(random()-.5)*2.4)),h=new THREE.Vector3(school?-1:1,0,(random()-.5)*.3).normalize();
  lengths[i]=.16+.05*random();phases[i]=random();
  const q=new THREE.Quaternion().setFromUnitVectors(FORWARD,h);
  fish.push({p,previous:p.clone(),v:h.clone().multiplyScalar(lengths[i]*CRUISE_BL),heading:h,yaw:Math.atan2(-h.x,-h.z),pitch:0,bank:0,bend:0,previousBend:0,orientation:q,previousOrientation:q.clone(),
   length:lengths[i],phase:phases[i],previousPhase:phases[i],speedBL:CRUISE_BL,previousSpeedBL:CRUISE_BL,wander:random()*6.28,school});
 }
 const visuals=createSardineVisuals(count,phases,lengths),root=new THREE.Group();root.name='seabridge-sardines';root.add(visuals.root);
 let simTime=0,accumulator=0,lastElapsed:number|undefined,chases=0,penetrations=0,flythroughs=0,disposed=false;
 let nextChase=12+exponential(random,14);
 const tmpM=new THREE.Matrix4(),tmpQ=new THREE.Quaternion(),tmpS=new THREE.Vector3(),tmpP=new THREE.Vector3();
 // Spatial hash grid for boids neighbor search: cell size 2.2 m > max 10 BL (2.1 m),
 // guaranteeing the exact same neighbor set as O(N^2) without per-step heap allocations.
 const CELL=2.2;
 const GX=Math.ceil((SARDINE_BOUNDS.max.x-SARDINE_BOUNDS.min.x)/CELL)+1;
 const GY=Math.ceil((SARDINE_BOUNDS.max.y-SARDINE_BOUNDS.min.y)/CELL)+1;
 const GZ=Math.ceil((SARDINE_BOUNDS.max.z-SARDINE_BOUNDS.min.z)/CELL)+1;
 const cellHead=new Int32Array(GX*GY*GZ),cellNext=new Int32Array(count);
 const px=new Float64Array(count),py=new Float64Array(count),pz=new Float64Array(count);
 const awayVec=new THREE.Vector3(),desired=new THREE.Vector3(),toGoal=new THREE.Vector3(),dv=new THREE.Vector3(),qVec=new THREE.Vector3(),targetV=new THREE.Vector3(),nextPos=new THREE.Vector3(),normalVec=new THREE.Vector3();
 const headingIn={yaw:0,pitch:0,yawRate:0,bank:0,bend:0};

 function roam(school:School,t:number,index:number){
  const [fx,fy,fz,px0,py0,pz0]=school.path;
  // Following a fly-through: advance when the school's centre reaches the waypoint.
  if(school.route){
   if(school.centroid.distanceTo(school.route[school.waypoint])<1.1&&++school.waypoint>=school.route.length){school.route=null;school.nextRoute=t+2+exponential(random,4);}
   if(school.route){school.goal.copy(school.route[school.waypoint]);return;}
  }
  if(t>=school.nextRoute){
   // Start from the waypoint nearest the school so it does not cross the bridge to begin.
   const others=schools.filter(o=>o!==school&&o.route).map(o=>o.route);
   const free=routes.filter(r=>!others.includes(r)),pick=free[Math.floor(random()*free.length)];let best=0;
   for(let k=0;k<pick.length-1;k++)if(pick[k].distanceTo(school.centroid)<pick[best].distanceTo(school.centroid))best=k;
   school.route=pick;school.waypoint=best===0?0:Math.max(0,best-0);flythroughs++;school.goal.copy(pick[school.waypoint]);return;
  }
  // Low roaming band (y 0.9..3.0) mostly in front of the standpoints, with room behind the bridge.
  school.goal.set(.5+5.5*Math.sin(fx*t+px0)+(index?1:-1),1.95+1.05*Math.sin(fy*t+py0),-5+6*Math.sin(fz*t+pz0));
  // Keep a roaming goal clear of the stair so the school goes around, unless on a route.
  if(Math.abs(school.goal.x)<2.4&&school.goal.z<2.6&&school.goal.z>-14.5)school.goal.x=(school.goal.x<0?-1:1)*2.4;
 }
 function episode(t:number){
  if(t>=nextChase&&schools.every(s=>s.mode==='cruise')){
   const chaser=random()<.5?0:1,target=1-chaser,length=4.5+random()*3.5;
   for(const o of schools){o.route=null;o.nextRoute=t+length+4+random()*6;}
   schools[chaser].mode='chase';schools[target].mode='flee';schools[chaser].modeUntil=schools[target].modeUntil=t+length;schools[target].burst=1;
   chases++;nextChase=t+length+14+exponential(random,16);
  }
  for(const s of schools)if(s.mode!=='cruise'&&t>=s.modeUntil)s.mode='cruise';
 }
 function stepSim(){
  simTime+=STEP;const t=simTime;
  for(const s of schools){s.centroid.set(0,0,0);s.velocity.set(0,0,0);}
  let size0=0,size1=0;
  for(let i=0;i<fish.length;i++){const f=fish[i];schools[f.school].centroid.add(f.p);schools[f.school].velocity.add(f.v);if(f.school===0)size0++;else size1++;}
  schools[0].centroid.divideScalar(Math.max(1,size0));schools[0].velocity.divideScalar(Math.max(1,size0));
  schools[1].centroid.divideScalar(Math.max(1,size1));schools[1].velocity.divideScalar(Math.max(1,size1));
  episode(t);
  for(let i=0;i<2;i++){
   const s=schools[i],other=schools[1-i];
   if(s.mode==='chase')s.goal.copy(other.centroid).addScaledVector(other.velocity,1.2);
   else if(s.mode==='flee'){awayVec.copy(s.centroid).sub(other.centroid);awayVec.y*=.3;if(awayVec.lengthSq()<1e-6)awayVec.set(1,0,0);s.goal.copy(s.centroid).addScaledVector(awayVec.normalize(),5);s.goal.y+=.8*Math.sin(t*1.7+i);s.burst=Math.max(0,s.burst-STEP/2.5);}
   else roam(s,t,i);
  }
  const n=fish.length;
  cellHead.fill(-1);
  const minX=SARDINE_BOUNDS.min.x,minY=SARDINE_BOUNDS.min.y,minZ=SARDINE_BOUNDS.min.z;
  for(let i=0;i<n;i++){
   const fp=fish[i].p;px[i]=fp.x;py[i]=fp.y;pz[i]=fp.z;
   const cx=Math.max(0,Math.min(GX-1,Math.floor((fp.x-minX)/CELL)));
   const cy=Math.max(0,Math.min(GY-1,Math.floor((fp.y-minY)/CELL)));
   const cz=Math.max(0,Math.min(GZ-1,Math.floor((fp.z-minZ)/CELL)));
   const idx=(cz*GY+cy)*GX+cx;
   cellNext[i]=cellHead[idx];cellHead[idx]=i;
  }
  for(let i=0;i<n;i++){
   const a=fish[i],s=schools[a.school];a.previous.copy(a.p);a.previousPhase=a.phase;a.previousSpeedBL=a.speedBL;a.previousOrientation.copy(a.orientation);a.previousBend=a.bend;
   let rx=0,ry=0,rz=0,ax=0,ay=0,az=0,ac=0,cxSum=0,cySum=0,czSum=0,cc=0;
   const ax0=px[i],ay0=py[i],az0=pz[i],invLen=1/a.length;
   const r10sq=(10*a.length)*(10*a.length),r5sq=(5*a.length)*(5*a.length),r13sq=(1.3*a.length)*(1.3*a.length);
   const gcx=Math.max(0,Math.min(GX-1,Math.floor((ax0-minX)/CELL)));
   const gcy=Math.max(0,Math.min(GY-1,Math.floor((ay0-minY)/CELL)));
   const gcz=Math.max(0,Math.min(GZ-1,Math.floor((az0-minZ)/CELL)));
   const xLo=gcx>0?gcx-1:0,xHi=gcx<GX-1?gcx+1:GX-1;
   const yLo=gcy>0?gcy-1:0,yHi=gcy<GY-1?gcy+1:GY-1;
   const zLo=gcz>0?gcz-1:0,zHi=gcz<GZ-1?gcz+1:GZ-1;
   for(let cz=zLo;cz<=zHi;cz++){
    const zOff=cz*GY;
    for(let cy=yLo;cy<=yHi;cy++){
     const yzOff=(zOff+cy)*GX;
     for(let cx=xLo;cx<=xHi;cx++){
      for(let j=cellHead[yzOff+cx];j!==-1;j=cellNext[j]){
       if(i===j)continue;
       const dx=ax0-px[j],dy=ay0-py[j],dz=az0-pz[j],d2=dx*dx+dy*dy+dz*dz;
       if(d2>=r10sq)continue;
       if(d2<r13sq){const dist=Math.sqrt(d2),bl=dist*invLen,q=(1.3-bl)/1.3/(dist+1e-5);rx+=dx*q;ry+=dy*q;rz+=dz*q;}
       if(fish[j].school!==a.school)continue;
       if(d2<r5sq){const h=fish[j].heading;ax+=h.x;ay+=h.y;az+=h.z;ac++;}
       cxSum+=px[j];cySum+=py[j];czSum+=pz[j];cc++;
      }
     }
    }
   }
   desired.set(rx*1.6,ry*1.6,rz*1.6);
   if(ac){const invAc=1.5/ac;desired.x+=ax*invAc;desired.y+=ay*invAc;desired.z+=az*invAc;}
   if(cc){const scale=.9/Math.max(a.length*4,1e-3);desired.x+=(cxSum/cc-a.p.x)*scale;desired.y+=(cySum/cc-a.p.y)*scale;desired.z+=(czSum/cc-a.p.z)*scale;}
   toGoal.copy(s.goal).sub(a.p);const goalDistance=toGoal.length();
   desired.addScaledVector(toGoal, (s.mode==='cruise'?.9:1.8)/Math.max(goalDistance,1e-3));
   // Individual meander on its own slow phase (never the tail phase).
   desired.x+=.25*Math.sin(t*.37+a.wander);desired.y+=.12*Math.sin(t*.29+a.wander*1.7);desired.z+=.25*Math.cos(t*.33+a.wander);
   // Structure, viewpoint and volume: soft repulsion ahead of the hard swept check.
   // Broad phase: every proxy lies within |x|<1.6 m and z −14.5…2.6 m.
   const nearBridge=Math.abs(a.p.x)<2.2&&a.p.z<3.2&&a.p.z>-15.2;
   if(nearBridge)for(let bi=0;bi<obstacles.length;bi++){const b=obstacles[bi];closestInto(a.p,b,qVec);dv.copy(a.p).sub(qVec);const d=dv.length(),safe=.4;if(d<safe){if(d>1e-5)dv.divideScalar(d);else dv.set(Math.sign(a.p.x)||1,0,0);desired.addScaledVector(dv,4*(1-d/safe)**2);}}
   for(let ci=0;ci<avoid.length;ci++){dv.copy(a.p).sub(avoid[ci]);const d=dv.length();if(d<2.4)desired.addScaledVector(dv,3*(1-d/2.4)**2/Math.max(d,1e-3));}
   const loX=SARDINE_BOUNDS.min.x+.8,hiX=SARDINE_BOUNDS.max.x-.8;if(a.p.x<loX)desired.x+=(loX-a.p.x)*1.5;else if(a.p.x>hiX)desired.x+=(hiX-a.p.x)*1.5;
   const loY=SARDINE_BOUNDS.min.y+.8,hiY=SARDINE_BOUNDS.max.y-.8;if(a.p.y<loY)desired.y+=(loY-a.p.y)*1.5;else if(a.p.y>hiY)desired.y+=(hiY-a.p.y)*1.5;
   const loZ=SARDINE_BOUNDS.min.z+.8,hiZ=SARDINE_BOUNDS.max.z-.8;if(a.p.z<loZ)desired.z+=(loZ-a.p.z)*1.5;else if(a.p.z>hiZ)desired.z+=(hiZ-a.p.z)*1.5;
   if(desired.lengthSq()<1e-9)desired.copy(a.heading);
   headingIn.yaw=a.yaw;headingIn.pitch=a.pitch;headingIn.yawRate=0;headingIn.bank=a.bank;headingIn.bend=a.bend;
   const turned=stepHeading(headingIn,desired.normalize(),Infinity,STEP,HEADING);
   a.yaw=turned.yaw;a.pitch=turned.pitch;a.bank=turned.bank;a.bend=turned.bend;headingQuaternion(turned,a.orientation);a.heading.copy(FORWARD).applyQuaternion(a.orientation);
   const bl=s.mode==='chase'?CHASE_BL:s.mode==='flee'?CRUISE_BL+(FLEE_BL-CRUISE_BL)*Math.max(.35,s.burst):CRUISE_BL*(.9+.15*Math.sin(t*.21+a.wander));
   targetV.copy(a.heading).multiplyScalar(a.length*bl);
   a.v.lerp(targetV,1-Math.exp(-STEP/(s.mode==='flee'?.25:.6)));
   // Hard guarantee: reject a step that would enter a slice; keep only the tangential part.
   nextPos.copy(a.p).addScaledVector(a.v,STEP);
   let hit:Box|undefined;
   if(nearBridge){const r=a.length*.5;for(let bi=0;bi<obstacles.length;bi++){if(inside(nextPos,obstacles[bi],r)){hit=obstacles[bi];break;}}}
   if(hit){closestInto(a.p,hit,qVec);normalVec.copy(a.p).sub(qVec);if(normalVec.lengthSq()<1e-10)normalVec.set(Math.sign(a.p.x)||1,0,0);normalVec.normalize();a.v.addScaledVector(normalVec,-Math.min(0,a.v.dot(normalVec))*1.0);nextPos.copy(a.p).addScaledVector(a.v,STEP);const r=a.length*.5;let blocked=false;for(let bi=0;bi<obstacles.length;bi++){if(inside(nextPos,obstacles[bi],r)){blocked=true;break;}}if(blocked){nextPos.copy(a.p);a.v.multiplyScalar(.3);}}
   a.p.copy(nextPos).clamp(SARDINE_BOUNDS.min,SARDINE_BOUNDS.max);
   if(nearBridge){for(let bi=0;bi<obstacles.length;bi++){if(inside(a.p,obstacles[bi],0)){penetrations++;break;}}}
   const speed=a.v.length();a.speedBL=speed*invLen;a.phase+=tailBeatFrequency(speed,a.length,TAIL)*STEP;
  }
 }
 function render(alpha:number){
  for(let i=0;i<fish.length;i++){
   const f=fish[i];tmpP.copy(f.previous).lerp(f.p,alpha);tmpQ.copy(f.previousOrientation).slerp(f.orientation,alpha);tmpS.setScalar(f.length);
   setSardineMatrix(visuals,i,tmpM.compose(tmpP,tmpQ,tmpS));
   setSardineMotion(visuals,i,THREE.MathUtils.lerp(f.previousPhase,f.phase,alpha),THREE.MathUtils.lerp(f.previousSpeedBL,f.speedBL,alpha),THREE.MathUtils.lerp(f.previousBend,f.bend,alpha));
  }
  commitSardineMatrices(visuals);
 }
 return {root,update(elapsed){
  if(disposed)return;const safe=Math.max(0,Number.isFinite(elapsed)?elapsed:0);
  if(lastElapsed===undefined||safe<=lastElapsed){lastElapsed=lastElapsed??safe;render(accumulator/STEP);return;}
  accumulator+=Math.min(safe-lastElapsed,1);lastElapsed=safe;
  while(accumulator+1e-9>=STEP){stepSim();accumulator-=STEP;}
  render(accumulator/STEP);
 },setEnvironment(texture,intensity){setSardineEnvironment(visuals,texture,intensity);},getDebug(){return {time:simTime,chases,flythroughs,penetrations,fish:fish.map(f=>({p:f.p.toArray(),speedBL:f.speedBL})),modes:schools.map(s=>s.mode)};},
 dispose(){if(disposed)return;disposed=true;visuals.dispose();root.clear();}};
}

function exponential(random:()=>number,mean:number){return -Math.log(Math.max(1e-9,1-random()))*mean;}
function closestInto(p:THREE.Vector3,b:Box,out:THREE.Vector3){return out.set(THREE.MathUtils.clamp(p.x,b.min[0],b.max[0]),THREE.MathUtils.clamp(p.y,b.min[1],b.max[1]),THREE.MathUtils.clamp(p.z,b.min[2],b.max[2]));}
function inside(p:THREE.Vector3,b:Box,r:number){return p.x>b.min[0]-r&&p.x<b.max[0]+r&&p.y>b.min[1]-r&&p.y<b.max[1]+r&&p.z>b.min[2]-r&&p.z<b.max[2]+r;}
