import { receiveEquipment, bagHasRoom, moveBagItem, sortBagItems } from '../systems/EquipmentInventory';
import { RelicMap } from '../ui/RelicMap';
import { MATERIAL_GROUPS } from '../data/weaponCatalog';
import { materialLabel } from '../ui/MaterialArt';
import { materialIncome } from '../systems/MaterialSystem';
import { abilityReady, abilityUsers } from '../systems/GeneralAbilities';
import { sectDispatchFee } from '../systems/SectSystem';
import * as THREE from 'three';
import type { GameState, General, Item, Lord, LordId } from './types';
import { DEFAULT_ROUNDS, citiesOf, createGameState, currentLord, freeGenerals, garrisonOf, generalsOf, nextUid } from './GameState';
import { fmtProsperity, fmtStones } from './Currency';
import { SceneManager } from '../scene/SceneManager';
import type { PickMode } from '../scene/picking';
import { World } from '../world/World';
import { CharacterSprite } from '../character/CharacterSprite';
import { LORDS, LORD_IDS, ownerCss, ownerName } from '../faction/Faction';
import { canAttemptBreak } from '../systems/GeneralSystem';
import { GameUI, type ActionButton, type PartyIcon } from '../ui/GameUI';
import { Dialog } from '../ui/Dialog';
import { CityArrivalView } from '../ui/CityArrivalView';
import { DuelPickView } from '../ui/DuelPickView';
import { portraitUrl, preloadArt,prepareArtPack } from '../ui/Icons';
import { itemDisabledReason, itemUsers, itemGeneralTargets, itemLordTargets, itemCityTargets, ITEM_ELEMENTS, resolveItemTarget, type DirectItemTarget } from '../systems/DirectItems';
import { canUse, requirement } from '../systems/ItemSystem';
import type { ItemDockChoice } from '../ui/ItemDock';
import { ELEMENT_NAMES, itemName } from '../data/items';
import { GeneralsView } from '../ui/GeneralsView';
import { BattleView } from '../ui/BattleView';
import { AlchemyView } from '../ui/AlchemyView';
import { TalismanView } from '../ui/TalismanView.js';
import { ShopPanel } from '../ui/ShopView';
import { TrainingPanel } from '../ui/TrainingView';
import { academyAt, ACADEMY_NAMES } from '../systems/TrainingSystem';
import { DISPLAY_FACILITY_LOTS } from '../data/displayFacilities';
import { CasinoPanel } from '../ui/CasinoView';
import { HelpView } from '../ui/HelpView';
import { RankView } from '../ui/RankView';
import { TalentView } from '../ui/TalentView';
import { LordView } from '../ui/LordView';
import { showEndScreen, showStartScreen } from '../ui/Screens';
import { ARMOR_DEFS, ITEM_DEFS, STAT_NAMES, makeBeast, makeEquipment, makeItem, makeTechnique } from '../data/items';
import { TILE_INFO, hasCurrentBoard } from '../data/board';
import { RANK_METRICS, cityIncomeOf, cityRanks, cityToll, garrisonPower, toll } from '../systems/CitySystem';
import { inBottleneck, maxHp, maxStamina, power, expCap } from '../systems/GeneralSystem';
import { flameLayersFor } from '../data/realmFrames';
import { generalHoverInfo, generalHoverTable, itemTargetFocus, itemUserFocus, realmTag, type HoverFocus } from '../ui/GeneralInfo';
import { bindPassiveState } from '../data/passives';
import { Engine } from '../engine/Engine';
import { clearSoloSave, loadSoloSave, writeSoloSave } from './SoloSave';
import { previewAt, type DuelPickPrompt, type PrerollAction, type Prompt, type RosterAction } from '../engine/prompts';
import type { EngineView, LogKind, ViewEvent } from '../engine/view';
import type { DuelSnapshot } from '../engine/snapshots';
import type { Side } from '../systems/BattleSystem';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 等待本機玩家回答的抉擇（整備、選格子由行動列與地圖處理） */
interface ActivePrompt {
  lord: LordId;
  prompt: Prompt;
  resolve: (answer: unknown) => void;
}

/**
 * 遊戲畫面：3D 地圖、動畫、行動列與輸入。
 * 單機時在本機執行遊戲引擎；多人時只播放伺服器送來的事件，並把本機玩家的抉擇送回伺服器。
 */
export class Game {
  private sm: SceneManager;
  private world: World;
  private relicMap = new RelicMap(()=>this.answer({type:'roll'}));
  private ui: GameUI;
  private dialog: Dialog;
  private cityArrival: CityArrivalView;
  private duelPick: DuelPickView;
  private watchedPick: string | null = null;
  private generalsView: GeneralsView;
  private inspectRoster: GeneralsView;
  private battleView: BattleView;
  private alchemy: AlchemyView;
  private talisman: TalismanView;
  private shop: ShopPanel;
  private training: TrainingPanel;
  private casino: CasinoPanel;
  private help: HelpView;
  private rankView: RankView;
  private talentView: TalentView;
  private lordView: LordView;
  private state!: GameState;
  private engine: Engine | null = null;
  private sprites = new Map<LordId, CharacterSprite>();
  /** 本機玩家操控的主公 */
  private me: LordId = 'cao';
  /** 多人模式：抉擇送往伺服器，畫面由伺服器事件驅動 */
  private online: { onExit: () => void } | null = null;
  /** 單機：隨時開啟宗門調度時暫停遊戲 */
  private dispatchTask: Promise<void> | null = null;
  private token = 0;
  private hoverTile: number | null = null;
  private occupancyKey='';
  private mouse = { x: 0, y: 0 };
  private active: ActivePrompt | null = null;
  private itemDuel: Extract<Prompt,{kind:'duel'}> | null = null;
  private itemSending = false;
  private selectedItem: {uid:string;userId?:string;enemyLordId?:LordId;target:DirectItemTarget;stage:'user'|'target'|'element'|'destination'|'ownCity'} | null = null;
  private turnToast = '';
  /** 電腦託管中（單機） */
  private autoPlay = false;
  private endShown = false;
  /** 本局的畫面效果實作，交給引擎使用 */
  readonly view: EngineView;

