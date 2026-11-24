import type { AlchemyPrompt } from '../engine/prompts';
import { alchemyTrial, ALCHEMY_HIDE_MS, ALCHEMY_LIMIT_MS, type AlchemyOutcome, type AlchemyRound, type AlchemyTrial } from '../systems/AlchemySystem';
import type { General } from '../game/types';
import { LORDS } from '../faction/Faction';
import { portraitBigUrl } from './Icons';
import './alchemy-contest.css';

const art = (file: string) => import.meta.env.BASE_URL + 'art/alchemy-contest/' + file;
const markup = `<section class="kiln-stage" aria-label="赤脈地火煉丹比試">
    <div class="arena-view">
      <img class="arena-background" src="${art('rift.webp')}" width="1672" height="941" alt="">
      <div class="station" style="--station-x: 27.5%">
        <canvas class="kiln-fire" width="512" height="512" aria-hidden="true"></canvas>
        <img class="rock-support" src="${art('rift-rocks.webp')}" alt="">
        <canvas class="cauldron" width="512" height="512" role="img" aria-label="左側青銅丹爐"></canvas>
      </div>
      <div class="station" style="--station-x: 73%">
        <canvas class="kiln-fire" width="512" height="512" aria-hidden="true"></canvas>
        <img class="rock-support" src="${art('rift-rocks.webp')}" alt="">
        <canvas class="cauldron" width="512" height="512" role="img" aria-label="右側青銅丹爐"></canvas>
      </div>
      <div class="arena-hud">
        <div class="combat-plate defender">
          <img src="${art('side-1-left.webp')}" alt="">
          <div class="combat-inscription"><span class="combat-role">守方</span><strong></strong></div>
        </div>
        <section class="timer" aria-label="煉丹計時器">
          <img class="timer-plate" src="${art('hanging-1.webp')}" alt="">
          <div class="target"><span>目標</span><strong id="alchemy-target"></strong><span>秒</span></div>
          <div class="clock" id="alchemy-clock"></div>
        </section>
        <div class="combat-plate attacker">
          <img src="${art('side-1-left.webp')}" alt="">
          <div class="combat-inscription"><strong></strong><span class="combat-role">攻方</span></div>
        </div>
      </div>
      <section class="opening-banner" id="alchemy-opening-banner" aria-labelledby="alchemy-opening-title" hidden>
        <img class="opening-board" src="${art('opening-board.webp')}" alt="">
        <canvas id="alchemy-opening-art" aria-hidden="true"></canvas>
        <canvas id="alchemy-opening-embers" aria-hidden="true"></canvas>
        <div class="opening-content">
          <h1 id="alchemy-opening-title">煉丹比試</h1>
          <div class="opening-portrait opening-portrait--defender"><img data-portrait="0" alt=""></div>
          <div class="opening-portrait opening-portrait--attacker"><img data-portrait="1" alt=""></div>
        </div>
        <div class="opening-match"><strong data-match="0"></strong><span>v.s.</span><strong data-match="1"></strong></div>
      </section>
      <div class="round-countdown" id="alchemy-round-countdown" role="timer" hidden>
        <canvas id="alchemy-countdown-art" width="200" height="248" aria-hidden="true"></canvas>
      </div>
      <div class="station-controls">
        <button type="button" class="kiln-action" id="alchemy-action" data-action="open" hidden disabled>開爐</button>
        <p id="alchemy-status" class="visually-hidden" role="status">丹爐載入中</p>
      </div>
    </div>
    <dialog id="alchemy-result" class="result" aria-labelledby="alchemy-result-title">
      <form class="result-panel" method="dialog">
        <img class="result-art" src="${art('alchemy-result-art.webp')}" alt="">
        <button class="result-close" aria-label="關閉結算" autofocus>×</button>
        <header class="result-heading">
          <div class="result-heading-copy">
            <h2 id="alchemy-result-title"></h2>
            <p class="result-target-line">目標 <strong id="alchemy-result-target"></strong> 秒</p>
          </div>
          <div class="result-portraits">
            <figure class="result-portrait" data-side="defender"><img data-portrait="0" alt=""></figure>
            <figure class="result-portrait" data-side="attacker"><img data-portrait="1" alt=""></figure>
          </div>
        </header>
        <table class="result-table" aria-label="雙方煉丹成績">
          <thead><tr id="alchemy-result-entrants"></tr></thead>
          <tbody id="alchemy-result-rows"></tbody>
        </table>
        <button type="button" class="primary" id="alchemy-continue">繼續</button>
      </form>
    </dialog>
  </section>`;
