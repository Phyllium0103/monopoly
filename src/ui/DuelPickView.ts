import { assetCssUrl, assetUrl } from '../data/assetUrl';
import { passiveOf } from '../data/passives';
import type { DuelPickPrompt } from '../engine/prompts';
import type { GameState, General } from '../game/types';
import { canDuel, WOUNDED_HP } from '../systems/BattleSystem';
import { attack, craft, defense, maxHp, maxStamina, power } from '../systems/GeneralSystem';
import { STAT_NAMES } from '../data/items';
import { ContestMotion } from './ContestMotion';
import { portraitBigUrl } from './Icons';
import './duel-pick.css';
import './contest-pick.css';

const ART = 'art/duel-selection/';
const FRAME_MS = [72, 116, 53, 66, 88, 95, 111, 121];
const number = new Intl.NumberFormat('zh-Hant-TW');
const columns = [['name', '武將'], ['force', '武力'], ['guard', '防禦'], ['hp', '血量'], ['power', '戰力']] as const;
type SortKey = typeof columns[number][0];
type PickSortKey = SortKey | 'craft' | 'stamina';
const CONTEST = {
  alchemy: { action: '開爐', positions: [72, 62.7, 49, 9.9, 23.5, 33.4, 48.8] },
  forging: { action: '起錘', positions: [73, 64.2, 49, 8.1, 26.3, 34.6, 48.8] },
  talisman: { action: '落筆', positions: [24, 54.5, 40.5, 53, 20.05, 35.5, 42.7] },
  formation: { action: '啟陣', positions: [25.5, 63, 47, 56.7, 25.1, 36.7, 46.7] },
} as const;

interface PickOptions {
  readonly?: boolean;
  caption?: string;
  onSelect?: (index: number) => void;
  replay?: { index: number; automatic: boolean };
}

export class DuelPickView {
  private readonly dialog = document.createElement('dialog');
  private timer: number | undefined;
  private cancel: (() => void) | undefined;
  private resolve?: (answer: number | null) => void;
  private preview?: (index: number) => void;
  private animation?: AbortController;

  constructor(root: HTMLElement) {
    this.dialog.className = 'dp-dialog';
    this.dialog.setAttribute('aria-labelledby', 'dp-title');
    this.dialog.style.setProperty('--dp-courtyard', `url("${assetCssUrl(ART + 'courtyard.webp')}")`);
    this.dialog.style.setProperty('--dp-frames', `url("${assetCssUrl(ART + 'strike-frames.webp')}")`);
    this.dialog.addEventListener('cancel', event => {
      event.preventDefault();
      this.cancel?.();
    });
    // A non-modal spectator dialog must use the same physical coordinates as a modal pick.
    (root.ownerDocument.body ?? root).append(this.dialog);
  }

