import { inkCurve } from './TalismanPatterns.js';

export const width = 360, height = 540;
export const limit = 30_000;
const fullTimeScore = 10_000;
export const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
export const clamp = value => Math.max(0,Math.min(1,value));
export function resample(points, count) {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths[i] = lengths[i-1] + distance(points[i-1],points[i]);
  const total = lengths[lengths.length-1];
  if (!total) return Array(count).fill(points[0]);
  let edge = 1;
  return Array.from({length:count}, (_,i)=>{
    const at = total*i/(count-1);
    while(edge < points.length-1 && lengths[edge] < at) edge++;
    const t=(at-lengths[edge-1])/Math.max(.001,lengths[edge]-lengths[edge-1]);
    const [a,b]=[points[edge-1],points[edge]];
    return [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  });
}


export function pathLength(points) {
  return points.reduce((total,point,i)=>i ? total+distance(point,points[i-1]) : 0,0);
}

export function preparePattern(entry) {
  const scale=3;
  const paperAspect=766/1511;
  const verticalScale=scale*paperAspect/(width/height);
  const path=inkCurve(entry.knots).map(([x,y,weight])=>[
    width/2+(x-50)*scale,height/2+(y-50)*verticalScale,weight*2.2,
  ]);
  const length=pathLength(path);
  const samples=resample(path,Math.ceil(length/4)+1);
  const sections=Array.from({length:6},(_,index)=>samples.slice(
    Math.floor(index*samples.length/6),Math.floor((index+1)*samples.length/6)));
  const expectedHits=new Uint16Array(samples.length);
  for(const point of samples) expectedHits[nearest(point,samples).index]++;
  return {...entry,path,length,samples,sections,expectedHits,box:box(path)};
}
export function nearest(point, set) {
  let best = Infinity, index = 0;
  for(let i=0;i<set.length;i++){
    const dx=point[0]-set[i][0], dy=point[1]-set[i][1];
    const squared=dx*dx+dy*dy;
    if(squared<best){ best=squared; index=i; }
  }
  return { distance:Math.sqrt(best), index };
}

function box(points) {
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  return [Math.max(...xs)-Math.min(...xs),Math.max(...ys)-Math.min(...ys)];
}

export function scoreStroke(path, elapsed, model) {
  const time = clamp((limit-elapsed)/(limit-fullTimeScore));
  const length = pathLength(path);
  if(length<12) return { accuracy:0, flow:0, time:0, coverage:0, clean:0, total:0 };
  const actual = resample(path,Math.min(2400,Math.ceil(length/4)+1));
  const matches = model.sections.map(section=>section.reduce((sum,point)=>{
    return sum+clamp((16-nearest(point,actual).distance)/11);
  },0)/section.length);
  const coverage = matches.reduce((sum,match)=>sum+match,0)/matches.length;
  const missing = matches.reduce((sum,match)=>sum+clamp((.67-match)/.67),0)/matches.length;
  const observed=box(actual);
  const proportions = model.box.reduce((sum,span,axis)=>{
    return sum+clamp(1-Math.max(0,Math.abs(observed[axis]/span-1)-.10)/.65);
  },0)/2;
  const hits = new Uint16Array(model.samples.length);
  let offInk = 0;
  for(const point of actual){
    const hit=nearest(point,model.samples);
    if(hit.distance<=10) hits[hit.index]++;
    offInk+=clamp((hit.distance-6)/19);
  }
  const clean = clamp(1-Math.max(0,offInk/actual.length-.015)*3.8);
  const repeated = hits.reduce((sum,count,i)=>sum+Math.max(0,count-model.expectedHits[i]-1),0);
  const restraint = clamp(1-Math.max(0,repeated/actual.length-.014)*5);
  const budget = model.length*1.10;
  const lengthControl = clamp(1-Math.max(0,length-budget)/budget);
  const shape = .63*coverage + .22*(1-missing) + .15*proportions;
  const accuracy = shape*(.73+.27*clean);
  const completion = .35 + .65*clamp(Math.min(...matches)/.65);
  const flow = coverage < .12 ? 0 : (.58*clean + .27*restraint + .15*lengthControl)*completion;
  // Each category counts for one third once the trace has recognizable ink.
  const scoredTime = coverage < .12 ? 0 : time;
  return { accuracy, flow, time:scoredTime, coverage, clean, total:Math.round((accuracy+flow+scoredTime)*100/3) };
}

// The guide reveals a subset of the canonical line. It never alters its coordinates.
const hintFractions=[.14,.22,.31,.40,.50,.60,.70,.80,.90,1];

export function hintTier(ability) {
  return Math.min(9,Math.floor(Math.max(0,Number(ability)||0)/20));
}

export function visibleHint(path, tier) {
  const fraction=hintFractions[tier];
  if(fraction===1)return [path];
  const count=Math.min(14,Math.max(1,Math.floor(path.length/19)));
  return Array.from({length:count},(_,i)=>{
    const first=Math.floor(i*path.length/count);
    const last=Math.floor((i+1)*path.length/count);
    const length=last-first;
    const visible=Math.max(2,Math.round(length*fraction));
    const start=i===0 ? first : i===count-1 ? last-visible : first+Math.floor((length-visible)/2);
    return path.slice(start,start+visible);
  });
}
// Vogel & Balakrishnan (2010), task 39: mouse tracing 13.5 s, SD 2 s.
// Natapov et al., Table 4: average mouse error was 0.00450–0.00503 of path length.
// These anchors are mapped to our shapes as tuning parameters, not measured game scores.
export function computerTrace(model,ability,random=Math.random){
  const tier=hintTier(ability);
  const normalized=tier/9;
  const normal=()=>Math.sqrt(-2*Math.log(Math.max(1e-7,random())))*Math.cos(2*Math.PI*random());
  const tempo=normal();
  const complexity=clamp((model.length-430)/1050);
  const elapsed=Math.max(5000,Math.min(limit,Math.round(
    13500 + (complexity-.5)*4400 + (.5-normalized)*3900 + tempo*2000
  )));
  const typicalRatio=.0048;
  const desiredError=model.length*typicalRatio*(1.44-.67*normalized)
    *Math.max(.42,Math.min(1.85,1+normal()*.27-tempo*.08));
  const samples=resample(model.path,Math.max(75,Math.ceil(model.length/7)));
  const phase=random()*Math.PI*2;
  const frequency=2.4+random()*1.6;
  const turnBias=random()<.55 ? .60+random()*.32 : 0;
  const changes=samples.map((point,index)=>{
    const progress=index/(samples.length-1);
    const before=samples[Math.max(0,index-1)], after=samples[Math.min(samples.length-1,index+1)];
    const middle=[(before[0]+after[0])/2,(before[1]+after[1])/2];
    const drift=Math.sin(progress*frequency*2*Math.PI+phase)
      +.53*Math.sin(progress*6.8*2*Math.PI-phase)
      +.24*Math.sin(progress*15.5*2*Math.PI+phase*.5);
    const localGap=.34*(1-normalized)*Math.sin(progress*14*2*Math.PI);
    const span=Math.max(.01,distance(before,after));
    return {drift:drift+localGap,offset:[-(after[1]-before[1])/span,(after[0]-before[0])/span],middle,point};
  });
  const mean=changes.reduce((sum,item)=>sum+Math.abs(item.drift),0)/changes.length;
  const points=changes.map(({drift,offset,middle,point})=>point.map((value,axis)=>
    Math.max(0,Math.min(axis===0?width:height,value+(middle[axis]-value)*turnBias+drift/mean*desiredError*offset[axis]))
  ));
  if(random()<.5)points.reverse();
  return {points,elapsed};
}
