import type { CityArrivalPrompt, ChoiceSpec } from '../engine/prompts';
import { assetCssUrl, assetUrl } from '../data/assetUrl';
import { REALMS } from '../data/generals';
import { STAT_NAMES } from '../data/items';
import { ownerName } from '../faction/Faction';
import { fmtStones } from '../game/Currency';
import { GARRISON_LIMIT, garrisonOf } from '../game/GameState';
import type { City, CraftStat, GameState, General, Lord } from '../game/types';
import { garrisonPower } from '../systems/CitySystem';
import { attack, craft, defense, maxHp, power } from '../systems/GeneralSystem';
import { portraitBigUrl, portraitUrl } from './Icons';
import './city-arrival.css';

const ART = 'art/city-arrival/';
const CRAFTS: CraftStat[] = ['alchemy', 'forging', 'talisman', 'formation'];
const ACTIONS = { duel: '單挑', contest: '比試', siege: '攻城', pay: '繳費' } as const;
const stat = (label: string, field: string, className = '') =>
  `<div class="${className}"><dt>${label}</dt><dd data-field="${field}"></dd></div>`;
const number = (value: number) => value.toLocaleString('en-US');

export class CityArrivalView {
  private readonly dialog = document.createElement('dialog');

  constructor(root: HTMLElement) {
    this.dialog.className = 'ca-dialog';
    this.dialog.setAttribute('aria-labelledby', 'ca-city-name');
    this.dialog.addEventListener('cancel', (event) => event.preventDefault());
    for (const [key, file] of Object.entries({
      background: 'city-background.webp',
      curtain: 'city-curtain.webp',
      plaque: 'city-nameplate.webp',
      command: 'button-red.webp',
    })) this.dialog.style.setProperty(`--ca-${key}`, `url("${assetCssUrl(ART + file)}")`);
    root.append(this.dialog);
  }

  close() {
    this.dialog.close();
    this.dialog.replaceChildren();
  }

