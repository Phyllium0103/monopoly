export function playTalismanEffects(stage,animation,canContinue){
  const start=performance.now();
  const ink='#f2d785';
  const rect=stage.getBoundingClientRect();
  animation.width=Math.round(rect.width*1.5);
  animation.height=Math.round(rect.height*1.5);
  const ctx=animation.getContext('2d');
  const w=animation.width,h=animation.height;
  const life=2800;
  function tick(now){
    if(!canContinue())return;
    const t=Math.min(1,(now-start)/life);
    ctx.clearRect(0,0,w,h);
    const envelope=Math.min(1,t*8,(1-t)*7);
    ctx.strokeStyle=ink;
    ctx.fillStyle=ink;
    for(let ring=0;ring<3;ring++){
      const r=Math.max(0,t-ring*.045)*w*.61;
      ctx.globalAlpha=.34*envelope*(1-t);
      ctx.lineWidth=1.2;
      ctx.beginPath();
      ctx.ellipse(w/2,h*.48,r,r*.30,0,0,Math.PI*2);
      ctx.stroke();
    }
    for(let i=0;i<42;i++){
      const direction=i%2?-1:1;
      const seed=(i*29%43)/43;
      const speed=.13+(i*71%47)/110;
      const x=w*(.5+direction*(seed*.16+speed*t));
      const y=h*(.49+(seed-.52)*.34 + .19*Math.sin(i*3.6+t*4)*t);
      const radius=(1.35+i%4)*w/1750;
      ctx.globalAlpha=envelope*(.18+seed*.52);
      ctx.beginPath();
      ctx.ellipse(x,y,radius*2.2,radius*.72,i*.87+t*4,0,Math.PI*2);
      ctx.fill();
    }
    if(t<1)requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
