import { assetUrl } from '../data/assetUrl';
import type { CraftStat } from '../game/types';

type BrushPose = { time: number; x: number; y: number; angle: number; pressure?: number[] };

export class ContestMotion {
  private readonly ctx: CanvasRenderingContext2D;
  private sheets = new Map<CraftStat, Promise<HTMLImageElement>>();
  private art: CraftStat | null = null;
  static frameTime = [72, 116, 53, 66, 88, 95, 111, 121];
  static sealTime = 1040;
  static formationFrameTime = [80, 105, 95, 95, 145, 125, 112, 90];
  static brushPoses = ContestMotion.traceBrushPoses();

  static traceBrushPoses() {
    // Hand-traced from the printed heading of NMTH 2003.008.0646 (CC BY).
    // Each waypoint carries the pressure measured from the ink silhouette.
    const strokes=[
      [[147,101,1.4],[182,102,6.6],[242,92,9.4],[295,72,9.1],[353,48,8.1],[388,48,4.9],[414,55,1.2]],
      [[285,0,6.1],[285,60,6.8],[281,130,7.1],[281,208,8.2],[279,277,7.6],[280,341,5.4],[276,373,.9]],
      [[118,176,1.2],[137,215,5.6],[162,240,7.2],[197,256,5.8],[231,250,2.1]],
      [[161,223,4.2],[224,184,4.1],[291,167,4.1],[354,151,4.3],[397,144,6.4],[409,162,4.6],[379,186,5.5],[351,223,4.7]],
      [[188,256,5.5],[238,249,7.1],[279,240,7.6],[327,224,6.6],[375,231,1.8]],
      [[278,249,5.1],[238,289,7.9],[200,327,7.4],[153,368,5.4],[105,405,1.2]],
      [[280,248,5.7],[308,255,6],[322,275,5.7],[338,304,1.4]],
      [[399,229,2.6],[459,203,5.1],[514,194,6.4],[559,190,7.7],[585,211,8.8],[594,239,9.6],[578,270,8.1],
        [559,303,8.1],[537,334,7.2],[505,345,6.8],[469,340,1.6]],
      [[486,32,3.3],[488,77,5.2],[466,128,5.5],[446,175,5.4],[432,217,6.4],[406,265,7.1],
        [376,307,7.5],[331,349,7.6],[291,399,8.1],[234,450,7.6],[178,486,6.7],[127,503,.8]],
      [[348,243,1.4],[381,262,5.9],[418,305,6.9],[463,355,7.1],[507,405,7.4],[560,455,7.8],[607,491,7.1],[648,509,1.7]],
      [[344,372,1.5],[363,388,5.4],[384,391,6.1],[405,387,3.8]],
      [[304,455,2.9],[339,449,6.9],[385,433,5.8],[425,425,5.4],[433,435,4.7],[409,453,5.5],[392,475,5.6],[369,491,6.7],[340,502,4.3],[401,498,1.2]],
    ];
    const poses: BrushPose[]=[{time:0,x:224,y:205,angle:-.09}];
    let time=0;
    for(const stroke of strokes){
      for(let index=0;index<stroke.length;index++){
        const [x,y,width]=stroke[index];
        const previous=stroke[index-1];
        time+=previous?4+Math.hypot(x-previous[0],y-previous[1])*.15:22;
        const pose: BrushPose={time,x:170+x*.115,y:245+y*.171,angle:previous?-1.24:-1.18};
        if(previous) pose.pressure=[previous[2],(previous[2]+width)/2,width];
        poses.push(pose);
      }
    }
    const scale=(ContestMotion.sealTime-95)/time;
    for(const pose of poses.slice(1)) pose.time=95+pose.time*scale;
    poses.at(-1)!.time=ContestMotion.sealTime;
    poses.push({time:1480,x:224,y:205,angle:-.09});
    return poses;
  }

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  load(art: CraftStat) {
    if (!this.sheets.has(art)) {
      const image = new Image();
      image.src = assetUrl('art/contest-selection/' + art + '.webp');
      const loaded = image.decode().then(() => image);
      this.sheets.set(art, loaded);
      loaded.catch(() => this.sheets.delete(art));
    }
    return this.sheets.get(art)!;
  }

  showIdle(art: CraftStat) {
    this.art = art;
    delete this.canvas.dataset.frame;
    this.ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
    this.load(art).then(sheet => {
      if (this.art === art) {
        if (art === 'talisman') this.drawTalisman(sheet,0);
        else this.draw(sheet,0);
      }
    }).catch(() => {});
  }

  draw(sheet: HTMLImageElement,frame: number) {
    const {width,height}=this.canvas;
    this.ctx.clearRect(0,0,width,height);
    this.ctx.drawImage(sheet,frame%4*width,Math.floor(frame/4)*height,width,height,0,0,width,height);
    this.canvas.dataset.frame=String(frame+1);
  }

  brushPoint(from: BrushPose,to: BrushPose,t: number) {
    const u=1-t;
    const [cx,cy]=[(from.x+to.x)/2,(from.y+to.y)/2];
    return {
      x:u*u*from.x+2*u*t*cx+t*t*to.x,
      y:u*u*from.y+2*u*t*cy+t*t*to.y,
      angle:from.angle+(to.angle-from.angle)*t,
    };
  }