  ask(state: GameState, visitor: Lord, city: City, prompt: CityArrivalPrompt, choices: ChoiceSpec[]): Promise<number> {
    if (this.dialog.open) this.close();
    this.dialog.innerHTML = `
      <div class="ca-scene">
        <div class="ca-sky-extension" aria-hidden="true"></div>
        <div class="ca-city-stage">
          <svg class="ca-roof-color-filter" aria-hidden="true" focusable="false">
            <filter id="ca-blue-tiles" color-interpolation-filters="sRGB">
              <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -3.6 0 3.6 0 -.065" result="blueMask"/>
              <feComposite in="SourceGraphic" in2="blueMask" operator="in"/>
            </filter>
          </svg>
          <div class="ca-roof-color" aria-hidden="true"></div>
          <img class="ca-flag ca-flag-near" alt="">
          <img class="ca-flag ca-flag-far" alt="">
          <div class="ca-officer-shade" aria-hidden="true"></div>
          <div class="ca-hero-stage"><img alt="" decoding="async"></div>
          <section class="ca-city-notice" aria-label="城池資訊">
            <div class="ca-city-facts">
              <div class="ca-fee-line"><span class="ca-fee-label">過路費</span>
                <div class="ca-fee-amount"><div class="ca-fee-primary"><span data-field="fee-number"></span><small data-field="fee-unit"></small></div><div class="ca-fee-change"></div></div>
              </div>
              <dl>${stat('繁榮', 'prosperity')}${stat('守軍', 'soldiers')}${stat('戰力', 'city-power')}${stat('本城比試', 'contest')}</dl>
            </div>
          </section>
          <section class="ca-person" aria-label="駐將詳情" aria-live="polite">
            <p class="ca-empty-garrison">無駐將</p>
            <div class="ca-person-stats" hidden>
              <div class="ca-person-heading"><h3 data-field="general"></h3><span class="ca-realm" data-field="realm"></span></div>
              <dl class="ca-vital-stats">${stat('戰力', 'power', 'ca-power')}${stat('血量', 'hp')}</dl>
              <div class="ca-hp-track" aria-hidden="true"><span class="ca-hp-fill"></span></div>
              <dl class="ca-combat-stats">${stat('武力', 'attack')}${stat('防禦', 'defense')}</dl>
              <dl class="ca-craft-stats" aria-label="四藝">${CRAFTS.map((skill) => stat(STAT_NAMES[skill], skill, skill === city.contest ? 'ca-contest-stat' : '')).join('')}</dl>
            </div>
          </section>
          <div class="ca-garrison-title" id="ca-garrison-title">駐將</div>
          <div class="ca-garrison" role="group" aria-labelledby="ca-garrison-title"></div>
          <nav class="ca-commands" aria-label="城池行動"></nav>
        </div>
        <header class="ca-city-title"><div class="ca-city-title-copy"><h2 id="ca-city-name" tabindex="-1" data-field="city"></h2><span class="ca-owner" data-field="owner"></span></div></header>
      </div>
      <footer class="ca-consequences" data-field="consequences"></footer>`;

    const set = (field: string, value: string) => {
      this.dialog.querySelector<HTMLElement>(`[data-field="${field}"]`)!.textContent = value;
    };
    this.dialog.querySelector<HTMLElement>('.ca-scene')!.dataset.faction = city.owner;
    const flagUrl = assetUrl(ART + `flag-${city.owner}.webp`);
    for (const flag of this.dialog.querySelectorAll<HTMLImageElement>('.ca-flag')) flag.src = flagUrl;
    set('city', city.name);
    set('owner', ownerName(city.owner));
    set('prosperity', number(Math.round(city.prosperity)));
    set('soldiers', number(city.garrisonSoldiers));
    set('city-power', number(garrisonPower(state, city)));
    set('contest', STAT_NAMES[city.contest]);

    const [primary, ...change] = fmtStones(prompt.fee).split(' ');
    const digits = number(Number(primary.slice(0, -2)));
    set('fee-number', digits);
    set('fee-unit', primary.slice(-2));
    this.dialog.querySelector<HTMLElement>('.ca-fee-primary')!.style.setProperty('--ca-fee-size', `${Math.min(4.74, 22 / digits.length)}cqw`);
    this.dialog.querySelector('.ca-fee-change')!.textContent = change.join('　');
    const shortage = prompt.fee * 2 > visitor.stones;
    const consequences = this.dialog.querySelector<HTMLElement>('.ca-consequences')!;
    consequences.classList.toggle('ca-warning', shortage);
    set('consequences', `戰敗須付雙倍過路費 ${fmtStones(prompt.fee * 2)}${shortage ? '。靈石不足時會先變賣城池，再以隨行武將抵債，只剩主公時將破產。' : ''}`);

    const hero = this.dialog.querySelector<HTMLImageElement>('.ca-hero-stage img')!;
    const stats = this.dialog.querySelector<HTMLElement>('.ca-person-stats')!;
    const empty = this.dialog.querySelector<HTMLElement>('.ca-empty-garrison')!;
    const hpTrack = this.dialog.querySelector<HTMLElement>('.ca-hp-track')!;
    const slots = this.dialog.querySelector('.ca-garrison')!;
    const guards = garrisonOf(state, city).filter(Boolean);
    const showGuard = (general: General, selected: HTMLButtonElement) => {
      const life = maxHp(general);
      hero.src = portraitBigUrl(general);
      stats.hidden = false;
      empty.hidden = true;
      set('general', general.name);
      stats.style.setProperty('--ca-general-size', `${Math.min(3.03, 9.6 / general.name.length)}cqw`);
      set('realm', REALMS[general.realm] ?? '');
      set('power', number(power(general)));
      set('hp', `${number(general.hp)} / ${number(life)}`);
      set('attack', number(attack(general)));
      set('defense', number(defense(general)));
      for (const skill of CRAFTS) set(skill, number(craft(general, skill)));
      hpTrack.style.setProperty('--ca-hp', `${life > 0 ? Math.min(100, Math.max(0, general.hp / life * 100)) : 0}%`);
      for (const slot of slots.querySelectorAll('button:not(:disabled)')) slot.setAttribute('aria-pressed', String(slot === selected));
    };
    for (let i = 0; i < GARRISON_LIMIT; i++) {
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = 'ca-slot';
      const general = guards[i];
      slot.disabled = !general;
      slot.setAttribute('aria-label', general?.name ?? '駐將空格');
      if (general) {
        const image = document.createElement('img');
        image.alt = '';
        image.src = portraitUrl(general);
        slot.append(image);
        slot.onclick = () => showGuard(general, slot);
      }
      slots.append(slot);
    }
    const first = slots.querySelector<HTMLButtonElement>('button:not(:disabled)');
    if (guards[0] && first) showGuard(guards[0], first);

    return new Promise((resolve) => {
      const actions = this.dialog.querySelector('.ca-commands')!;
      for (const key of Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>) {
        const index = prompt.actions[key];
        const choice = choices[index];
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = ACTIONS[key];
        const unavailable = !choice || Boolean(choice.disabled);
        if (unavailable) button.setAttribute('aria-disabled', 'true');
        const description = unavailable ? choice?.reason : choice.sub;
        if (description) {
          const note = document.createElement('span');
          note.className = 'ca-command-note';
          note.textContent = description;
          note.id = `ca-action-${key}`;
          button.append(note);
          button.setAttribute('aria-label', ACTIONS[key]);
          button.setAttribute('aria-describedby', note.id);
        }
        if (!unavailable) button.onclick = () => {
          this.close();
          resolve(index);
        };
        actions.append(button);
      }
      this.dialog.showModal();
      this.dialog.querySelector<HTMLElement>('#ca-city-name')!.focus({ preventScroll: true });
    });
  }
}
