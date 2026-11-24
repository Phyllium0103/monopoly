import layout from './talisman-contest.html?raw';
import styles from './talisman-contest.css?inline';
import { inkCurve, paintMotif } from '../systems/TalismanPatterns.js';
import { clamp, distance, height, hintTier, limit, nearest, pathLength, resample, visibleHint, width } from '../systems/TalismanRules.js';
import { TALISMAN_MAX_POINTS, talismanModel } from '../systems/TalismanSystem';
import { LORDS } from '../faction/Faction';
import { portraitBigUrl } from './Icons';
import { playTalismanEffects } from './talisman-opening.js';

export class TalismanView {
  #screen;

  constructor(parent) {
    this.parent = parent;
  }

  ask(prompt, figures) {
    this.close();
    this.#screen = createScreen(this.parent, prompt.round, figures, prompt.side, prompt);
    return this.#screen.input;
  }

  async result(outcome, figures, side) {
    if (!this.#screen?.matches(outcome.round)) {
      this.close();
      this.#screen = createScreen(this.parent, outcome.round, figures, side);
    }
    const screen = this.#screen;
    await screen.reveal(outcome);
    if (this.#screen === screen) this.close();
  }

  cancelInput() {
    if (this.#screen && !this.#screen.submitted()) this.close();
  }

  close() {
    this.#screen?.dispose();
    this.#screen = undefined;
  }
}

function createScreen(parent, match, figures, side, prompt) {
  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;
  root.innerHTML = layout;
  root.prepend(style);
  const art = import.meta.env.BASE_URL + 'art/talisman-contest/';
  for (const img of root.querySelectorAll('[data-art]')) img.src = art + img.dataset.art;
  for (const img of root.querySelectorAll('[data-portrait]')) {
    img.src = portraitBigUrl(figures[Number(img.dataset.portrait)]);
  }
  const sides = [match.defender, match.attacker].map((entry, index) => ({
    name: figures[index].name,
    ability: entry.skill,
    color: LORDS[entry.lord].css,
  }));
  for (const label of root.querySelectorAll('[data-name]')) {
    const general = sides[Number(label.dataset.name)];
    label.textContent = general.name;
    if (label.matches('strong,th')) label.style.color = general.color;
  }
  const playerIndex = side === 'a' ? 1 : 0;
  if (prompt) {
    const role = root.querySelectorAll('.combat-role')[playerIndex];
    role.classList.add('is-player');
    const cue = document.createElement('span');
    cue.className = 'control-cue';
    cue.textContent = '，玩家操作';
    role.append(cue);
  }
  parent.append(host);

  const get = id => root.getElementById(id);
  const writing = get('writing-dialog');
  const result = get('duel-result');
  const arena = root.querySelector('.duel');
  const intro = arena.querySelector('.design-intro');
  const countdown = arena.querySelector('.intro-countdown');
  const canvas = get('duel-writing');
  const pen = canvas.getContext('2d');
  pen.scale(2, 2);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = [...root.querySelectorAll('.leaf-target')];
  const seals = [...root.querySelectorAll('.leaf-seal')];
  const paperGuides = [...root.querySelectorAll('.paper-guide')];
  const round = { model: talismanModel(match.motif), attempts: [] };
  let active = null, paintFrame = 0, timer = 0, openingTimer = 0, countdownTimer = 0;
  let pointer = null, startedAt = 0, opening = Boolean(prompt), submitted = false, disposed = false;
  let resolveInput, resolveResult;
  const input = new Promise(resolve => { resolveInput = resolve; });
  const colors = [358,39,139,188,246,314,358];
  function card(canvas,shape,color=shape.family.tone){
    const context=canvas.getContext('2d');
    context.clearRect(0,0,canvas.width,canvas.height);
    const size=canvas.width/100;
    context.save();
    context.scale(size,size);
    const route=inkCurve(shape.knots);
    const [xs,ys]=[0,1].map(axis=>route.map(point=>point[axis]));
    context.translate(50-(Math.min(...xs)+Math.max(...xs))/2,50-(Math.min(...ys)+Math.max(...ys))/2);
    paintMotif(context,route,color);
    context.restore();
  }

  function updatePaperGuide(){
    paperGuides.forEach((arrow,index)=>{
      arrow.hidden = index !== playerIndex || opening || Boolean(active) || submitted || !prompt;
    });
  }

  function playRoundOpening(){
    arena.classList.add('opening');
    intro.hidden=false;
    intro.classList.add('play');
    if(!motion.matches)playTalismanEffects(arena,get('intro-fx'),()=>!disposed && !intro.hidden);
    openingTimer=setTimeout(()=>{
      intro.hidden=true;
      intro.classList.remove('play');
      let remaining=3;
      countdown.firstElementChild.textContent=String(remaining);
      countdown.hidden=false;
      countdownTimer=setInterval(()=>{
        remaining--;
        if(remaining>0){
          countdown.firstElementChild.textContent=String(remaining);
          return;
        }
        clearInterval(countdownTimer);
        countdown.hidden=true;
        opening=false;
        buttons[playerIndex].disabled=false;
        arena.classList.remove('opening');
        updatePaperGuide();
      },1000);
    },2820);
  }

  function showTime(remaining){
    const seconds=Math.ceil(remaining/1000);
    get('writing-time').textContent=seconds+' 秒';
    get('writing-track').setAttribute('aria-valuenow',seconds);
    get('writing-track').firstElementChild.style.width=remaining/limit*100+'%';
  }

  function prepareGuide(){
    const surface=document.createElement('canvas');
    surface.width=canvas.width;
    surface.height=canvas.height;
    const context=surface.getContext('2d');
    context.scale(2,2);
    visibleHint(round.model.path,active.tier).forEach(segment=>paintMotif(context,segment,'#6d43338f'));
    return surface;
  }

  function openPaper(index){
    if(opening || active || submitted || !prompt || index !== playerIndex)return;
    const side=sides[index], tier=hintTier(side.ability);
    active={index,tier,points:[],ink:[],length:0,phase:'ready',sealedAt:0};
    updatePaperGuide();
    active.guide=prepareGuide();
    get('writing-title').textContent=round.model.name;
    const reference=get('side-symbol').getContext('2d');
    reference.clearRect(0,0,reference.canvas.width,reference.canvas.height);
    reference.save();
    reference.scale(reference.canvas.width/width,reference.canvas.height/height);
    paintMotif(reference,round.model.path,'#853d2dbb');
    reference.restore();
    get('writing-tier').textContent='提示 '+(tier+1)+'／10';
    showTime(limit);
    writing.dataset.phase='ready';
    writing.showModal();
    requestPaint();
  }

  function requestPaint(){
    if(!paintFrame)paintFrame=requestAnimationFrame(paint);
  }

  function pigment(fraction){
    const unit=((fraction%1)+1)%1*(colors.length-1);
    const i=Math.floor(unit);
    return colors[i]+(colors[i+1]-colors[i])*(unit-i);
  }

  function paintInk(context,ink,now){
    for(let i=1;i<ink.length;i++){
      const a=ink[i-1], b=ink[i];
      const wave=motion.matches?0:Math.sin(now/410-b[3]/47);
      const glint=wave>0?wave**7:0;
      const hue=pigment(b[3]/(round.model.length*.76)+now/3700);
      context.lineWidth=(a[2]+b[2])/2;
      context.strokeStyle='hsl('+hue+' 81% '+(38+glint*35)+'%)';
      context.lineCap='round';
      context.beginPath();
      context.moveTo(a[0],a[1]);
      context.lineTo(b[0],b[1]);
      context.stroke();
    }
  }

  const sealDuration=720;
  const cinnabar='#a53228';

  function paintCinnabarInk(context,ink){
    context.strokeStyle=cinnabar;
    context.lineCap='round';
    for(let i=1;i<ink.length;i++){
      const a=ink[i-1],b=ink[i];
      context.lineWidth=(a[2]+b[2])/2;
      context.beginPath();
      context.moveTo(a[0],a[1]);
      context.lineTo(b[0],b[1]);
      context.stroke();
    }
  }

  // Prepare the finished stroke once. During sealing, each frame only blends bitmaps.
  const sealLayers=Array.from({length:3},()=>{
    const bitmap=document.createElement('canvas');
    bitmap.width=canvas.width;
    bitmap.height=canvas.height;
    return bitmap.getContext('2d');
  });

  function cacheSealLayers(attempt,now){
    const [rainbow,stamp,glow]=sealLayers;
    sealLayers.forEach(layer=>layer.clearRect(0,0,layer.canvas.width,layer.canvas.height));
    rainbow.save();
    rainbow.scale(2,2);
    paintInk(rainbow,attempt.ink,now);
    rainbow.restore();
    stamp.save();
    stamp.scale(2,2);
    paintCinnabarInk(stamp,attempt.ink);
    stamp.restore();
    glow.save();
    glow.shadowBlur=20;
    glow.shadowColor='#ec825d';
    glow.drawImage(stamp.canvas,0,0);
    glow.restore();
    glow.globalCompositeOperation='destination-out';
    glow.drawImage(stamp.canvas,0,0);
    glow.globalCompositeOperation='source-over';
  }

  function paintActivation(progress){
    const time=clamp((progress-.10)/.44);
    const blend=time*time*(3-2*time);
    const glow=Math.sin(Math.PI*clamp((progress-.12)/.62));
    pen.save();
    if(glow>.001){
      pen.globalAlpha=glow*.76;
      pen.drawImage(sealLayers[2].canvas,0,0,width,height);
    }
    if(blend<1){
      pen.globalAlpha=1-blend;
      pen.drawImage(sealLayers[0].canvas,0,0,width,height);
    }
    if(blend>0){
      pen.globalAlpha=blend;
      pen.drawImage(sealLayers[1].canvas,0,0,width,height);
    }
    pen.restore();
  }

  function paint(now){
    paintFrame=0;
    pen.clearRect(0,0,width,height);
    if(!active)return;
    if(active.phase!=='sealing'){
      pen.drawImage(active.guide,0,0,width,height);
      paintInk(pen,active.ink,motion.matches?0:now);
      if(active.phase==='writing')requestPaint();
      return;
    }
    const progress=motion.matches||active.ink.length<2 ? 1 : clamp((now-active.sealedAt)/sealDuration);
    if(!motion.matches&&active.ink.length>1)paintActivation(progress);
    if(progress<1)requestPaint();
    else submit();
  }

  function cursor(event,rect){
    return [clamp((event.clientX-rect.left)/rect.width)*width,clamp((event.clientY-rect.top)/rect.height)*height];
  }

  function profile(point){
    const hit=nearest(point,round.model.path);
    const mix=1-clamp((hit.distance-5)/22);
    return 2.8+(round.model.path[hit.index][2]-2.8)*mix;
  }

  function append(point){
    const tail=active.points.at(-1);
    const span=distance(point,tail);
    if(span<1)return;
    const segments=Math.ceil(span/4);
    let weight=active.ink.at(-1)[2];
    for(let i=1;i<=segments;i++){
      const t=i/segments;
      const p=[tail[0]+(point[0]-tail[0])*t,tail[1]+(point[1]-tail[1])*t];
      weight+=(profile(p)-weight)*.76;
      active.length+=span/segments;
      active.ink.push([...p,weight,active.length]);
    }
    active.points.push(point);
  }

  canvas.addEventListener('pointerdown',event=>{
    if(active?.phase!=='ready'||!event.isPrimary||event.button!==0)return;
    pointer=event.pointerId;
    canvas.setPointerCapture(pointer);
    const p=cursor(event,canvas.getBoundingClientRect());
    active.points=[p];
    active.ink=[[...p,profile(p),0]];
    active.phase='writing';
    writing.dataset.phase='writing';
    startedAt=performance.now();
    timer=setInterval(()=>{
      const elapsed=performance.now()-startedAt;
      if(elapsed>=limit)seal(limit);
      else showTime(limit-elapsed);
    },40);
    requestPaint();
  });

  canvas.addEventListener('pointermove',event=>{
    if(active?.phase!=='writing'||event.pointerId!==pointer)return;
    const rect=canvas.getBoundingClientRect();
    const coalesced=event.getCoalescedEvents?.()??[];
    for(const sample of coalesced.length?coalesced:[event])append(cursor(sample,rect));
  });

  function seal(elapsed){
    if(active?.phase!=='writing')return;
    clearInterval(timer);
    active.phase='sealing';
    writing.dataset.phase='sealing';
    const captured=pointer;
    pointer=null;
    if(canvas.hasPointerCapture(captured))canvas.releasePointerCapture(captured);
    active.elapsed=Math.max(0,Math.min(elapsed,limit));
    if(!motion.matches && active.ink.length>1)cacheSealLayers(active,performance.now());
    active.sealedAt=performance.now();
    showTime(limit-active.elapsed);
    requestPaint();
  }

  for(const eventName of ['pointerup','pointercancel','lostpointercapture']){
    canvas.addEventListener(eventName,event=>{
      if(active?.phase!=='writing'||event.pointerId!==pointer)return;
      if(eventName==='pointerup')append(cursor(event,canvas.getBoundingClientRect()));
      seal(Math.min(event.timeStamp,performance.now())-startedAt);
    });
  }

  function sealArt(attempt){
    const icon=document.createElement('canvas');
    const size=320;
    icon.width=size;
    icon.height=size;
    if(attempt.ink.length<2)return icon;
    const context=icon.getContext('2d');
    const xs=attempt.points.map(p=>p[0]),ys=attempt.points.map(p=>p[1]);
    const left=Math.min(...xs)-10,top=Math.min(...ys)-10;
    const w=Math.max(...xs)-left+10,h=Math.max(...ys)-top+10;
    const aspect=(766/1511)/(width/height);
    const scale=(size-28)/Math.max(w*aspect,h);
    context.translate((size-w*aspect*scale)/2,(size-h*scale)/2);
    context.scale(scale*aspect,scale);
    context.translate(-left,-top);
    paintCinnabarInk(context,attempt.ink);
    return icon;
  }

  function revealSeal(index,attempt){
    seals[index].replaceChildren(sealArt(attempt));
    seals[index].hidden=false;
  }

  function submit(){
    const { index, elapsed, points } = active;
    const stroke = points.length > TALISMAN_MAX_POINTS ? resample(points, TALISMAN_MAX_POINTS) : points;
    revealSeal(index, active);
    buttons[index].disabled = true;
    submitted = true;
    active = null;
    writing.close();
    updatePaperGuide();
    get('round-status').textContent = prompt.opponentComputer ? '比試結算' : '等待對手收符';
    resolveInput({ points: stroke, elapsed });
  }

  function makeInk(attempt){
    if(attempt.points.length<2)return {...attempt,ink:[]};
    let length=0;
    const track=resample(attempt.points,Math.max(2,Math.min(2400,Math.ceil(pathLength(attempt.points)/4))));
    const ink=track.map((point,i)=>{
      if(i)length+=distance(track[i-1],point);
      return [...point,profile(point),length];
    });
    return {...attempt,ink};
  }

  function showResult(outcome){
    round.attempts=[outcome.defense,outcome.attack].map(makeInk);
    const winner=outcome.winner==='draw'?-1:outcome.winner==='b'?0:1;
    const title=get('finish-title');
    if(winner<0)title.textContent='雙方平手';
    else {
      const verdict=document.createElement('small');
      verdict.textContent='勝出';
      title.replaceChildren(sides[winner].name,verdict);
    }
    get('duel-result-motif').textContent=round.model.name;
    [...result.querySelectorAll('.outcome-portraits figure')].forEach((figure,i)=>figure.classList.toggle('winner',i===winner));
    const rows=[
      ['總分',attempt=>attempt.result.total+' 分','outcome-score'],
      ['字形',attempt=>Math.round(attempt.result.accuracy*100)+' 分'],
      ['用筆',attempt=>Math.round(attempt.result.flow*100)+' 分'],
      ['用時',attempt=>(attempt.elapsed/1000).toFixed(2)+' 秒'],
      ['用時分',attempt=>Math.round(attempt.result.time*100)+' 分'],
    ];
    ['defender-ink','attacker-ink'].forEach((id,index)=>{
      const image=sealArt(round.attempts[index]);
      image.setAttribute('aria-label',sides[index].name+'的實際筆跡');
      get(id).replaceChildren(image);
      get(id).parentElement.classList.toggle('winner',index===winner);
    });
    get('duel-reports').replaceChildren(...rows.map(([label,read,className])=>{
      const row=document.createElement('tr');
      if(className)row.className=className;
      const name=document.createElement('th');
      name.scope='row';
      name.textContent=label;
      row.append(name);
      round.attempts.forEach((attempt,index)=>{
        const value=document.createElement('td');
        if(className && index===winner)value.className='winner';
        value.append(read(attempt));
        row.append(value);
      });
      return row;
    }));
    result.showModal();
  }

  buttons.forEach((button,index)=>{
    button.disabled=true;
    button.addEventListener('click',()=>openPaper(index));
  });
  get('close-writing').addEventListener('click',()=>writing.close());
  writing.addEventListener('cancel',event=>{
    if(active?.phase!=='ready')event.preventDefault();
  });
  writing.addEventListener('close',()=>{
    if(!writing.open && active?.phase==='ready'){
      active=null;
      updatePaperGuide();
    }
  });
  result.addEventListener('cancel',event=>event.preventDefault());
  result.addEventListener('close',()=>resolveResult?.());
  get('duel-result-close').addEventListener('click',()=>result.close());
  get('duel-continue').addEventListener('click',()=>result.close());
  card(get('round-symbol'),round.model,'#efd898');
  get('round-name').textContent=round.model.name;
  if(prompt){
    get('round-status').textContent='點選符紙開始畫符';
    playRoundOpening();
  }else{
    get('round-status').hidden=true;
  }
  updatePaperGuide();

  return {
    input,
    submitted:()=>submitted,
    matches:other=>other.motif===match.motif && other.attacker.generalId===match.attacker.generalId && other.defender.generalId===match.defender.generalId,
    reveal(outcome){
      return new Promise(resolve=>{
        resolveResult=resolve;
        showResult(outcome);
        get('duel-continue').focus();
      });
    },
    dispose(){
      disposed=true;
      clearTimeout(openingTimer);
      clearInterval(countdownTimer);
      clearInterval(timer);
      cancelAnimationFrame(paintFrame);
      if(writing.open)writing.close();
      if(result.open)result.close();
      host.remove();
      resolveInput(null);
      resolveResult?.();
    }
  };
}