  close() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.cancel = undefined;
    this.animation?.abort();
    this.animation = undefined;
    this.preview = undefined;
    const resolve = this.resolve;
    this.resolve = undefined;
    this.dialog.onscroll = null;
    this.dialog.close();
    this.dialog.replaceChildren();
    resolve?.(null);
  }

  showSelection(index: number) {
    this.preview?.(index);
  }

  ask(generals: GameState['generals'], prompt: DuelPickPrompt, options: PickOptions = {}): Promise<number | null> {
    this.close();
    const candidates = prompt.generalIds.map((id, index) => ({ general: generals[id], index })).filter(entry => entry.general);
    if (!candidates.length) return Promise.resolve(null);
    const stat = prompt.battle === 'duel' ? null : prompt.battle;
    const contest = stat ? CONTEST[stat] : null;
    const skill = stat ? STAT_NAMES[stat] : '';
    const action = contest?.action ?? '出戰';
    const primary = stat ? 'craft' : 'power';
    const displayColumns = stat ? [['name', '武將'], ['craft', skill], ['stamina', '體力']] as const : columns;
    this.dialog.classList.toggle('dp-spectating', !!options.readonly);
    this.dialog.innerHTML = `
      <article class="dp-stage"${stat ? ` data-contest="${stat}"` : ''}>
        <header class="dp-title"><h2 id="dp-title" tabindex="-1">${stat ? skill + '比試' : '選擇單挑武將'}</h2><p class="dp-pick-caption" hidden></p></header>
        <button type="button" class="dp-back-clasp" aria-label="返回上一頁" title="返回上一頁"${options.readonly ? ' hidden' : ''}></button>
        <section class="dp-roster" aria-labelledby="dp-roster-title">
          <h3 id="dp-roster-title">${prompt.side === 'defender' ? '守城武將' : '隨行武將'}</h3>
          <div class="dp-table-area">
            <table>
              <colgroup>${stat ? '<col class="dp-name-col"><col class="dp-combat-col"><col class="dp-life-col">' : '<col class="dp-name-col"><col class="dp-combat-col"><col class="dp-combat-col"><col class="dp-life-col"><col class="dp-power-col">'}<col class="dp-passive-col"></colgroup>
              <thead><tr>${displayColumns.map(([key, label]) => `<th scope="col"${key === primary ? ' aria-sort="descending"' : ''}><button type="button" data-sort="${key}">${label}</button></th>`).join('')}<th scope="col">被動</th></tr></thead>
              <tbody></tbody>
            </table>
          </div>
        </section>
        <section class="dp-fighter-bay" aria-labelledby="dp-fighter-title">
          <h3 id="dp-fighter-title">出戰武將</h3>
          <div class="dp-foot-shadow" hidden></div>
          <img class="dp-fighter" alt="" hidden draggable="false">
        </section>
        <button type="button" class="dp-strike" aria-label="${action}" disabled>
          ${stat ? '<canvas class="dp-contest-motion" width="420" height="360" aria-hidden="true"></canvas>' : `<img src="${assetUrl(ART + 'strike.webp')}" alt="" draggable="false"><span class="dp-strike-motion" aria-hidden="true"></span>`}
          <span class="dp-strike-label">${action}</span>
        </button>
      </article>
      <div class="dp-passive-tip" id="dp-passive-tip" role="tooltip" hidden><strong></strong><span></span></div>`;

    const get = <T extends HTMLElement>(selector: string) => this.dialog.querySelector<T>(selector)!;
    const stage = get('.dp-stage');
    if (stat && contest) {
      stage.style.setProperty('--dp-courtyard', `url("${assetCssUrl('art/contest-selection/' + stat + '-roster.webp')}")`);
      const variables = ['stage-x', 'stage-y', 'stage-h', 'board-x', 'board-y', 'board-w', 'board-h'];
      variables.forEach((name, i) => stage.style.setProperty('--dp-' + name, contest.positions[i] + '%'));
    }
    const caption = get('.dp-pick-caption');
    caption.textContent = options.caption ?? '';
    caption.hidden = !options.caption;
    const tableArea = get('.dp-table-area');
    const list = get('tbody');
    const fighter = get<HTMLImageElement>('.dp-fighter');
    const shadow = get('.dp-foot-shadow');
    const fighterTitle = get('#dp-fighter-title');
    const strike = get<HTMLButtonElement>('.dp-strike');
    const motion = this.dialog.querySelector<HTMLElement>('.dp-strike-motion');
    const contestMotion = stat ? new ContestMotion(get<HTMLCanvasElement>('.dp-contest-motion')) : null;
    if (stat) contestMotion?.showIdle(stat);
    const back = get<HTMLButtonElement>('.dp-back-clasp');
    const tip = get('#dp-passive-tip');
    const headers = [...this.dialog.querySelectorAll<HTMLButtonElement>('button[data-sort]')];
    let chosen: number | undefined;
    let playing = false;
    let activePassive: HTMLElement | undefined;
    let sortKey: PickSortKey = primary;
    let direction = -1;

    const hidePassive = () => {
      activePassive?.removeAttribute('aria-describedby');
      activePassive = undefined;
      tip.hidden = true;
    };
    const showPassive = (target: HTMLElement, name: string, effect: string) => {
      hidePassive();
      activePassive = target;
      target.setAttribute('aria-describedby', tip.id);
      tip.querySelector('strong')!.textContent = name;
      tip.querySelector('span')!.textContent = effect;
      tip.hidden = false;
      const anchor = target.getBoundingClientRect();
      tip.style.left = `${Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, anchor.left))}px`;
      const below = anchor.bottom + tip.offsetHeight + 10 <= innerHeight;
      tip.style.top = `${below ? anchor.bottom + 7 : Math.max(8, anchor.top - tip.offsetHeight - 7)}px`;
    };
    tableArea.addEventListener('scroll', hidePassive);
    this.dialog.onscroll = hidePassive;

    function rowFor(g: General, index: number) {
      const life = maxHp(g);
      const eligible = stat !== null || canDuel(g);
      const stats = { force: attack(g), guard: defense(g), hp: life, power: power(g), craft: stat ? craft(g, stat) : 0, stamina: g.stamina };
      const row = document.createElement('tr');
      row.classList.toggle('unavailable', !eligible);
      row.innerHTML = `<th scope="row"><button class="dp-pick" type="button" aria-pressed="false"></button></th>
        ${stat ? `<td class="dp-power">${number.format(stats.craft)}</td><td>${number.format(g.stamina)} / ${number.format(maxStamina(g))}</td>` : `<td>${number.format(stats.force)}</td><td>${number.format(stats.guard)}</td>
        <td class="dp-hp"><span>${number.format(g.hp)} / ${number.format(life)}</span><i aria-hidden="true"><i></i></i></td>
        <td class="dp-power">${number.format(stats.power)}</td>`}<td><button type="button" class="dp-passive"></button></td>`;
      const health = row.querySelector<HTMLElement>('.dp-hp i i');
      if (health) health.style.width = `${life > 0 ? Math.max(0, Math.min(100, g.hp / life * 100)) : 0}%`;
      const pick = row.querySelector<HTMLButtonElement>('.dp-pick')!;
      pick.textContent = g.name;
      pick.disabled = !eligible || !!options.readonly;
      pick.title = stat ? '' : eligible
        ? [g.isLord && '主公戰死即敗北', g.hp < life * WOUNDED_HP && '血量偏低，易戰死'].filter(Boolean).join('。')
        : '血量不足，無法出戰';
      const passive = passiveOf(g);
      const passiveButton = row.querySelector<HTMLButtonElement>('.dp-passive')!;
      passiveButton.textContent = passive.name || '—';
      const effect = passive.effectText;
      passiveButton.disabled = !effect;
      if (effect) {
        for (const event of ['pointerenter', 'focus', 'click']) {
          passiveButton.addEventListener(event, () => showPassive(passiveButton, passive.name, effect));
        }
        for (const event of ['pointerleave', 'blur']) passiveButton.addEventListener(event, hidePassive);
      }
      const select = (retainTip = false) => {
        if (!eligible || playing || chosen === index) return;
        if (!retainTip) hidePassive();
        chosen = index;
        for (const entry of entries) {
          const active = entry.index === chosen;
          entry.row.classList.toggle('selected', active);
          entry.pick.setAttribute('aria-pressed', String(active));
        }
        fighter.src = portraitBigUrl(g);
        fighter.alt = g.name;
        fighter.hidden = shadow.hidden = false;
        fighterTitle.textContent = g.name;
        strike.disabled = !!options.readonly;
      };
      row.onclick = event => {
        if (options.readonly || !eligible || playing || chosen === index) return;
        select(event.target instanceof Element && !!event.target.closest('.dp-passive'));
        options.onSelect?.(index);
      };
      return { index, row, pick, name: g.name, stats, eligible, select };
    }

    const entries = candidates.map(({ general, index }) => rowFor(general, index));
    list.append(...entries.map(entry => entry.row));
    this.preview = index => {
      const entry = entries.find(candidate => candidate.index === index);
      entry?.select();
      if (entry && (entry.row.offsetTop < tableArea.scrollTop || entry.row.offsetTop + entry.row.offsetHeight > tableArea.scrollTop + tableArea.clientHeight)) {
        tableArea.scrollTop = Math.max(0, entry.row.offsetTop - tableArea.clientHeight / 2);
      }
    };
    const stroke = new Intl.Collator('zh-Hant-u-co-stroke');
    for (const header of headers) {
      header.onclick = () => {
        if (playing) return;
        hidePassive();
        const key = header.dataset.sort as PickSortKey;
        direction = sortKey === key ? -direction : key === 'name' ? 1 : -1;
        sortKey = key;
        for (const item of headers) item.parentElement!.removeAttribute('aria-sort');
        header.parentElement!.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
        const sorted = [...entries].sort((a, b) => direction * (key === 'name' ? stroke.compare(a.name, b.name) : a.stats[key] - b.stats[key]));
        list.append(...sorted.map(entry => entry.row));
        tableArea.scrollTop = 0;
      };
    }

    return new Promise(resolve => {
      this.resolve = resolve;
      const finish = (answer: number | null) => {
        this.resolve = undefined;
        this.close();
        resolve(answer);
      };
      this.cancel = () => { if (!playing) finish(null); };
      if (!options.readonly) back.onclick = this.cancel;
      else this.cancel = undefined;
      const confirm = () => {
        if (chosen === undefined || playing) return;
        const selection = chosen;
        hidePassive();
        playing = true;
        back.disabled = true;
        strike.classList.add('playing');
        strike.setAttribute('aria-busy', 'true');
        get('.dp-strike-label').hidden = true;
        if (stat && contestMotion) {
          const animation = this.animation = new AbortController();
          void contestMotion.play(stat, animation.signal).catch(error => console.warn('比試動畫載入失敗', error)).then(() => {
            if (!animation.signal.aborted) finish(selection);
          });
          return;
        }
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const show = (i: number) => {
          motion!.style.backgroundPosition = `${i % 4 / 3 * 100}% ${Math.floor(i / 4) * 100}%`;
          motion!.dataset.frame = String(i + 1);
          const compression = i === 3 ? .968 : i === 4 ? .982 : i === 5 ? 1.013 : 1;
          strike.style.setProperty('--strike-compression', String(compression));
          this.timer = window.setTimeout(() => {
            if (reduced || i === FRAME_MS.length - 1) finish(selection);
            else show(i + 1);
          }, reduced ? 110 : FRAME_MS[i]);
        };
        show(reduced ? 4 : 0);
      };
      strike.onclick = confirm;
      if (options.readonly) this.dialog.show();
      else {
        this.dialog.showModal();
        get('#dp-title').focus({ preventScroll: true });
      }
      if (options.replay) {
        const { index, automatic } = options.replay;
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        const scan = automatic && !reduced ? entries.filter(entry => entry.eligible && entry.index !== index).slice(0, 2).map(entry => entry.index) : [];
        scan.push(index);
        const next = () => {
          this.showSelection(scan.shift()!);
          this.timer = window.setTimeout(scan.length ? next : confirm, scan.length ? 170 : reduced ? 50 : 270);
        };
        next();
      }
    });
  }

}