  drawInk(from: BrushPose,to: BrushPose,progress: number) {
    if(progress<=0) return;
    const {ctx}=this;
    const [start,peak,end]=to.pressure!;
    const edge: [number,number][][]=[[],[]];
    const dry: [number,number][]=[];
    const count=Math.max(2,Math.ceil(progress*Math.hypot(to.x-from.x,to.y-from.y)*1.1));
    for(let step=0;step<=count;step++){
      const t=progress*step/count;
      const p=this.brushPoint(from,to,t);
      const a=this.brushPoint(from,to,Math.max(0,t-.012));
      const b=this.brushPoint(from,to,Math.min(1,t+.012));
      const normal=Math.atan2(b.y-a.y,b.x-a.x)+Math.PI/2;
      const nx=Math.cos(normal), ny=Math.sin(normal);
      const u=1-t;
      const radius=(u*u*start+2*u*t*peak+t*t*end)*.56;
      const texture=Math.sin(t*67)*.17;
      edge[0].push([p.x+nx*(radius+texture),p.y+ny*(radius+texture)]);
      edge[1].push([p.x-nx*(radius-texture),p.y-ny*(radius-texture)]);
      if(t>.44) dry.push([p.x+nx*radius*.58,p.y+ny*radius*.58]);
    }
    ctx.beginPath();
    ctx.moveTo(...edge[0][0]);
    for(const point of edge[0].slice(1))ctx.lineTo(...point);
    for(const point of edge[1].reverse())ctx.lineTo(...point);
    ctx.closePath();
    ctx.fillStyle='#8d2117';
    ctx.fill();
    if(dry.length<2) return;
    ctx.beginPath();
    ctx.moveTo(...dry[0]);
    for(const point of dry.slice(1))ctx.lineTo(...point);
    ctx.lineWidth=.65;
    ctx.strokeStyle='#e5ac766d';
    ctx.stroke();
  }