const countdownGlyphs = [
  '',
  'M67 72 105 36 119 36 119 182 149 194 149 207 56 207 56 194 86 182 86 79 62 93 57 86Z',
  'M44 76 62 47 88 33 126 33 150 47 161 72 156 97 138 120 83 177 133 177 156 160 165 163 153 207 37 207 37 187 105 113 125 87 125 72 114 61 94 60 74 76 60 94Z',
  'M48 53 78 33 123 32 148 46 158 68 150 91 131 108 153 121 166 148 163 173 146 194 117 208 77 207 50 194 34 168 54 152 72 172 90 180 112 177 128 165 128 145 116 135 77 131 77 108 111 100 124 84 124 69 113 60 92 60 72 69 61 83 42 72Z',
  'M104 34 140 34 140 134 161 134 161 158 140 158 140 184 157 196 157 207 89 207 89 196 105 184 105 158 35 158 35 138Z M105 79 70 134 105 134Z',
  'M54 34 155 34 145 62 78 62 74 94 105 89 134 98 154 116 166 143 161 169 146 192 116 207 79 208 49 193 34 169 54 153 72 171 90 179 113 177 128 165 132 146 122 130 104 121 71 123 51 132 41 120Z',
].map(path => new Path2D(path));
const openRest = 0;
const closedRest = 4;
const lidClosingFrames = [2, 3];
const lidClosingTime = 190;
const openingPoses = [closedRest, 9, 10, 11, openRest];
const openingTimes = [42, 71, 93, 102];
const pressurePoses = [[5, 6, 7, 8, closedRest], [5, 7, 8, closedRest]];
const pressureTimes = [78, 99, 78, 93];
const spriteColumns = 4;
const fireFrameSize = 192;
const fireDrawSize = 356;
const fireSpriteBase = 174;
const fireBaseY = 481;
const fireFrameTimes = [66, 60, 56, 57, 53, 60, 62, 56, 57, 61, 66, 58, 55, 64, 68, 69];

const bannerFrames = [0,55,116,182,254,348];
const emberFrames = [0,66,149,237,323,417];
function frameAt(times: number[], elapsed: number): number {
  const next = times.findIndex(time => elapsed < time);
  return next < 0 ? times.length - 1 : next - 1;
}
const digitSegments = ['abcdef','bc','abdeg','abcdg','bcfg','acdfg','acdefg','abc','abcdefg','abcdfg'];
const seconds = (ms: number) => (ms / 1000).toFixed(2);
type Side = 'a' | 'b';
type Figures = [defender: General, attacker: General];

interface Station {
  kiln: HTMLCanvasElement;
  fire: HTMLCanvasElement;
  burning: boolean;
  fireFrame: number;
  fireTimer: number;
  fireHue: number;
  colorAnimation?: Animation;
  pressure?: { frames: number[]; next: number; tempo: number };
  nextPressureAt: number;
  opening?: { frames: number[]; times: number[]; start: number };
}

export class AlchemyView {
  private screen?: ReturnType<typeof createScreen>;

  constructor(private readonly root: HTMLElement) {}

  ask(prompt: AlchemyPrompt, figures: Figures): Promise<number | null> {
    this.close();
    this.screen = createScreen(this.root, prompt.round, figures, prompt.side, prompt);
    return this.screen.input;
  }

  async result(outcome: AlchemyOutcome, figures: Figures, side: Side): Promise<void> {
    if (!this.screen?.matches(outcome.round)) {
      this.close();
      this.screen = createScreen(this.root, outcome.round, figures, side);
    }
    const screen = this.screen;
    await screen.reveal(outcome);
    if (this.screen === screen) this.close();
  }

  cancelInput() {
    if (this.screen && !this.screen.submitted()) this.close();
  }

  close() {
    this.screen?.dispose();
    this.screen = undefined;
  }
}