  constructor(
    sceneRoot: HTMLElement,
    private uiRoot: HTMLElement,
  ) {
    this.sm = new SceneManager(sceneRoot);
    this.world = new World(this.sm.scene, this.sm.animator,()=>{this.sm.renderer.shadowMap.needsUpdate=true;});
    this.ui = new GameUI(uiRoot);
    this.dialog = new Dialog(uiRoot);
    this.cityArrival = new CityArrivalView(uiRoot);
    this.duelPick = new DuelPickView(uiRoot);
    this.generalsView = new GeneralsView(uiRoot);
    this.inspectRoster = new GeneralsView(uiRoot);
    this.battleView = new BattleView(uiRoot);
    this.alchemy = new AlchemyView(uiRoot);
    this.talisman = new TalismanView(uiRoot);
    this.shop = new ShopPanel(this.dialog, g => this.inspectRoster.inspectionCard(this.state,this.state.lords[this.me],g));
    this.training = new TrainingPanel(this.dialog);
    this.casino = new CasinoPanel(this.dialog);
    this.help = new HelpView(uiRoot);
    this.rankView = new RankView(uiRoot);
    this.talentView = new TalentView(uiRoot);
    this.talentView.onRequest = (r) => {
      if (this.active?.prompt.kind === 'preroll' && this.active.lord === this.me) this.answer({ type: 'talent', ...r } satisfies PrerollAction);
    };
    this.lordView = new LordView(uiRoot);
    this.lordView.facingText = (id) => this.facingText(this.state.lords[id]);
    this.ui.onLordDetails = () => this.lordView.open(this.state,this.me);
    this.ui.onLord = (id) => {if(this.selectedItem)this.pickItemLord(id);else if(id===this.me){this.inspectRoster.close();if(!this.generalsView.isOpen)this.openRoster();}else void this.inspectRoster.open(this.state,this.state.lords[id],{manage:false,free:false,inspect:true});};
    this.battleView.onItemGeneral = (id) => this.pickItemGeneral(id);
    this.battleView.generalById = id => this.state?.generals[id];
    this.ui.onHelp = () => this.help.open();
    this.ui.onRank = () => this.rankView.open(this.state);
    this.ui.onAuto = () => this.toggleAuto();
    this.ui.onCheat = () => this.cheat();
    this.rankView.onFocus = (cityId) => {
      const city = this.state.cities[cityId];
      this.sm.cameraController.focus(this.world.tilePosition(city.tile));
      this.hoverTile = city.tile;
      this.refresh();
    };
    this.view = this.createView();

    this.sm.setPickables(this.world.pickables);
    this.sm.onUpdate((dt, time) => {
      const occupancyKey=[...this.sprites.values()].filter(s=>s.group.visible).map(s=>[s.group.position.x,s.group.position.z].join(',')).join('|');
      if(this.state&&occupancyKey!==this.occupancyKey){this.occupancyKey=occupancyKey;this.world.setOccupied([...this.sprites.values()].filter(s=>s.group.visible).map(s=>{
        let closest=-1,distance=Infinity;
        for(const t of this.world.tiles){const d=Math.max(Math.abs(t.pos.x-s.group.position.x),Math.abs(t.pos.z-s.group.position.z));if(d<1.96&&d<distance){closest=t.index;distance=d;}}
        return closest;
      }).filter(i=>i>=0));}
      this.world.update(dt);
      for (const s of this.sprites.values()) s.update(dt, time);
    });
    this.sm.beforeRender=()=>this.world.updateVisibility(this.sm.camera,innerHeight);
    this.sm.onPick = (o) => this.handlePick(o);
    this.sm.onHover = (o, e) => {
      this.mouse = { x: e.clientX, y: e.clientY };
      this.handleHover(o);
    };
    // 右鍵拖曳是平移視角；只有「沒有拖曳的右鍵點擊」才算取消選格
    const canvas = this.sm.renderer.domElement;
    let rightDown: { x: number; y: number } | null = null;
    let rightDragged = false;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) { rightDown = { x: e.clientX, y: e.clientY }; rightDragged = false; }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (rightDown && Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) > 5) rightDragged = true;
    });
    canvas.addEventListener('contextmenu', () => {
      if(!rightDragged&&this.selectedItem)this.cancelItem();
      if (!rightDragged && this.active?.prompt.kind === 'tile') this.answer(null);
      rightDown = null;
      rightDragged = false;
    });
    this.ui.onSpeed = (s) => (this.sm.timeScale = this.dispatchTask ? 0 : s);

    window.addEventListener('keydown', (e) => {
      if (!this.state || this.state.over || this.dialog.isOpen || this.dispatchTask) return;
      if(e.key==='Escape'&&this.selectedItem){e.preventDefault();this.cancelItem();return;}
      if ((e.key === ' ' || e.key === 'Enter') && (e.target as HTMLElement)?.tagName === 'BUTTON') e.preventDefault();
      if (e.key === ' ' && this.active?.prompt.kind === 'preroll') {
        e.preventDefault();
        // 擲骰鈕被其他頁面蓋住（隱藏）時，空白鍵也不擲骰
        if (getComputedStyle(document.querySelector('.roll-btn')!).visibility === 'hidden') return;
        this.answer({ type: 'roll' } satisfies PrerollAction);
      }
      if (e.key === 'Escape' && this.active?.prompt.kind === 'tile') this.answer(null);
    });
  }

  async prepare(progress:(value:number,label:string)=>void){
    // Independent downloads run together so high-latency networks pay the round trips once.
    const tasks=[this.world.prepare(),prepareArtPack(),CharacterSprite.prepareLordArt(this.sm.renderer),this.ui.prepareAssets()];
    let done=0;progress(5,'準備山河、物品與主公');
    await Promise.all(tasks.map(task=>task.then(()=>progress(5+90*++done/tasks.length,`準備遊戲資源 ${done}/${tasks.length}`))));
    // Buildings, dice and full lord animations stream in behind the start screen; anything still missing loads on demand.
    void this.world.syncCities(createGameState('liu')).catch(error=>console.warn('Map models failed to load.',error));
    void this.world.preloadModels().then(()=>this.world.warmup(this.sm.renderer)).catch(error=>console.warn('Map model warmup failed.',error));
    void this.ui.preloadDeferredAssets().catch(error=>console.warn('Deferred assets failed to load.',error));
    this.sm.camera.updateMatrixWorld();
    this.world.updateVisibility(this.sm.camera,innerHeight);
    progress(96,'準備畫面與文字');
    await this.sm.renderer.compileAsync(this.sm.scene,this.sm.camera);
    this.sm.start();
  }

  private get speed() {
    return this.ui.speed;
  }

  /** 本機玩家目前是否由電腦託管 */
  private get auto() {
    return !this.online && this.autoPlay;
  }

  /** 多人模式入口（有設定連線伺服器時才有） */
  onMultiplayer: (() => void) | null = null;

  showStart() {
    this.sm.setRendering(false);
    this.ui.hide();
    const save = loadSoloSave();
    showStartScreen(this.uiRoot, (id, rounds) => this.start(id, rounds), () => this.help.open(), this.onMultiplayer ?? undefined,
      save ? { state: save.state, savedAt: save.savedAt, onContinue: () => this.resume(save.state) } : undefined);
  }

  // ───────────────────────── 開局 ─────────────────────────

  /** 單機開局 */
  start(player: LordId, maxRounds: number | null = DEFAULT_ROUNDS) {
    this.reset();
    this.me = player;
    this.setupBoard(createGameState(player, maxRounds));
    this.ui.log(`天地靈氣復甦，${LORDS[player].name}起兵逐鹿天下！${maxRounds === null ? '（無盡模式：主公真仙或最後存活者獲勝）' : `（${maxRounds} 輪後比總資產）`}`, 'turn');
    this.ui.log('擲骰沿道路前進，岔路依箭頭走並換方向；逆向停在岔路，下回合返回，途經岔路則隨機轉向：停在無主城池才能派將佔領，踏入他人城池須繳過路費或開戰。', 'info');
    this.runSolo();
  }

  /** 單機續玩：從存檔的那位主公回合開始接著進行 */
  resume(state: GameState) {
    this.reset();
    this.me = state.player;
    this.setupBoard(state);
    this.ui.log(`讀取存檔，從第 ${state.round} 輪・${LORDS[currentLord(state).id].name}的回合繼續。`, 'turn');
    this.runSolo();
  }

  /** 單機：在本機執行引擎；每位主公回合開始時自動存檔 */
  private runSolo() {
    const state = this.state;
    const engine = new Engine(state, {
      view: this.view,
      send: (lord, p) => this.promptUI(lord, p),
      isAuto: (id) => this.autoPlay && id === this.me,
      multiplayer: false,
      onSpectate: () => {
        this.ui.speed = 4;
        this.sm.timeScale = 4;
      },
    });
    this.engine = engine;
    let warned = false;
    void (async () => {
      while (!engine.stopped && !state.over) {
        if (!writeSoloSave(state) && !warned) {
          warned = true;
          this.ui.log('⚠️ 瀏覽器無法寫入存檔，本局關閉分頁後不能續玩。', 'bad');
        }
        if (!(await engine.step())) break;
      }
    })();
  }

  /** 清掉上一局的引擎、視窗與棋子 */
  private reset() {
    this.endShown = false;
    this.uiRoot.querySelector('.end-screen')?.remove();
    this.relicMap.hide();
    this.help.close();
    this.rankView.close();
    this.talentView.close();
    this.lordView.close();
    this.ui.hideReport();
    this.occupancyKey='';
    this.world.clearSpirits();
    this.token++;
    this.engine?.stop();
    this.engine = null;
    this.online = null;
    this.shownForks = null;
    this.autoPlay = false;
    this.ui.auto = false;
    this.active = null;
    this.dispatchTask = null;
    this.ui.setMusicVolume(0);
    this.shop.close();
    this.training.close();
    this.cityArrival.close();
    this.watchedPick = null;
    this.duelPick.close();
    this.casino.close();
    this.battleView.closeAll();
    this.alchemy.close();
    this.talisman.close();
    this.generalsView.close();
    this.inspectRoster.close();
    this.dialog.close();
    for (const s of this.sprites.values()) s.dispose();
    this.sprites.clear();
  }

  /** 依遊戲狀態擺好地圖、城池與主公棋子 */
  private setupBoard(state: GameState) {
    this.sm.setRendering(true);
    this.relicMap.hide();
    this.state = state;
    bindPassiveState(state);
    this.world.clearHighlights();
    this.world.setEventMarkers(state.merchantTile, state.banditTiles);
    this.world.syncSpirits(state.elementalSpirits ?? []);
    this.world.syncCities(state);
    for (const s of this.sprites.values()) s.dispose();
    this.sprites.clear();
    for (const id of LORD_IDS) {
      const s = new CharacterSprite({ id, name: LORDS[id].name, lord: id, role: '主公' });
      this.sm.scene.add(s.group);
      this.sprites.set(id, s);
      s.setGroundPosition(this.slotPosition(id, state.lords[id].position));
      s.group.visible = state.lords[id].alive;
    }
    this.sm.setPickables([...this.world.pickables, ...[...this.sprites.values()].map((s) => s.group)]);
    this.ui.reset();
    this.ui.show();
    const journey=state.lords[this.me].relicJourney;
    if(journey)this.relicMap.show(this.me,journey.steps,journey.lastResult);
    // 背景預先載入圖片，避免之後打開名冊、商店時圖片才一張張慢慢冒出來
    preloadArt(Object.values(state.generals).filter((g) => g.owner === this.me).map((g) => g.id));
    this.refresh();
  }

  private restart() {
    const online = this.online;
    this.reset();
    this.ui.hide();
    if (online) online.onExit();
    else this.showStart();
  }

  // ───────────────────────── 多人：由伺服器驅動 ─────────────────────────

  /** 進入多人對局：me 為本機玩家的主公 */
  startOnline(state: GameState, me: LordId, onExit: () => void) {
    if (!hasCurrentBoard(state)) {
      throw new Error('此房間使用舊版遊戲規則。突破系統已更新，請所有玩家更新網頁並建立新對局；舊存檔不轉換。');
    }
    this.reset();
    this.me = me;
    this.online = { onExit };
    this.setupBoard(state);
  }

  /** 換上伺服器最新的完整狀態；placeSprites 為 false 時棋子留在原地（接著要播放移動動畫） */
  syncOnlineState(state: GameState, placeSprites = true) {
    if (!this.online) return;
    // 接著要播放移動動畫：岔路箭頭先維持原本的方向，等棋子實際走到該岔路才換成新方向
    this.shownForks = placeSprites ? null : { ...(this.state?.forkDirections ?? state.forkDirections) };
    this.state = state;
    bindPassiveState(state);
    if (placeSprites) for (const id of LORD_IDS) {
      const s = this.sprites.get(id);
      if (!s) continue;
      s.setGroundPosition(this.slotPosition(id, state.lords[id].position));
      s.group.visible = state.lords[id].alive;
    }
    this.world.syncCities(state);
    this.world.setEventMarkers(state.merchantTile, state.banditTiles);
    // During replay, the syncSpirits event follows the final landing instead.
    if (placeSprites) this.world.syncSpirits(state.elementalSpirits ?? []);
    this.generalsView.refresh(state, state.lords[this.me]);
    this.inspectRoster.refresh(state, state.lords[this.me]);
    this.refresh();
  }

  /** 依序播放伺服器送來的畫面事件 */
  async playEvents(events: ViewEvent[]) {
    for (const e of events) {
      const fn = this.view[e.t] as (...a: unknown[]) => unknown;
      await fn.apply(this.view, e.a as unknown[]);
    }
  }

  /** 本機目前的狀態裡是否已有這位武將 */
  hasGeneral(id: string) {
    return !!this.state?.generals[id];
  }

  /** 伺服器要本機玩家回答的抉擇 */
  answerRemote(lord: LordId, prompt: Prompt, onSelection?: (index: number) => void): Promise<unknown> {
    return this.promptUI(lord, prompt, onSelection);
  }

  watchBattlePick(lord: LordId, prompt: DuelPickPrompt, seq: string, selection?: number) {
    if (this.watchedPick !== seq) {
      this.watchedPick = seq;
      void this.duelPick.ask(this.state.generals, prompt, { readonly: true, caption: `${LORDS[lord].name}正在選將` });
    }
    if (selection !== undefined) this.duelPick.showSelection(selection);
  }

  clearBattlePick() {
    if (this.watchedPick === null) return;
    this.watchedPick = null;
    this.duelPick.close();
  }

  updateWatchedBattlePick(seq: string, index: number) {
    if (this.watchedPick === seq) this.duelPick.showSelection(index);
  }

  /** 取消正在等待的抉擇（例如伺服器已由電腦代打） */
  cancelPrompt() {
    this.alchemy.cancelInput();
    this.talisman.cancelInput();
    if (this.active) {
      this.active = null;
      this.world.clearHighlights();
    }
    this.shop.close();
    this.training.close();
    this.cityArrival.close();
    this.watchedPick = null;
    this.duelPick.close();
    this.casino.close();
    this.dialog.close();
    this.generalsView.close();
    this.ui.stopRolling();
    if (this.state) this.refresh();
  }

  /** 多人播放動畫期間畫面上顯示的岔路箭頭（null 表示直接顯示目前狀態） */
  private shownForks: Record<number, number> | null = null;

  /** 多人：顯示等待誰行動 */
  setWaiting(text: string | null) {
    this.waitingText = text;
    this.refresh();
  }
  private waitingText: string | null = null;

  // ───────────────────────── 畫面效果（引擎呼叫） ─────────────────────────

  private createView(): EngineView {
    const sprite = (id: LordId) => this.sprites.get(id)!;
    const involved = (...ids: LordId[]) => ids.includes(this.me) && !this.auto;
    const general = (id: string): General => this.state.generals[id];
    return {
      log: (text: string, kind: LogKind = 'info') => this.ui.log(text, kind),
      toast: (text: string, to?: LordId) => {
        if (!to || to === this.me) this.ui.toast(text);
      },
      refresh: () => this.refresh(),
      syncCities: () => this.world.syncCities(this.state),
      setEventMarkers: () => this.world.setEventMarkers(this.state.merchantTile, this.state.banditTiles),
      syncSpirits: spirits => this.world.syncSpirits(spirits),
      beam: (lord: LordId, color?: number) => this.world.beamEffect(sprite(lord).group.position, color),
      capture: (tile: number, lord: LordId) => this.world.captureEffect(tile, LORDS[lord].color),
      focusTurn: (lord: LordId) => {
        this.ui.focusLord(lord);
        const journey=this.state.lords[lord].relicJourney;
        if(journey)this.relicMap.show(lord,journey.steps,journey.lastResult);else this.relicMap.hide();
        const s = sprite(lord);
        for (const x of this.sprites.values()) x.setSelected(x === s);
        this.sm.cameraController.focus(s.group.position);
      },
      hideLord: (lord: LordId) => {
        sprite(lord).group.visible = false;
      },
      placeLord: (lord: LordId, tile: number) => {
        const s = sprite(lord);
        this.world.beamEffect(s.group.position, 0xc9a0ff);
        s.setGroundPosition(this.slotPosition(lord, tile));
        this.world.beamEffect(s.group.position, 0xc9a0ff);
      },
      teleport: async (lord: LordId, tile: number) => {
        const s = sprite(lord);
        this.world.beamEffect(s.group.position, 0xc9a0ff);
        await this.view.wait(500);
        s.setGroundPosition(this.slotPosition(lord, tile));
        this.world.beamEffect(s.group.position, 0xc9a0ff);
        this.sm.cameraController.focus(s.group.position);
        await this.view.wait(500);
      },
      moveStep: async (lord: LordId, from: number, to: number) => {
        const s = sprite(lord);
        const start=this.state.tiles[from].pos,end=this.state.tiles[to].pos,dir={x:end.x-start.x,z:end.z-start.z};
        const right=this.sm.camera.matrixWorld.elements,screenDirection=dir.x*right[0]+dir.z*right[2];
        if(Math.abs(screenDirection)>0.001)s.setFacing(screenDirection<0?-1:1);
        const slot=LORD_IDS.indexOf(lord);
        await s.moveAlong([s.group.position.clone(), this.slotPosition(lord, to)], this.sm.animator, (p) => {
          const origin=this.world.tilePosition(from),destination=this.world.tilePosition(to);
          const marked=p.distanceToSquared(origin)<=p.distanceToSquared(destination)?from:to;
          this.world.setFacing(lord,LORDS[lord].color,marked,dir,slot);
          this.sm.cameraController.follow(p);
        });
        // 多人：棋子走到岔路，這座岔路的箭頭才換成新方向
        if (this.shownForks && this.state.tiles[to]?.links.length >= 3) {
          this.shownForks[to] = this.state.forkDirections[to];
          this.world.syncForkArrows(this.state, this.shownForks);
        }
      },
      movementDone: (lord:LordId)=>this.ui.movementDone(lord),
      relic: async (lord:LordId,step:number,active:boolean,text:string)=>{
        const s=this.sprites.get(lord);if(s)s.group.visible=this.state.lords[lord].alive;
        if(active)this.relicMap.show(lord,step,text);else this.relicMap.hide();this.relicMap.setReady(this.me,false);
        await sleep(180/this.speed);
      },
      rollDice: (lord: LordId, values: number[], bonus: number, multiplier: number) => this.ui.rollDice(values, bonus, multiplier, lord),
      wait: async (ms: number) => {
        if (ms > 0) await sleep(ms / this.speed);
        if (this.dispatchTask) await this.dispatchTask;
      },
      beginReport: () => this.ui.beginReport(),
      restartReport: () => this.ui.restartReport(),
      endReport: async (lord: LordId, round: number) => {
        const lines = this.ui.endReport();
        // 電腦託管時不彈出結果，免得高倍速下畫面一直被蓋住、按不到取消託管（結果仍可在天下紀事看到）
        if (this.auto) return;
        await this.ui.showReport(`${LORDS[lord].name}・第 ${round} 輪行動結果`, LORDS[lord].css, lines, Math.min(6000, 2000 + lines.length * 600) / this.speed);
      },
      battlePick: async (lord, prompt, index, automatic) => {
        if (!involved(lord, prompt.opponent) || (!automatic && lord === this.me)) return;
        this.clearBattlePick();
        await this.duelPick.ask(this.state.generals, prompt, {
          readonly: true,
          caption: `${LORDS[lord].name}${automatic ? '・電腦選將' : '已確認出戰'}`,
          replay: { index, automatic },
        });
      },
      alchemyResult: async outcome => {
        const { attacker, defender } = outcome.round;
        if (!involved(attacker.lord, defender.lord)) return;
        await this.alchemy.result(outcome, [general(defender.generalId), general(attacker.generalId)], attacker.lord === this.me ? 'a' : 'b');
      },
      talismanResult: async outcome => {
        const { attacker, defender } = outcome.round;
        if (!involved(attacker.lord, defender.lord)) return;
        await this.talisman.result(outcome, [general(defender.generalId), general(attacker.generalId)], attacker.lord === this.me ? 'a' : 'b');
      },
      contest: async (r, a, aLord, b, bLord) => {
        if (!involved(aLord, bLord)) return;
        await this.battleView.showContest(r, general(a), aLord, general(b), bLord, aLord === this.me ? 'a' : 'b');
      },
      siege: async (r, team, attacker, cityId, defenders, defender) => {
        if (!involved(attacker, defender)) return;
        await this.battleView.showSiege(r, team.map(general), attacker, this.state.cities[cityId], defenders.map(general), attacker === this.me);
      },
      tribulation: async (generalId, owner, r, startHp, startMax) => {
        if (owner !== this.me) return;
        await this.battleView.showTribulation(general(generalId).name, r, startHp, startMax, () => this.speed);
      },
      duelStart: (d: DuelSnapshot, title: string) => {
        const side = this.duelSide(d);
        if (!side || this.auto) return;
        this.battleView.duelOpen(d, { a: general(d.a.generalId), b: general(d.b.generalId) }, title, side);
        this.renderItemDock();
      },
      duelEvents: async (d, events) => {
        if (this.battleView.duelActive) await this.battleView.duelPlay(d, events, () => this.speed);
      },
      duelEnd: async (d) => {
        if (this.battleView.duelActive) await this.battleView.duelFinish(d);
        this.renderItemDock();
      },
      casino: async (lord, r) => {
        if (lord !== this.me) return;
        await this.casino.reveal(r, this.state.lords[lord].stones, () => this.speed);
      },
      notice: async (to, title, text, icon, button, weaponUpgrade) => {
        if (to === null ? !this.state.lords[this.me].alive || this.auto : to !== this.me) return;
        await this.dialog.message(title, text, icon, button, weaponUpgrade);
      },
      gameOver: async (reason: string) => {
        if (this.endShown) return;
        this.endShown = true;
        if (!this.online) clearSoloSave();
        this.selectedItem = null;
        this.itemDuel = null;
        this.cancelPrompt();
        this.battleView.closeAll();
        this.alchemy.close();
        this.talisman.close();
        this.relicMap.hide();
        this.help.close();
        this.rankView.close();
        this.talentView.close();
        this.lordView.close();
        this.ui.hideReport();
        this.ui.showTooltip(null);
        this.ui.hide();
        showEndScreen(this.uiRoot, this.state, reason, () => this.restart(), this.online ? '返回大廳' : '重新開始', this.me);
      },
    };
  }

  /** 本機玩家在這場擂台是哪一方 */
  private duelSide(d: DuelSnapshot): Side | null {
    if (d.a.lord === this.me) return 'a';
    if (d.b.lord === this.me) return 'b';
    return null;
  }

  // ───────────────────────── 抉擇介面 ─────────────────────────

  /** 顯示抉擇並回傳玩家的回答（單機由引擎呼叫；多人由伺服器的待答抉擇呼叫） */
  private promptUI(lord: LordId, p: Prompt, onSelection?: (index: number) => void): Promise<unknown> {
    if (p.kind !== 'shop') this.shop.close();
    if (p.kind !== 'training') this.training.close();
    this.cityArrival.close();
    this.watchedPick = null;
    this.duelPick.close();
    switch (p.kind) {
      case 'training': return this.training.ask(this.state.lords[lord], p.visit, p.generals, p.phase);
      case 'choose':
        if (p.cityArrival) {
          const city = this.state.cities[p.cityArrival.cityId];
          if (city && city.owner !== 'neutral') return this.cityArrival.ask(this.state, this.state.lords[lord], city, p.cityArrival, p.choices);
        }
        return this.dialog.choose(p.title, p.text, p.choices.map((c, i) => ({ ...c, value: i })), p.cancel, p.icon);
      case 'pickMany':
        return this.dialog.pickMany(p.title, p.text, p.choices.map((c, i) => ({ ...c, value: i })), p.min, p.max, p.confirm, p.buttonsOnly);
      case 'slider':
        return this.dialog.slider(p.title, p.text, { min: p.min, max: p.max, step: p.step, initial: p.initial, unit: p.unit, confirm: p.confirm, buttonsOnly: p.buttonsOnly, preview: p.previews ? (v) => previewAt(p, v) : undefined }, p.icon);
      case 'confirm':
        return this.dialog.confirm(p.title, p.text, p.yes, p.no, p.icon, p.buttonsOnly);
      case 'message':
        return this.dialog.message(p.title, p.text, p.icon, p.button, p.weaponUpgrade).then(() => null);
      case 'shop':
        return this.shop.ask(this.state.lords[lord], p.shop);
      case 'casino':
        return this.casino.bet(this.state.lords[lord]);
      case 'bid':
        return this.bidUI(this.state.lords[lord], p.lot);
      case 'alchemy': {
        const { attacker, defender } = p.round;
        return this.alchemy.ask(p, [this.state.generals[defender.generalId], this.state.generals[attacker.generalId]]);
      }
      case 'talisman': {
        const { attacker, defender } = p.round;
        return this.talisman.ask(p, [this.state.generals[defender.generalId], this.state.generals[attacker.generalId]]);
      }
      case 'duel-pick':
        return this.duelPick.ask(this.state.generals, p, { onSelect: onSelection });
      case 'duel': {
        if (!this.battleView.duelActive) this.battleView.duelOpen(p.duel, { a: this.state.generals[p.duel.a.generalId], b: this.state.generals[p.duel.b.generalId] }, '⚔️ 擂台戰', p.side);
        this.itemDuel=p;this.itemSending=false;this.selectedItem=null;
        const answer=this.battleView.duelAsk(p.duel,p.side);this.refresh();
        return answer.finally(()=>{this.itemDuel=null;this.cancelItem(false);this.refresh();});
      }
      case 'equipment-overflow':
        return this.generalsView.pickReplacements(this.state, this.state.lords[lord]);
      case 'roster':
        return this.generalsView.ask(this.state, this.state.lords[lord]);
      case 'preroll':
      case 'tile':
        return new Promise((resolve) => {
          this.itemSending=false;this.cancelItem(false);
          this.active = { lord, prompt: p, resolve };
          if (p.kind === 'tile') this.world.showHighlights(this.state.tiles.filter((t) => p.allowCasino || t.kind !== 'casino').map((t) => t.index), 0xc9a0ff);
          else if (this.turnToast !== `${this.state.round}:${this.state.turn}`) {
            // 整備時每做一件事都會再問一次，同一回合只提示一次
            this.turnToast = `${this.state.round}:${this.state.turn}`;
            this.ui.toast(`第 ${this.state.round} 輪・你的回合`);
          }
          this.refresh();
        });
    }
  }

  /** 只有自己回合擲骰前、沒有託管時能配點 */
  private canEditTalents() {
    return this.active?.prompt.kind === 'preroll' && this.active.lord === this.me && !this.auto && !this.dispatchTask;
  }

  /** 回答行動列或地圖上的抉擇 */
  private answer(a: unknown) {
    const act = this.active;
    if (!act) return;
    this.cancelItem(false);
    this.active = null;
    this.world.clearHighlights();
    // 多人：擲骰要等伺服器回覆，先讓骰子轉起來，結果到了再停下
    if (this.online && act.prompt.kind === 'preroll' && (a as PrerollAction | null)?.type === 'roll') {
      this.ui.startRolling(this.state.lords[act.lord].relicJourney ? 1 : this.state.lords[act.lord].fixedDice ? 1 : this.state.lords[act.lord].diceCount);
    }
    act.resolve(a);
    this.refresh();
  }

  /** 拍賣會：密封出價；回傳 0 表示放棄 */
  private bidUI(lord: Lord, lot: { label: string; sub: string; price: number }): Promise<number> {
    return this.dialog.custom<number>('🔨 天寶拍賣會・密封出價', (body, done) => {
      let bid = 0;
      const set = (v: number) => {
        bid = Math.max(0, Math.min(lord.stones, Math.round(v / 100) * 100));
        render();
      };
      const button = (parent: Element, label: string, cls: string, fn: () => void, disabled = false) => {
        const b = document.createElement('button');
        b.className = `btn ${cls}`;
        b.textContent = label;
        b.disabled = disabled;
        b.onclick = fn;
        parent.appendChild(b);
      };
      const render = () => {
        body.innerHTML = `
          <div class="lot"><b>${lot.label}</b><small>${lot.sub}</small><small>市價約 ${fmtStones(lot.price)}</small></div>
          <p class="dialog-text">各位主公各自秘密出價，價高者得，得標者支付自己的出價。<br>持有靈石：${fmtStones(lord.stones)}</p>
          <div class="bid-box"><div class="bid-amount">${bid ? fmtStones(bid) : '尚未出價'}</div><div class="bid-row steps"></div><div class="bid-row quick"></div></div>
          <div class="dialog-buttons"></div>`;
        const steps = body.querySelector('.steps')!;
        for (const d of [-10000, -1000, 1000, 10000]) button(steps, `${d > 0 ? '+' : '−'}${fmtStones(Math.abs(d))}`, 'mini', () => set(bid + d));
        const quick = body.querySelector('.quick')!;
        button(quick, '市價', 'mini', () => set(lot.price));
        button(quick, '一半家產', 'mini', () => set(lord.stones / 2));
        button(quick, '傾家蕩產', 'mini', () => set(lord.stones));
        const actions = body.querySelector('.dialog-buttons')!;
        button(actions, '密封出價', 'primary', () => done(bid), bid <= 0);
        button(actions, '放棄', '', () => done(0));
      };
      render();
    }, false, () => 0);
  }

  // ───────────────────────── 單機專屬 ─────────────────────────

  /** 測試按鈕：大量靈石與士兵，以及所有物品、裝備、功法、靈獸 */
  private cheat() {
    if (this.online || !this.state) return;
    const lord = this.state.lords[this.me];
    if (!lord.alive) return;
    lord.stones += 100_000_000;
    lord.soldiers += 100_000; lord.essences = {metal:1000,wood:1000,water:1000,fire:1000,earth:1000};
    for (const k of MATERIAL_GROUPS) lord.materials[k] = lord.materials[k].map(n => n + 1000) as [number, number, number];
    for (const [defId, d] of Object.entries(ITEM_DEFS)) for (let t = 0; t < d.price.length; t++) lord.items.push(makeItem(nextUid(this.state, 'i'), defId, t));
    for (let tier = 0; tier < 12; tier++) {
      if (bagHasRoom(lord)) receiveEquipment(lord, makeTechnique(nextUid(this.state, 't'), tier));
    }
    for (const d of ARMOR_DEFS) if (bagHasRoom(lord)) receiveEquipment(lord, makeEquipment(nextUid(this.state, 'e'), 'armor', d.tier, d.id));
    lord.beast = makeBeast(nextUid(this.state, 'b'), 11);
    for (const g of generalsOf(this.state, lord.id)) {
      g.hp = maxHp(g);
      g.stamina = maxStamina(g);
    }
    this.ui.log('🧪 測試：獲得 100 極品靈石、10 萬士兵，以及所有丹藥、陣法、符籙、法器（各階）、依行囊空格補入的仙衣與功法、天階靈獸，以及十八種升階材料與五種本源各 1000 顆。', 'good');
    this.ui.toast('🧪 測試：已獲得大量靈石與所有物品');
    this.refresh();
  }

  /** 切換電腦託管：開啟後玩家的回合由電腦代打 */
  private toggleAuto() {
    if (this.online || this.dispatchTask || !this.state) return;
    this.autoPlay = !this.autoPlay;
    this.ui.auto = this.autoPlay;
    this.ui.log(this.autoPlay ? '🤖 開啟電腦託管，由電腦代為行動。' : '🤖 取消託管，下一個回合起由你操作。', 'turn');
    // 正在等玩家整備：由電腦接手當前回合
    if (this.autoPlay && this.active?.prompt.kind === 'preroll') this.answer({ type: 'auto' } satisfies PrerollAction);
    this.refresh();
  }

  /** 單機：任何時候都能調度宗門，期間遊戲暫停 */
  private async openSect(lord: Lord) {
    if (!this.engine || this.state.over || !lord.alive || this.autoPlay || this.dispatchTask) return;
    if (this.dialog.isOpen || this.battleView.isOpen) {
      this.ui.toast('請先完成目前的視窗，再調度宗門');
      return;
    }
    this.sm.timeScale = 0;
    const task = this.engine.manageSect(lord);
    this.dispatchTask = task;
    this.refresh();
    try { await task; }
    finally {
      this.dispatchTask = null;
      this.sm.timeScale = this.speed;
      this.refresh();
    }
  }

  /** 名冊：整備階段交給引擎處理；其他時候只能查看（單機可學功法、自廢修為） */
  private openRoster(focusId?: string) {
    const lord = this.state.lords[this.me];
    if (focusId) this.generalsView.focus(focusId);
    if (this.active?.prompt.kind === 'preroll') return this.answer({ type: 'roster' } satisfies PrerollAction);
    const engine = this.online ? null : this.engine;
    void this.generalsView.open(this.state, lord, { manage: false, free: !!engine }, engine ? (a: RosterAction) => {
      if (a.type === 'sort-bag') { sortBagItems(lord); this.generalsView.refresh(this.state, lord); return; }
      if (a.type === 'move-bag-item') {
        moveBagItem(lord, a.itemUid, a.slot);
        this.generalsView.refresh(this.state, lord);
        return;
      }
      if (a.type === 'learn-technique') {
        engine.learnTechniqueFromRoster(lord, a.itemUid, a.generalId);
        this.generalsView.refresh(this.state, lord);
        return;
      }
      if (a.type !== 'abolish' && a.type !== 'sect-transfer') return;
      const g = this.state.generals[a.generalId];
      if (g) void engine.rosterAction(lord, a.type, g).then(() => this.generalsView.refresh(this.state, lord));
    } : null).then(() => this.refresh());
  }

  // ───────────────────────── 地圖與棋子 ─────────────────────────

  private slotPosition(_id: LordId, tile: number): THREE.Vector3 {
    const p = this.world.tilePosition(tile);
    return new THREE.Vector3(p.x,p.y+.08,p.z);
  }

  private facingText(lord: Lord): string {
    const t = this.state.tiles[lord.position];
    if (lord.forkExit !== null && t.links.includes(lord.forkExit)) return `${lord.forkExit === lord.lastTile ? '下回合返回' : '下次前進往'}${this.state.tiles[lord.forkExit].name}`;
    if (t.links.length >= 3) return `依岔路箭頭往${this.state.tiles[this.state.forkDirections[t.index]].name}`;
    if (lord.lastTile === null) return '尚未出發（方向隨機）';
    const ahead = t.links.filter((n) => n !== lord.lastTile);
    if (!ahead.length) return `回頭往${this.state.tiles[lord.lastTile].name}`;
    return `朝向${this.state.tiles[ahead[0]].name}`;
  }

  /** 更新地圖上各主公面向的箭頭 */
  private updateFacing() {
    LORD_IDS.forEach((id, i) => {
      const l = this.state.lords[id];
      if (!l.alive || l.relicJourney) {
        this.world.setFacing(id, LORDS[id].color, l.position, null, i);
        return;
      }
      const tile=this.state.tiles[l.position];
      const exits=tile.links.filter(n=>n!==l.lastTile);
      const preferred=l.forkExit!==null && tile.links.includes(l.forkExit)?l.forkExit:(exits[0]??tile.links[0]);
      if(preferred===undefined){this.world.setFacing(id,LORDS[id].color,l.position,null,i);return;}
      const from=tile.pos,to=this.state.tiles[preferred].pos;
      this.world.setFacing(id, LORDS[id].color, l.position, { x: to.x - from.x, z: to.z - from.z }, i);
    });
  }

  // ───────────────────────── 輸入 ─────────────────────────

  private tileOf(o: THREE.Object3D | null): number | null {
    if (!o) return null;
    if (o.userData.tile !== undefined) return o.userData.tile;
    if (o.userData.lordId) return this.state.lords[o.userData.lordId as LordId].position;
    return null;
  }

  private handlePick(o: THREE.Object3D | null) {
    if (!this.state) return;
    const tile = this.tileOf(o);
    if(this.selectedItem){
      const mode=this.itemPickMode();
      if(mode==='lord'&&o?.userData.pickKind==='lord')this.pickItemLord(o.userData.lordId as LordId);
      else if(mode==='tile'&&o?.userData.pickKind==='tile')this.pickItemTile(o.userData.tile);
      else if(mode==='city'&&o?.userData.pickKind==='city')this.pickItemTile(o.userData.tile);
      return;
    }
    if (tile === null) return;
    const act = this.active;
    if (act?.prompt.kind === 'tile') {
      // 迷魂不能把對手送進乾坤骰閣
      if (!act.prompt.allowCasino && this.state.tiles[tile].kind === 'casino') this.ui.toast('迷魂不能指定乾坤骰閣');
      else this.answer(tile);
      return;
    }
    if (this.world.animateSpiritAtTile(tile)) return;
    if(this.state.tiles[tile].kind==='road')return;
    this.hoverTile = tile;
    this.refresh();
  }

  private handleHover(o: THREE.Object3D | null) {
    if (!this.state) return;
    if(this.selectedItem){
      this.world.setHover(null);
      const valid=this.canPickItemObject(o);
      this.world.setTargetHover(o,valid,this.sm.camera);
      this.sm.renderer.domElement.style.cursor=o?(valid?'pointer':'not-allowed'):'default';
      if(!o){this.ui.showTooltip(null);return;}
      const lordId=o.userData.lordId as LordId|undefined;
      if(lordId){this.ui.showTooltip(null);}
      else {const tile=this.state.tiles[o.userData.tile];this.ui.showTooltip(tile?`${tile.name}${valid?'：可選取':'：不符合此物品的目標條件'}`:null,this.mouse.x,this.mouse.y);}
      return;
    }
    this.world.setTargetHover(null,false,this.sm.camera);
    if(o?.userData.lordId){
      this.world.setHover(null);
      this.ui.showTooltip(null);return;
    }
    const tile = this.tileOf(o);
    const road=tile!==null&&this.state.tiles[tile].kind==='road';
    this.world.setHover(road?null:tile,o?.userData.displayFacility??null);
    const academy=DISPLAY_FACILITY_LOTS.find(l=>l.id===o?.userData.displayFacility&&(l.type==='martial'||l.type==='arts'));
    if(academy){this.ui.showTooltip(`<b>${academy.name}</b><br>停在入口道路即可入院修練。<br>五項修練，每位武將本次最多一項。`,this.mouse.x,this.mouse.y);return;}
    if (tile === null || road) {
      this.ui.showTooltip(null);
      return;
    }
    const t = this.state.tiles[tile];
    let text = `<b>${TILE_INFO[t.kind].icon} ${t.name}</b>`;
    if (t.kind === 'city') {
      const c = this.state.cities[t.cityId!];
      text += `（${ownerName(c.owner)}）<br>繁榮 ${fmtProsperity(c.prosperity)}（第 ${cityRanks(this.state, c.id).prosperity} 名）${c.owner === 'neutral' ? '' : `・過路費 ${fmtStones(cityToll(this.state, c))}`}`;
    } else text += `<br>${TILE_INFO[t.kind].desc}`;
    if (t.links.length >= 3) text += `<br>➜ 岔路箭頭：往${this.state.tiles[this.state.forkDirections[tile]].name}`;
    text += `<br><span class="tt-links">通往：${t.links.map((n) => this.state.tiles[n].name).join('、') || '不與道路相連（經由傳送陣或指定傳送抵達）'}</span>`;
    const act = this.active;
    if (act?.prompt.kind === 'tile') text += !act.prompt.allowCasino && t.kind === 'casino' ? '<br><span class="tt-move">✖ 無法傳送至此</span>' : '<br><span class="tt-move">▶ 點擊傳送至此</span>';
    this.ui.showTooltip(text, this.mouse.x, this.mouse.y);
  }

  // ───────────────────────── 畫面 ─────────────────────────

  private tileInfoHtml(index: number): string {
    const t = this.state.tiles[index];
    if(t.kind==='road'){const academy=academyAt(index);return academy?`<div class="ip-head"><b>${ACADEMY_NAMES[academy]}</b></div><div class="ip-row">停在入口可付費修練；五個項目各限一人，每將最多一項，永久增加基礎值。</div>`:'';}
    const here = LORD_IDS.filter((id) => this.state.lords[id].alive && this.state.lords[id].position === index && !this.state.lords[id].relicJourney);
    const fork = t.links.length >= 3 ? `<div class="ip-row">➜ 岔路箭頭：往${this.state.tiles[this.state.forkDirections[index]].name}</div>` : '';
    const people = here.length ? `<div class="ip-row">此地：${here.map((id) => `<span style="color:${LORDS[id].css}">${LORDS[id].name}</span><small>（${this.facingText(this.state.lords[id])}）</small>`).join('、')}</div>` : '';
    const linkText = `${t.links.map((n) => `${TILE_INFO[this.state.tiles[n].kind].icon}${this.state.tiles[n].name}`).join('、') || '不與道路相連'}${t.links.length >= 3 ? '（岔路口）' : ''}`;
    const links = `<div class="ip-row ip-links" title="通往：${linkText}">通往：${linkText}</div>`;
    if (t.kind !== 'city') return `<div class="ip-head"><b>${TILE_INFO[t.kind].icon} ${t.name}</b></div><div class="ip-row">${TILE_INFO[t.kind].desc}</div>${links}${fork}${people}`;
    const c = this.state.cities[t.cityId!];
    const gens = garrisonOf(this.state, c);
    const inc = cityIncomeOf(this.state, c);
    const ranks = cityRanks(this.state, c.id);
    return `
      <div class="ip-head" style="--fc:${ownerCss(c.owner)}"><b>${c.capital ? '★ ' : ''}${c.name}</b><span>${ownerName(c.owner)}</span></div>
      <table>
        <tr><td>繁榮度</td><td title="全圖第 ${ranks.prosperity} / ${Object.keys(this.state.cities).length} 名">${fmtProsperity(c.prosperity)}<small class="terrain-fx">第 ${ranks.prosperity} 名</small></td></tr>
        <tr><td>過路費</td><td>${c.owner === 'neutral' ? `佔領後約 ${fmtStones(toll(c))}` : fmtStones(cityToll(this.state, c))}</td></tr>
        <tr><td>每回合</td><td title="${RANK_METRICS.filter((m) => m.id === 'stones' || m.id === 'soldiers').map((m) => `${m.name}第 ${ranks[m.id]} 名`).join('・')}">${fmtStones(inc.stones)}・兵 +${inc.soldiers}</td></tr>
        <tr><td>挖掘</td><td>${c.mining ? `${materialLabel(c.mining, 0)}<small class="ip-sub">每個自身回合 ${materialIncome(c)} 顆</small>` : '佔領時指定基礎材料'}</td></tr>
        <tr><td>駐將</td><td>${gens.length ? gens.map((g) => `${g.name} ${realmTag(g.realm)} 戰力 ${power(g)}`).join('<br>') : '無'}</td></tr>
        <tr><td>比試</td><td>擂台戰（固定）＋${STAT_NAMES[c.contest]}比試</td></tr>
        <tr><td>供奉仙人</td><td>${Object.values(this.state.generals).find(g=>g.boundCityId===c.id)?.name ?? '無'}</td></tr>
        <tr><td>守軍</td><td>${c.garrisonSoldiers}${c.shieldTurns ? `・護城大陣 ${c.shieldTurns}` : ''}</td></tr>
        ${c.owner !== 'neutral' ? `<tr><td>守城戰力</td><td title="全圖第 ${ranks.defense} 名">${garrisonPower(this.state, c)}<small class="terrain-fx">第 ${ranks.defense} 名</small></td></tr>` : ''}
      </table>${links}${fork}${people}`;
  }

  private itemContext(): 'preroll'|'battle'|null {
    if(this.itemSending||this.auto||this.dispatchTask||this.state.over||!this.state.lords[this.me].alive)return null;
    if(this.itemDuel)return 'battle';
    return this.active?.prompt.kind==='preroll'&&this.active.lord===this.me?'preroll':null;
  }
  private currentItem():Item|undefined{return this.selectedItem?this.state.lords[this.me].items.find(i=>i.uid===this.selectedItem!.uid):undefined;}
  private cancelItem(refresh=true){this.selectedItem=null;this.world.clearHighlights();this.world.setTargetHover(null,false,this.sm.camera);this.sm.pickMode=this.active?.prompt.kind==='tile'?'tile':'inspect';this.ui.showTooltip(null);this.ui.setItemTargeting(false);this.battleView.setItemTargets([]);if(refresh)this.refresh();}
  private itemPickMode():PickMode{
    const s=this.selectedItem,item=this.currentItem();
    if(!s||!item)return this.active?.prompt.kind==='tile'?'tile':'inspect';
    if(this.itemDuel||s.stage==='element')return 'none';
    if(s.stage==='user')return 'lord';
    if(s.stage==='destination')return 'tile';
    if(s.stage==='ownCity')return 'city';
    return ({ownGeneral:'lord',enemyGeneral:'lord',deadGeneral:'none',lord:'lord',ownCity:'city',enemyCity:'city',tile:'tile',dice:'none',diceCount:'none',none:'none'} as const)[ITEM_DEFS[item.defId].target];
  }
  private enemyItemLords(item:Item){
    const owners=new Set(itemGeneralTargets(this.state,this.state.lords[this.me],item).map(g=>g.owner));
    return Object.values(this.state.lords).filter(l=>l.id!==this.me&&owners.has(l.id));
  }
  private canPickItemObject(o:THREE.Object3D|null):boolean{
    const s=this.selectedItem,item=this.currentItem();if(!s||!item||!o)return false;
    const mode=this.itemPickMode(),d=ITEM_DEFS[item.defId],lord=this.state.lords[this.me];
    if(o.userData.pickKind!==mode)return false;
    if(mode==='tile')return s.stage!=='destination'||this.state.tiles[o.userData.tile]?.kind!=='casino';
    if(mode==='city')return itemCityTargets(this.state,lord,item,s.stage==='ownCity').some(c=>c.id===o.userData.cityId);
    if(mode==='lord'){
      const id=o.userData.lordId as LordId;
      if(s.stage==='target'&&d.target==='enemyGeneral')return this.enemyItemLords(item).some(l=>l.id===id);
      if(s.stage==='target'&&d.target==='lord')return itemLordTargets(this.state,lord,item).some(l=>l.id===id);
      const g=Object.values(this.state.generals).find(g=>g.isLord&&g.owner===id);
      return !!g&&this.canPickItemGeneral(g.id);
    }
    return false;
  }
  private itemReason(item:Item){
    const p=this.itemDuel;
    if(p?.duel[p.side].itemsSealed)return '本場物品已被封印';
    return itemDisabledReason(this.state,this.state.lords[this.me],item,this.itemContext(),p?.duel[p.side].generalId,p?.duel[p.side==='a'?'b':'a'].generalId);
  }
  private selectItem(item:Item){
    const reason=this.itemReason(item);if(reason){this.ui.toast(reason);return;}
    if(this.selectedItem?.uid===item.uid){this.cancelItem();return;}
    this.selectedItem={uid:item.uid,target:{},stage:'user'};this.updateItemHighlights();this.refresh();
  }
  /** 正在選道具的使用者或目標時，懸停表格要著重的數值 */
  private itemHoverFocus(g:General):HoverFocus|undefined{
    const s=this.selectedItem,item=this.currentItem();if(!s||!item)return undefined;
    if(s.stage==='user')return itemUserFocus(g,item);
    return s.stage==='target'&&this.canPickItemGeneral(g.id)?itemTargetFocus(item):undefined;
  }
  /** 道具選單上的武將頭像：與右下頭像相同的懸停表格 */
  private generalTips(g:General){return {tip:generalHoverInfo(g),tipHtml:generalHoverTable(g,undefined,this.itemHoverFocus(g))};}
  private canPickItemGeneral(id:string):boolean{
    const selected=this.selectedItem,item=this.currentItem();if(!selected||!item)return false;
    const lord=this.state.lords[this.me];
    if(selected.stage==='user')return itemUsers(this.state,lord,this.itemDuel?.duel[this.itemDuel.side].generalId).some(g=>g.id===id&&canUse(item,g).ok);
    if(selected.stage!=='target')return false;
    if(this.itemDuel){const p=this.itemDuel,side=ITEM_DEFS[item.defId].battleTarget==='ownGeneral'?p.side:p.side==='a'?'b':'a';return p.duel[side].generalId===id;}
    return itemGeneralTargets(this.state,lord,item).some(g=>g.id===id&&(ITEM_DEFS[item.defId].target!=='enemyGeneral'||g.owner===selected.enemyLordId));
  }
  private pickItemGeneral(id:string){
    const s=this.selectedItem,item=this.currentItem();if(!s||!item)return;
    if(!this.canPickItemGeneral(id)){const g=this.state.generals[id];this.ui.toast(s.stage==='user'&&g?canUse(item,g).reason||'只能選擇自己的隨行武將':'這名武將不是此步驟的有效目標');return;}
    if(s.stage==='user'){
      s.userId=id;s.stage='target';
      if(!this.itemDuel&&ITEM_DEFS[item.defId].target==='none'){this.sendItem();return;}
    }else{
      s.target.generalId=id;
      if(item.defId==='five'&&!this.itemDuel)s.stage='element';
      else {this.sendItem();return;}
    }
    this.updateItemHighlights();this.refresh();
  }
  private pickItemLord(id:LordId){
    const s=this.selectedItem,item=this.currentItem();if(!s||!item)return;
    if(s.stage==='target'&&ITEM_DEFS[item.defId].target==='enemyGeneral'&&!this.itemDuel){
      if(!this.enemyItemLords(item).some(l=>l.id===id)){this.ui.toast('此主公沒有可指定的武將');return;}
      s.enemyLordId=id;delete s.target.generalId;this.updateItemHighlights();this.refresh();return;
    }
    if(s.stage==='user'||ITEM_DEFS[item.defId].target==='ownGeneral'||this.itemDuel){
      const general=Object.values(this.state.generals).find(g=>g.isLord&&g.owner===id&&g.status!=='dead');
      if(general)this.pickItemGeneral(general.id);else this.ui.toast('此主公目前不能選擇');return;
    }
    if(s.stage!=='target'||ITEM_DEFS[item.defId].target!=='lord'||!itemLordTargets(this.state,this.state.lords[this.me],item).some(l=>l.id===id)){this.ui.toast('這位主公不是此步驟的有效目標');return;}
    s.target.lordId=id;
    if(['confuse','confusing'].includes(item.defId)){s.stage='destination';this.updateItemHighlights();this.refresh();}
    else this.sendItem();
  }
  private pickItemTile(index:number){
    const s=this.selectedItem,item=this.currentItem();if(!s||!item)return;
    const tile=this.state.tiles[index],d=ITEM_DEFS[item.defId];if(!tile)return;
    if(s.stage==='destination'||(s.stage==='target'&&d.target==='tile')){
      if(s.stage==='destination'&&tile.kind==='casino'){this.ui.toast('迷魂不能指定乾坤骰閣');return;}
      s.target.tile=index;this.sendItem();return;
    }
    if(s.stage==='ownCity'||(s.stage==='target'&&['ownCity','enemyCity'].includes(d.target))){
      const city=tile.cityId&&itemCityTargets(this.state,this.state.lords[this.me],item,s.stage==='ownCity').find(c=>c.id===tile.cityId);
      if(!city){this.ui.toast('請點選符合條件的城池');return;}
      if(s.stage==='ownCity'){s.target.ownCityId=city.id;this.sendItem();return;}
      s.target.cityId=city.id;
      if(item.defId==='graft'){s.stage='ownCity';this.updateItemHighlights();this.refresh();}else this.sendItem();
      return;
    }
    this.ui.toast(this.itemStageHint());
  }
  private pickItemChoice(value:string){
    const split=value.indexOf(':'),kind=value.slice(0,split),id=value.slice(split+1),s=this.selectedItem;
    if(!s)return;
    if(kind==='back'){s.enemyLordId=undefined;delete s.target.generalId;this.updateItemHighlights();this.refresh();}
    else if(kind==='general')this.pickItemGeneral(id);
    else if(kind==='lord')this.pickItemLord(id as LordId);
    else if(kind==='city'){const city=this.state.cities[id];if(city)this.pickItemTile(city.tile);}
    else if(kind==='dice'){s.target.dice=Number(id);this.sendItem();}
    else if(kind==='diceCount'&&[1,2,3].includes(Number(id))){s.target.diceCount=Number(id) as 1|2|3;this.sendItem();}
    else if(kind==='element'&&ITEM_ELEMENTS.includes(id as typeof ITEM_ELEMENTS[number])){s.target.element=id as typeof ITEM_ELEMENTS[number];this.sendItem();}
  }
  private sendItem(){
    const s=this.selectedItem,item=this.currentItem();if(!s||!item||!s.userId)return;
    const reason=this.itemReason(item);if(reason){this.ui.toast(reason);this.cancelItem();return;}
    const user=this.state.generals[s.userId];if(!user||!canUse(item,user).ok){this.ui.toast('施放者能力或體力不足');this.cancelItem();return;}
    if(this.itemDuel){
      const p=this.itemDuel,targetSide=ITEM_DEFS[item.defId].battleTarget==='ownGeneral'?p.side:p.side==='a'?'b':'a';
      if(s.target.generalId!==p.duel[targetSide].generalId){this.ui.toast('請點選戰場上的生效武將');return;}
      this.itemSending=true;this.cancelItem(false);this.battleView.useItemAction({type:'use-item',itemUid:item.uid,userId:user.id,targetSide});this.refresh();return;
    }
    const resolved=resolveItemTarget(this.state,this.state.lords[this.me],item,s.target);
    if(!resolved.target){this.ui.toast(resolved.reason||'目標無效');return;}
    const action:PrerollAction={type:'use-item',itemUid:item.uid,userId:user.id,target:{...s.target}};
    this.itemSending=true;this.answer(action);
  }
  private itemStageHint():string{
    const s=this.selectedItem,item=this.currentItem();if(!s||!item)return '';
    const name=itemName(item.defId,item.tier);
    if(s.stage==='user')return `${name}：點自己的武將，選擇消耗體力的施放者`;
    const user=this.state.generals[s.userId!],cost=requirement(item,user).stamina;
    const prefix=`${name} · ${user?.name??''} 體力 ${cost}：`;
    if(s.stage==='element')return prefix+'選擇新的五行靈根';
    if(s.stage==='destination')return prefix+'點地圖指定敵方主公的目的地';
    if(s.stage==='ownCity')return prefix+'再點選交換的己方城池';
    if(this.itemDuel)return prefix+(ITEM_DEFS[item.defId].battleTarget==='ownGeneral'?'點我方出戰武將':'點敵方出戰武將');
    if(ITEM_DEFS[item.defId].target==='enemyGeneral')return prefix+(s.enemyLordId?`點${LORDS[s.enemyLordId].name}麾下的生效武將`:'先點敵方主公，再選其武將');
    return prefix+({ownGeneral:'點生效武將（可與施放者相同）',deadGeneral:'點要復活的亡將',enemyGeneral:'點敵方武將',lord:'點敵方主公',ownCity:'點己方城池',enemyCity:'點敵方城池',tile:'點地圖上的目的地',dice:'選擇骰子點數',diceCount:'選擇一、二或三顆骰子',none:'施放'}[ITEM_DEFS[item.defId].target]);
  }
  private updateItemHighlights(){
    this.world.clearHighlights();this.world.setHover(null);this.world.setTargetHover(null,false,this.sm.camera);this.ui.showTooltip(null);this.sm.pickMode=this.itemPickMode();
  }
  private renderItemDock(){
    const lord=this.state.lords[this.me],s=this.selectedItem,item=this.currentItem();
    if(s&&(!item||!this.itemContext()))this.cancelItem(false);
    const selected=this.selectedItem,current=this.currentItem(),choices:ItemDockChoice[]=[];
    this.sm.pickMode=this.itemPickMode();
    if(selected&&current){
      const d=ITEM_DEFS[current.defId];
      if(selected.stage==='element')for(const element of ITEM_ELEMENTS)choices.push({id:'element:'+element,name:ELEMENT_NAMES[element]+'靈根'});
      else if(selected.stage==='ownCity'||(selected.stage==='target'&&['ownCity','enemyCity'].includes(d.target)))for(const city of itemCityTargets(this.state,lord,current,selected.stage==='ownCity'))choices.push({id:'city:'+city.id,name:city.name});
      else if(selected.stage==='target'){
        if(this.itemDuel){ /* Battle portraits and the party row are the actual click targets. */ }
        else if(d.target==='enemyGeneral'&&!selected.enemyLordId)for(const l of this.enemyItemLords(current)){const g=Object.values(this.state.generals).find(g=>g.isLord&&g.owner===l.id);choices.push({id:'lord:'+l.id,name:LORDS[l.id].name,img:g?portraitUrl(g):undefined,...(g?this.generalTips(g):{})});}
        else if(['ownGeneral','enemyGeneral','deadGeneral'].includes(d.target)){
          if(d.target==='enemyGeneral')choices.push({id:'back:lord',name:'重選主公'});
          for(const g of itemGeneralTargets(this.state,lord,current).filter(g=>d.target==='enemyGeneral'?g.owner===selected.enemyLordId:d.target==='ownGeneral'?g.status!=='free':true))choices.push({id:'general:'+g.id,name:g.name,img:portraitUrl(g),...this.generalTips(g)});
        }
        else if(d.target==='lord')for(const l of itemLordTargets(this.state,lord,current)){const g=Object.values(this.state.generals).find(g=>g.isLord&&g.owner===l.id);choices.push({id:'lord:'+l.id,name:LORDS[l.id].name,img:g?portraitUrl(g):undefined,...(g?this.generalTips(g):{})});}
        else if(d.target==='dice')for(let dice=1;dice<=6;dice++)choices.push({id:'dice:'+dice,name:dice+' 點'});
        else if(d.target==='diceCount')for(const count of [1,2,3])choices.push({id:'diceCount:'+count,name:count+' 顆骰子'});
      }
    }
    this.ui.setItemTargeting(!!selected);
    if(this.itemDuel&&selected&&current){const p=this.itemDuel,side=selected.stage==='user'?p.side:ITEM_DEFS[current.defId].battleTarget==='ownGeneral'?p.side:p.side==='a'?'b':'a';this.battleView.setItemTargets([side]);}else this.battleView.setItemTargets([]);
    this.ui.renderItems({items:lord.items,visible:lord.alive&&!this.state.over,battle:this.battleView.duelActive,selected:selected?.uid??null,hint:selected?this.itemStageHint():this.itemContext()?'選物品 → 選施放者 → 點目標；確認生效時才扣除體力':'目前只能查看物品；不可使用的圖示偏暗',choices,disabled:i=>this.itemReason(i),pick:i=>this.selectItem(i),choose:id=>this.pickItemChoice(id),cancel:()=>this.cancelItem()});
  }

  /** Portraits show compact hover information; clicks select item targets or available abilities. */
  private partyIcons(player: Lord, preroll: boolean): PartyIcon[] {
    if (!player.alive || this.state.over) return [];
    const users = abilityUsers(this.state, player);
    const canAct = preroll && !this.auto && !this.dispatchTask && !player.relicJourney;
    const party=freeGenerals(this.state, player.id).sort((a, b) => Number(b.isLord) - Number(a.isLord));
    const extras=generalsOf(this.state,player.id).filter(g=>g.status!=='free'&&inBottleneck(g));
    return [...party,...extras]
      .map((g) => {
        const inParty=g.status==='free';
        const breakthrough=inBottleneck(g);
        const hasSkill = inParty && users.includes(g);
        const r = hasSkill ? abilityReady(this.state, player, g) : null;
        const ready = !!r?.ok && canAct;
        const fighter=this.itemDuel&&(['a','b'] as const).map(side=>this.itemDuel!.duel[side]).find(f=>f.generalId===g.id);
        const tip = generalHoverInfo(g,fighter||undefined);
        const breakNote=breakthrough&&!this.selectedItem?(canAct?(g.realm===2?'點擊確認金丹突破':'左鍵確認突破・右鍵直接突破'):'可突破：自己的整備階段可點擊'):'';
        return {
          id: g.id, img: portraitUrl(g), name: g.name, color: LORDS[player.id].css,
          hpPct: (g.hp / Math.max(1, maxHp(g))) * 100, staPct: (g.stamina / Math.max(1, maxStamina(g))) * 100,
          expPct: Number.isFinite(expCap(g)) ? Math.min(100, g.exp / Math.max(1, expCap(g)) * 100) : 100,
          tip:tip+(breakNote?'｜'+breakNote:''), tipHtml:generalHoverTable(g,fighter||undefined,this.itemHoverFocus(g),breakNote), ready:ready&&!this.selectedItem, hasSkill, breakthrough,
          flame:breakthrough?flameLayersFor(g.realm):0,
          itemState:this.selectedItem ? (this.selectedItem.userId===g.id?'selected':this.canPickItemGeneral(g.id)?'eligible':'disabled') : undefined,
          onRightClick: () => { if (breakthrough && canAct && !this.selectedItem && canAttemptBreak(g, this.state.round).ok) this.answer({type:'break-general',generalId:g.id,direct:true} satisfies PrerollAction); },
          onClick: () => {if(this.selectedItem)this.pickItemGeneral(g.id);else if(breakthrough&&canAct)this.answer({type:'break-general',generalId:g.id} satisfies PrerollAction);else if(ready)this.answer({ type: 'ability', generalId: g.id } satisfies PrerollAction);},
        };
      });
  }

  private refresh() {
    if (!this.state) return;
    this.ui.renderTop(this.state, this.me);
    for(const [id,sprite] of this.sprites)sprite.group.visible=this.state.lords[id].alive;
    this.world.syncForkArrows(this.state, this.shownForks ?? this.state.forkDirections);
    this.updateFacing();
    const player = this.state.lords[this.me];
    const current = currentLord(this.state);
    const preroll = this.active?.prompt.kind === 'preroll';
    const pickTile = this.active?.prompt.kind === 'tile';
    const buttons: ActionButton[] = [];
    let hint: string;
    let fullHint = '';
    const ready = generalsOf(this.state, player.id).filter((g) => inBottleneck(g)).length;
    const roster: ActionButton = {
      label: '👥 武將',
      sub: ready ? `✨ ${ready} 人可突破` : undefined,
      highlight: ready > 0,
      onClick: () => this.openRoster(),
    };
    const act = (a: PrerollAction) => () => this.answer(a);

    if (this.state.over) hint = '天下已定';
    else if (this.auto && player.alive) {
      hint = current.id === player.id ? '🤖 電腦託管中，正在代為行動……（可按上方「託管中」取消）' : `${LORDS[current.id].name}行動中……（電腦託管中）`;
      buttons.push(roster);
    }
    else if (!player.alive) hint = `觀戰中・${LORDS[current.id].name}行動中……`;
    else if (preroll && player.relicJourney) {
      hint=`山河圖 ${player.relicJourney.steps}/16 格：禁用道具，走滿一圈返回入口`;
      buttons.push({label:'▧ 山河社稷圖',onClick:()=>this.relicMap.show(player.id,player.relicJourney!.steps,player.relicJourney!.lastResult)},roster);
    }
    else if (preroll) {
      hint = '擲骰前可先整備；擲完骰、處理完事件，回合自動結束';
      fullHint = '擲骰前可先使用物品、合成材料或整備武將（宗門每人 10 下品，自己的城池或空城免費；調度駐軍在主公所在城池免費）；擲完骰、處理完落地事件，回合就會自動結束';
      buttons.push(
        { label: '⛏️ 材料合成', sub: `${MATERIAL_GROUPS.reduce((n, k) => n + player.materials[k].reduce((a, b) => a + b, 0), 0)} 顆`, onClick: act({ type: 'materials' }) },
        { label: '🏯 調度駐軍', sub: '依距離收費・一次付費可操作到關閉', disabled: !citiesOf(this.state, player.id).length, onClick: act({ type: 'garrison' }) },
        roster,
      );
    } else if (pickTile) {
      hint = '傳送陣：點選地圖上任一格（右鍵或 Esc 取消）';
      buttons.push({ label: '✖ 取消', onClick: () => this.answer(null) });
    } else if (this.waitingText) {
      hint = this.waitingText;
      buttons.push(roster);
    } else {
      hint = current.id === player.id ? '……' : `${LORDS[current.id].name}行動中……`;
      buttons.push(roster);
    }
    // 宗門：單機任何時候可調度；多人只能在自己的整備階段
    if (!this.state.over && player.alive && !this.auto && (!this.online || preroll)) buttons.push({
      label: '🏛️ 宗門', sub: sectDispatchFee(this.state, player) === 0 ? '免費調度' : '10 下品／人',
      disabled: !!this.dispatchTask || (!preroll && (this.dialog.isOpen || this.battleView.isOpen)),
      onClick: () => (preroll ? this.answer({ type: 'sect' } satisfies PrerollAction) : void this.openSect(player)),
    });
    if (!this.state.over && player.alive) buttons.push({
      label: '🌟 天賦', sub: player.talentPoints ? `${player.talentPoints} 點可用` : undefined,
      highlight: !!player.talentPoints && preroll && !this.auto,
      onClick: () => this.talentView.open(this.state, player, this.canEditTalents()),
    });
    if (this.dispatchTask) for (const button of buttons) button.disabled = true;
    this.talentView.update(this.state, player, this.canEditTalents());
    this.ui.renderActions(buttons, hint, fullHint);
    this.ui.renderParty(this.partyIcons(player, preroll), player.id);
    this.renderItemDock();
    // 擲骰：右側偏下的大圓鈕
    if (!this.state.over && !this.dispatchTask && player.alive && preroll && !this.auto) this.ui.showRoll(() => this.answer({ type: 'roll' } satisfies PrerollAction));
    else this.ui.hideRoll();

    this.relicMap.setReady(this.me,!this.state.over&&preroll&&!this.auto);
    this.ui.renderInfo(this.tileInfoHtml(this.hoverTile ?? player.position));
    this.hoverTile = null;
  }
}