  drawTalismanLight(x: number,y: number,charge: number,elapsed: number) {
    const {ctx}=this;
    const radius=12+18*charge;
    const glow=ctx.createRadialGradient(x,y,0,x,y,radius);
    glow.addColorStop(0,'#fff4bf');
    glow.addColorStop(.17,'#ffc154d0');
    glow.addColorStop(.5,'#f763333e');
    glow.addColorStop(1,'#f7633300');
    ctx.save();
    ctx.globalCompositeOperation='screen';
    ctx.fillStyle=glow;
    ctx.fillRect(x-radius,y-radius,2*radius,2*radius);
    ctx.lineCap='round';
    for(let i=0;i<10;i++){
      const phase=(elapsed/210+i*.173)%1;
      const theta=i*2.399;
      const reach=(9+charge*22)*phase;
      const px=x+Math.cos(theta)*reach;
      const py=y+Math.sin(theta)*reach-phase*7;
      ctx.globalAlpha=(1-phase)*.8;
      ctx.strokeStyle=i%2?'#ffae4e':'#fffab2';
      ctx.lineWidth=1.5-phase;
      ctx.beginPath();
      ctx.moveTo(px,py);
      ctx.lineTo(px+Math.cos(theta)*3,py+Math.sin(theta)*3-2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawSealBurst(elapsed: number) {
    const {ctx}=this;
    const start=ContestMotion.sealTime;
    const progress=(elapsed-start)/(ContestMotion.brushPoses.at(-1)!.time-start);
    const rise=1-(1-progress)**2;
    ctx.save();
    ctx.globalCompositeOperation='screen';
    ctx.globalAlpha=(1-progress)*.92;
    const light=ctx.createRadialGradient(218,286,2,218,286,52);
    light.addColorStop(0,'#ffe9a5a6');
    light.addColorStop(.37,'#ffad4854');
    light.addColorStop(1,'#f7451b00');
    ctx.fillStyle=light;
    ctx.fillRect(166,234,104,104);
    // An ascending gold border traces the paper before opening into the air.
    const climb=1-(1-progress)**4;
    ctx.save();
    ctx.globalAlpha*=.76;
    ctx.strokeStyle='#ffd687';
    ctx.shadowColor='#ff7928';
    ctx.shadowBlur=9;
    ctx.lineWidth=1.2;
    for(const side of [-1,1]){
      ctx.beginPath();
      ctx.moveTo(211+side*43,328);
      ctx.lineTo(211+side*(43-climb*11),328-climb*83);
      ctx.lineTo(211+side*(43-climb*18),328-climb*88);
      ctx.stroke();
    }
    ctx.restore();
    const flame=ctx.createLinearGradient(216,295,216,204);
    flame.addColorStop(0,'#fff3aa');
    flame.addColorStop(.55,'#ff9d47');
    flame.addColorStop(1,'#ba392300');
    ctx.lineCap='round';
    for(const side of [-1,1]){
      const lift=11+rise*(side===1?69:57);
      ctx.beginPath();
      ctx.moveTo(216+side*10,291);
      ctx.bezierCurveTo(216-side*12,276,216+side*(20+rise*33),287-lift*.56,216+side*32,290-lift);
      ctx.strokeStyle=flame;
      ctx.shadowColor='#e95728';
      ctx.shadowBlur=11;
      ctx.lineWidth=3.6-progress*2;
      ctx.stroke();
    }
    for(let i=0;i<2;i++){
      const r=8+rise*(49-i*11);
      ctx.beginPath();
      ctx.ellipse(216,287-rise*13,r,r*.44,-.28,i*Math.PI+rise, i*Math.PI+rise+2.45);
      ctx.strokeStyle=i?'#ffad4e':'#ffde8d';
      ctx.shadowColor='#ff752e';
      ctx.shadowBlur=9;
      ctx.lineWidth=1.6-progress;
      ctx.stroke();
    }
    ctx.shadowBlur=0;
    for(let i=0;i<27;i++){
      const angle=i*2.399;
      const radius=rise*(23+i%5*8);
      const x=216+Math.cos(angle)*radius;
      const y=289+Math.sin(angle)*radius*.61-rise*(22+i%4*5);
      ctx.save();
      ctx.translate(x,y);
      ctx.rotate(angle);
      ctx.fillStyle=i%3===0?'#fff1b7':'#ffc464';
      ctx.fillRect(-1,-.55,2+i%3,.9);
      ctx.restore();
    }
    this.drawSealLightning(progress);
    ctx.restore();
  }

  drawSealLightning(progress: number) {
    const {ctx}=this;
    const paths=[
      [[228,284],[245,269],[242,261],[269,241],[263,231],[276,218]],
      [[198,290],[177,271],[179,260],[155,249],[162,237],[147,223]],
      [[212,269],[217,255],[211,246],[225,231],[219,218],[231,202]],
    ];
    ctx.save();
    ctx.globalAlpha*=Math.max(0,1-progress*2.4);
    ctx.strokeStyle='#fff6b5';
    ctx.shadowColor='#ff8f37';
    ctx.shadowBlur=12;
    ctx.lineWidth=1.25;
    for(const points of paths){
      const length=1+Math.ceil(Math.min(1,progress*5)*(points.length-1));
      ctx.beginPath();
      ctx.moveTo(points[0][0],points[0][1]);
      for(const [x,y] of points.slice(1,length))ctx.lineTo(x,y);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawTalisman(sheet: HTMLImageElement,elapsed: number) {
    const {ctx,canvas}=this;
    const poses=ContestMotion.brushPoses;
    const last=poses.at(-1)!;
    const nextIndex=poses.findIndex(pose=>pose.time>=elapsed && pose!==poses[0]);
    const from=poses[nextIndex-1];
    const to=poses[nextIndex];
    const progress=(elapsed-from.time)/(to.time-from.time);
    const t=to.pressure?progress:progress*progress*(3-2*progress);
    const {x,y,angle}=this.brushPoint(from,to,t);

    // The desk and paper share a single, fixed raster for every pose.
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(sheet,0,0,canvas.width,canvas.height,0,0,canvas.width,canvas.height);
    for(let index=1;index<=nextIndex;index++){
      if(poses[index].pressure) this.drawInk(poses[index-1],poses[index],index===nextIndex?t:1);
    }
    if(to.pressure) this.drawTalismanLight(x,y,.2+.8*elapsed/ContestMotion.sealTime,elapsed);

    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.drawImage(sheet,420,0,116,14,0,-7,116,14);
    ctx.restore();
    if(elapsed>ContestMotion.sealTime && elapsed<last.time) this.drawSealBurst(elapsed);
    canvas.dataset.frame=String(1+Math.floor(7*elapsed/last.time));
  }

  animate(duration: number,draw: (elapsed: number) => void,signal: AbortSignal) {
    return new Promise<void>(resolve=>{
      let started: number | undefined;
      const tick=(now: number)=>{
        if(signal.aborted){resolve();return;}
        started??=now;
        const elapsed=Math.min(now-started,duration);
        draw(elapsed);
        if(elapsed<duration) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  async play(art: CraftStat,signal: AbortSignal) {
    const sheet=await this.load(art);
    if(signal.aborted) return;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(art==='talisman'){
      const duration=ContestMotion.brushPoses.at(-1)!.time;
      if(reduced) this.drawTalisman(sheet,duration);
      else await this.animate(duration,elapsed=>this.drawTalisman(sheet,elapsed),signal);
      return;
    }
    const frameTime=art==='formation'?ContestMotion.formationFrameTime:ContestMotion.frameTime;
    const frames=reduced?[art==='formation'?frameTime.length-1:0]:frameTime.keys();
    for(const frame of frames){
      if(signal.aborted) return;
      this.draw(sheet,frame);
      await new Promise(resolve => setTimeout(resolve,reduced?110:frameTime[frame]));
    }
    const keepFinalPose=art==='formation' || (!reduced && art!=='forging');
    if(signal.aborted) return;
    this.draw(sheet,keepFinalPose?frameTime.length-1:0);
  }
}