function createScreen(parent: HTMLElement, round: AlchemyRound, figures: Figures, side: Side, prompt?: AlchemyPrompt) {
  const root = document.createElement('div');
  root.className = 'alchemy-screen';
  root.innerHTML = markup;
  parent.append(root);
  const byId = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>('#alchemy-'+name)!;
  const localIndex = side === 'a' ? 1 : 0;
  const stations = [...root.querySelectorAll<HTMLElement>('.station')].map((element,index): Station => {
    element.classList.toggle('active',index===localIndex);
    return {
      kiln: element.querySelector<HTMLCanvasElement>('.cauldron')!,
      fire: element.querySelector<HTMLCanvasElement>('.kiln-fire')!,
      burning: false, fireFrame: 0, fireTimer: 0, fireHue: 0, nextPressureAt: 0,
    };
  });
  const frameSize = stations[0].kiln.width;
  const clock = byId('clock');
  const action = byId<HTMLButtonElement>('action');
  const status = byId('status');
  const result = byId<HTMLDialogElement>('result');
  const proceed = byId<HTMLButtonElement>('continue');
  const banner = byId('opening-banner');
  const bannerCanvas = byId<HTMLCanvasElement>('opening-art');
  const emberCanvas = byId<HTMLCanvasElement>('opening-embers');
  const countdown = byId('round-countdown');
  const countdownCanvas = byId<HTMLCanvasElement>('countdown-art');
  const bannerContext = bannerCanvas.getContext('2d')!;
  const emberContext = emberCanvas.getContext('2d')!;
  const countdownContext = countdownCanvas.getContext('2d')!;
  const countdownSeconds = 3;
  const clockDisplay = document.createElement('span');
  clockDisplay.className = 'digital-time';
  clockDisplay.setAttribute('role','img');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const randomWord = new Uint32Array(1);
  const listeners = new AbortController();
  let phase: 'loading'|'banner'|'countdown'|'brewing'|'waiting'|'revealing'|'done' = 'loading';
  let disposed = false;
  let beganAt = 0, countdownEndsAt = 0, countdownNumber = 0, playerStoppedAt = 0;
  let frameId = 0, bannerAnimationId = 0, revealTimer = 0, deadlineTimer = 0;
  let clockLayout = '', displayedTime = '';
  let clockCells: HTMLElement[][] = [];
  let atlas: HTMLImageElement | undefined, fireAtlas: HTMLImageElement | undefined;
  let bannerAtlas: HTMLImageElement, emberAtlas: HTMLImageElement;
  let resolveInput!: (time: number | null) => void;
  let resolveResult: (() => void) | undefined;
  let finishReveal: (() => void) | undefined;
  const input = new Promise<number | null>(resolve => { resolveInput = resolve; });
  const player = side === 'a' ? round.attacker : round.defender;
  const targetMs = round.targetMs;
  byId('target').textContent = String(targetMs / 1000);
  const inscriptions = root.querySelectorAll('.combat-inscription');
  for (const [index,entry] of [round.defender,round.attacker].entries()) {
    const figure = figures[index];
    const inscription = inscriptions[index];
    const name = inscription.querySelector<HTMLElement>('strong')!;
    name.textContent = figure.name;
    name.style.color = LORDS[entry.lord].css;
    if (index === localIndex) {
      const role = inscription.querySelector('.combat-role')!;
      role.classList.add('is-player');
      const cue = document.createElement('span');
      cue.className = 'visually-hidden';
      cue.textContent = '，玩家操作';
      role.append(cue);
    }
    root.querySelectorAll<HTMLImageElement>('img[data-portrait="'+index+'"]').forEach(img=>{ img.src=portraitBigUrl(figure); });
    const nameOnBanner = root.querySelector<HTMLElement>('[data-match="'+index+'"]')!;
    nameOnBanner.textContent = figure.name;
    nameOnBanner.style.color = LORDS[entry.lord].css;
  }
  function load(name: string) {
    const image = new Image();
    image.src = art(name);
    return image.decode().then(() => image, () => undefined);
  }
  const ready = Promise.all([
    load('violet-kiln-fixed.webp'),load('kiln-single-plume.webp'),load('opening-strip.webp'),load('opening-embers.webp'),
  ]).then(([kilns,fire,strip,embers]) => {
    if (disposed) return;
    atlas = kilns;
    fireAtlas = fire;
    stations.forEach(station=>draw(openRest,station));
    if (!prompt) return;
    if (!strip || !embers) {
      beginCountdown();
      return;
    }
    bannerAtlas = strip;
    emberAtlas = embers;
    bannerCanvas.width = strip.naturalWidth;
    bannerCanvas.height = strip.naturalHeight / bannerFrames.length;
    emberCanvas.width = embers.naturalWidth;
    emberCanvas.height = embers.naturalHeight / emberFrames.length;
    phase = 'banner';
    playBanner();
  });
  showClock(0);

  function draw(frame: number, station: Station) {
    const canvas = station.kiln;
    if (Number(canvas.dataset.frame) === frame) return;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, frameSize, frameSize);
    if (!atlas) return;
    ctx.drawImage(atlas, frame % spriteColumns * frameSize, Math.floor(frame / spriteColumns) * frameSize,
      frameSize, frameSize, 0, 0, frameSize, frameSize);
    canvas.dataset.frame = String(frame);
  }

  function visualRandom(min: number, max: number) {
    const word = crypto.getRandomValues(randomWord)[0];
    return min + Math.floor((max - min + 1) * word / 2 ** 32);
  }

  function shiftFireColor(station: Station) {
    const fireCanvas = station.fire;
    const direction = visualRandom(0, 1) ? 1 : -1;
    const nextHue = station.fireHue + direction * visualRandom(65, 145);
    const animation = fireCanvas.animate(
      [{ filter: `hue-rotate(${station.fireHue}deg)` }, { filter: `hue-rotate(${nextHue}deg)` }],
      { duration: visualRandom(850, 1550), easing: 'ease-in-out', fill: 'forwards' },
    );
    station.colorAnimation = animation;
    animation.onfinish = () => {
      if (station.colorAnimation !== animation) return;
      station.fireHue = (nextHue + 360) % 360;
      fireCanvas.style.filter = `hue-rotate(${station.fireHue}deg)`;
      animation.cancel();
      shiftFireColor(station);
    };
  }

  function resetFireColor(station: Station) {
    station.colorAnimation?.cancel();
    station.colorAnimation = undefined;
    station.fireHue = 0;
    station.fire.style.removeProperty('filter');
  }

  function showFire(station: Station) {
    const fireCanvas = station.fire;
    const fireContext = fireCanvas.getContext('2d')!;
    clearTimeout(station.fireTimer);
    fireContext.clearRect(0, 0, frameSize, frameSize);
    if (!station.burning) {
      resetFireColor(station);
      delete fireCanvas.dataset.frame;
      return;
    }
    if (!fireAtlas) return;
    const frame = station.fireFrame;
    fireContext.drawImage(fireAtlas,
      frame % spriteColumns * fireFrameSize, Math.floor(frame / spriteColumns) * fireFrameSize,
      fireFrameSize, fireFrameSize, (frameSize - fireDrawSize) / 2,
      fireBaseY - fireSpriteBase * fireDrawSize / fireFrameSize, fireDrawSize, fireDrawSize);
    fireCanvas.dataset.frame = String(frame);
    if (!reducedMotion.matches) {
      if (!station.colorAnimation) shiftFireColor(station);
      station.fireTimer = window.setTimeout(() => {
        station.fireFrame = (frame + 1) % fireFrameTimes.length;
        showFire(station);
      }, fireFrameTimes[frame] + visualRandom(-7, 11));
    } else {
      resetFireColor(station);
    }
  }

  function schedulePressure(station: Station, now: number) {
    station.pressure = undefined;
    station.nextPressureAt = now + visualRandom(510, 2250);
  }

  function showPressure(station: Station, now: number) {
    if (now < station.nextPressureAt) return;
    const pressure = station.pressure ??= {
      frames: pressurePoses[visualRandom(0, pressurePoses.length - 1)],
      next: 0,
      tempo: visualRandom(84, 127) / 100,
    };
    draw(pressure.frames[pressure.next++], station);
    if (pressure.next === pressure.frames.length) {
      schedulePressure(station, now);
    } else {
      station.nextPressureAt = now + pressureTimes[pressure.next - 1] * pressure.tempo;
    }
  }

  function drawDigits(value: string) {
    const layout = value.replace(/[0-9]/g, '0');
    if (layout !== clockLayout) {
      clockLayout = layout;
      clockDisplay.replaceChildren();
      clockCells = [...layout].map(character => {
        const cell = document.createElement('span');
        cell.className = character === '.' ? 'digital-point' : character === ':' ? 'digital-colon' : 'digital-digit';
        cell.setAttribute('aria-hidden', 'true');
        const bars = [...(character === '.' || character === ':' ? '' : 'abcdefg')].map(segment => {
          const bar = document.createElement('i');
          bar.className = 'seg seg-' + segment;
          cell.append(bar);
          return bar;
        });
        clockDisplay.append(cell);
        return bars;
      });
    }
    [...value].forEach((character, index) => {
      const lit = character === '-' ? 'g' : digitSegments[Number(character)] ?? '';
      clockCells[index].forEach((bar, i) => bar.classList.toggle('lit', lit.includes('abcdefg'[i])));
    });
    clockDisplay.setAttribute('aria-label', value);
    if (clockDisplay.parentNode !== clock) clock.replaceChildren(clockDisplay);
  }

  function showClock(ms: number, score: number | null = null) {
    const revealed = score !== null;
    const hidden = ms >= ALCHEMY_HIDE_MS && !revealed;
    const value = hidden ? '--:--' : (revealed ? seconds(ms) : seconds(Math.floor(ms / 10) * 10)).padStart(5, '0');
    clock.dataset.reading = revealed ? 'recorded' : hidden ? 'hidden' : 'running';
    if (revealed) {
      clock.dataset.grade = score === 100 ? 'perfect' : score >= 80 ? 'green' : score >= 60 ? 'yellow' : 'red';
    } else {
      delete clock.dataset.grade;
    }
    if (displayedTime === value) return;
    displayedTime = value;
    drawDigits(value);
  }

  function beginCountdown() {
    if (phase !== 'banner' && phase !== 'loading') return;
    cancelAnimationFrame(bannerAnimationId);
    banner.hidden = true;
    banner.classList.remove('is-readable', 'is-leaving');
    phase = 'countdown';
    countdownEndsAt = performance.now() + countdownSeconds * 1000;
    countdownNumber = 0;
    countdown.hidden = false;
    status.textContent = countdownSeconds + ' 秒後開煉';
    drawCountdown(countdownSeconds);
    frameId = requestAnimationFrame(animate);
  }

  function playBanner() {
    banner.hidden = false;
    emberContext.clearRect(0, 0, emberCanvas.width, emberCanvas.height);
    const still = reducedMotion.matches;
    const holdUntil = still ? 1300 : 2260;
    const startedAt = performance.now();
    let displayedFrame = -1;
    let displayedEmber = -1;

    function tick(now: number) {
      const elapsed = now - startedAt;
      if (elapsed >= holdUntil + (still ? 0 : 260)) {
        beginCountdown();
        return;
      }
      const frame = still ? bannerFrames.length - 1
        : Math.min(displayedFrame + 1, frameAt(bannerFrames, elapsed));
      if (frame >= 0 && frame !== displayedFrame) {
        const { width, height } = bannerCanvas;
        bannerContext.clearRect(0, 0, width, height);
        bannerContext.drawImage(bannerAtlas, 0, frame * height, width, height, 0, 0, width, height);
        displayedFrame = frame;
      }
      if (!still) {
        const emberFrame = Math.min(displayedEmber + 1, frameAt(emberFrames, elapsed));
        if (emberFrame >= 0 && emberFrame !== displayedEmber) {
          const { width, height } = emberCanvas;
          emberContext.clearRect(0, 0, width, height);
          emberContext.drawImage(emberAtlas, 0, emberFrame * height, width, height, 0, 0, width, height);
          displayedEmber = emberFrame;
        }
      }
      if (still || elapsed >= 245) banner.classList.add('is-readable');
      if (elapsed >= holdUntil) banner.classList.add('is-leaving');
      bannerAnimationId = requestAnimationFrame(tick);
    }

    tick(startedAt);
  }

  function drawCountdown(number: number) {
    if (countdownNumber === number) return;
    countdownNumber = number;
    countdown.setAttribute('aria-label', '開煉倒數 ' + number + ' 秒');
    const ctx = countdownContext;
    const glyph = countdownGlyphs[number];
    const metal = ctx.createLinearGradient(0, 33, 0, 209);
    metal.addColorStop(0, '#fff4cd');
    metal.addColorStop(.42, '#ffc87a');
    metal.addColorStop(.63, '#f2a651');
    metal.addColorStop(1, '#ba583e');
    ctx.clearRect(0, 0, countdownCanvas.width, countdownCanvas.height);
    ctx.lineJoin = 'round';
    ctx.save();
    ctx.shadowColor = '#f0803ab0';
    ctx.shadowBlur = 25;
    ctx.strokeStyle = '#66302b';
    ctx.lineWidth = 13;
    ctx.stroke(glyph);
    ctx.restore();
    ctx.strokeStyle = '#4a231e';
    ctx.lineWidth = 11;
    ctx.stroke(glyph);
    ctx.strokeStyle = '#ffd392';
    ctx.lineWidth = 2.5;
    ctx.stroke(glyph);
    ctx.fillStyle = metal;
    ctx.fill(glyph, 'evenodd');
    if (!reducedMotion.matches) {
      countdownCanvas.animate([{ opacity: .4, transform: 'scale(1.13)' }, { opacity: 1, transform: 'scale(1)' }],
        { duration: 220, easing: 'cubic-bezier(.2,.7,.2,1)' });
    }
  }

  function beginOpening(station: Station, now: number) {
    station.burning = false;
    showFire(station);
    if (reducedMotion.matches) {
      draw(openRest, station);
      return;
    }
    const pressure = station.pressure;
    const tail = pressure ? [Number(station.kiln.dataset.frame), ...pressure.frames.slice(pressure.next, -1)] : [];
    station.opening = {
      frames: [...tail, ...openingPoses],
      times: [...tail.map(() => 46), ...openingTimes],
      start: now,
    };
  }

  function animateOpening(station: Station, now: number) {
    if (!station.opening) return;
    const { frames, times, start } = station.opening;
    let elapsed = now - start;
    let index = 0;
    while (index < times.length && elapsed >= times[index]) elapsed -= times[index++];
    draw(frames[index], station);
    if (index === times.length) station.opening = undefined;
  }

  function setAction(text: string, disabled = false) {
    action.textContent = text;
    action.disabled = disabled;
    action.dataset.action = disabled ? 'wait' : 'open';
  }

  function start(now: number) {
    countdown.hidden = true;
    phase = 'brewing';
    beganAt = now;
    deadlineTimer = window.setTimeout(() => finish(beganAt + ALCHEMY_LIMIT_MS), ALCHEMY_LIMIT_MS);
    for (const station of stations) {
      draw(closedRest,station);
      station.burning = true;
      station.fireFrame = 0;
      showFire(station);
      schedulePressure(station,now);
    }
    action.hidden = false;
    setAction('開爐');
    status.textContent = '可點擊開爐或按空白鍵';
  }

  function animate(now: number) {
    if (disposed) return;
    if (phase === 'countdown') {
      const remaining = countdownEndsAt - now;
      if (remaining > 0) {
        drawCountdown(Math.ceil(remaining / 1000));
        if (remaining <= lidClosingTime && !reducedMotion.matches) {
          const index = remaining > lidClosingTime / 2 ? 0 : 1;
          stations.forEach(station=>draw(lidClosingFrames[index],station));
        }
      } else start(now);
    }
    if (phase === 'brewing') {
      if (now - beganAt >= ALCHEMY_LIMIT_MS) finish(beganAt + ALCHEMY_LIMIT_MS);
      else showClock(now - beganAt);
    }
    for (const station of stations) {
      if (station.burning && !reducedMotion.matches) showPressure(station,now);
      if (station.opening) animateOpening(station,now);
    }
    if (phase === 'revealing' && stations.every(station=>!station.opening)) phase = 'done';
    if (phase !== 'done') frameId = requestAnimationFrame(animate);
  }

  function finish(at: number) {
    if (phase !== 'brewing') return;
    clearTimeout(deadlineTimer);
    const attempt = alchemyTrial(Math.min(at,performance.now()) - beganAt,targetMs,player.skill);
    phase = 'waiting';
    playerStoppedAt = performance.now();
    showClock(attempt.elapsedMs,attempt.score);
    setAction(prompt?.opponentComputer ? '比試結算' : '等待對方',true);
    status.textContent = '本次開爐得分 '+attempt.score+' 分';
    beginOpening(stations[localIndex],playerStoppedAt);
    resolveInput(attempt.elapsedMs);
  }

  function showResults(outcome: AlchemyOutcome) {
    const trials = [outcome.defense,outcome.attack];
    const winnerIndex = outcome.winner === 'draw' ? -1 : outcome.winner === 'b' ? 0 : 1;
    result.dataset.winner = winnerIndex < 0 ? 'tie' : winnerIndex === 0 ? 'defender' : 'attacker';
    const title = byId('result-title');
    if (winnerIndex < 0) title.textContent = '雙方平手';
    else {
      const winner = document.createElement('span');
      winner.className = 'result-outcome';
      winner.textContent = '勝出';
      title.replaceChildren(figures[winnerIndex === 0 ? 0 : 1].name,winner);
    }
    byId('result-target').textContent = String(targetMs / 1000);
    const entrants = byId('result-entrants');
    const empty = document.createElement('td');
    entrants.replaceChildren(empty);
    for (const [index, figure] of figures.entries()) {
      const name = document.createElement('th');
      name.scope = 'col';
      name.className = index === 0 ? 'defender-name' : 'attacker-name';
      name.textContent = figure.name;
      entrants.append(name);
    }

    const metrics: [string, (trial: AlchemyTrial) => string][] = [
      ['得分', trial => trial.score + ' 分'],
      ['開爐時間', trial => seconds(trial.elapsedMs) + ' 秒'],
      ['相差', trial => seconds(trial.errorMs) + ' 秒'],
      ['滿分範圍', trial => seconds(trial.lowerMs) + '–' + seconds(trial.upperMs) + ' 秒'],
    ];
    const rows = metrics.map(([label, format], rowIndex) => {
      const row = document.createElement('tr');
      const heading = document.createElement('th');
      heading.scope = 'row';
      heading.textContent = label;
      row.append(heading);
      for (const [index, trial] of trials.entries()) {
        const value = document.createElement('td');
        value.classList.toggle('winner', index === winnerIndex);
        value.textContent = format(trial);
        row.append(value);
      }
      if (rowIndex === 0) row.className = 'result-score';
      return row;
    });
    byId('result-rows').replaceChildren(...rows);

    setAction('比試結算',true);
    result.showModal();
    proceed.focus();
  }

  const signal = listeners.signal;
  action.addEventListener('pointerdown',event=> {
    if (event.isPrimary && event.button === 0) finish(event.timeStamp);
  },{signal});
  action.addEventListener('click',event=>finish(event.timeStamp),{signal});
  document.addEventListener('keydown',event=> {
    if (event.code !== 'Space' && !(event.key === 'Enter' && event.target === action)) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || result.open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (phase === 'brewing' && !event.repeat) finish(event.timeStamp);
  },{capture:true,signal});
  result.addEventListener('close',()=>resolveResult?.(),{signal});
  proceed.addEventListener('click',()=>result.close(),{signal});
  reducedMotion.addEventListener('change',()=>stations.forEach(showFire),{signal});

  return {
    input,
    matches: (other: AlchemyRound) => other.targetMs === targetMs && other.attacker.generalId === round.attacker.generalId && other.defender.generalId === round.defender.generalId,
    submitted: () => playerStoppedAt > 0,
    async reveal(outcome: AlchemyOutcome) {
      await ready;
      if (disposed) return;
      await new Promise<void>(resolve => {
        finishReveal = resolve;
        const earliest = playerStoppedAt ? playerStoppedAt + 850 : 0;
        revealTimer = window.setTimeout(resolve,Math.max(0,earliest - performance.now()));
      });
      if (disposed) return;
      const trial = side === 'a' ? outcome.attack : outcome.defense;
      showClock(trial.elapsedMs,trial.score);
      if (phase === 'waiting') {
        phase = 'revealing';
        beginOpening(stations[1-localIndex],performance.now());
      }
      await new Promise<void>(resolve => {
        resolveResult = resolve;
        showResults(outcome);
      });
    },
    dispose() {
      disposed = true;
      listeners.abort();
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(bannerAnimationId);
      clearTimeout(revealTimer);
      clearTimeout(deadlineTimer);
      for (const station of stations) {
        clearTimeout(station.fireTimer);
        station.colorAnimation?.cancel();
      }
      if (result.open) result.close();
      root.remove();
      resolveInput(null);
      finishReveal?.();
      resolveResult?.();
    },
  };
}
