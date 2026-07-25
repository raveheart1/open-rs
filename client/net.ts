// WebSocket connection to the game server. Sends C2S intents verbatim,
// dispatches S2C state into the client mirror. Auto-reconnects every 2s.
import { WS_PORT } from '../shared/constants.js';
import type { C2S, S2C } from '../shared/protocol.js';
import { S, applyTick, emit, resetForLogout } from './state.js';

let ws: WebSocket | null = null;
let retryTimer: number | null = null;
let lastName = '';
let wantLogin = false; // auto re-login after a dropped connection

export function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (retryTimer !== null) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  emit('status', 'connecting');
  try {
    ws = new WebSocket(`ws://${location.hostname}:${WS_PORT}`);
  } catch {
    scheduleRetry();
    return;
  }
  ws.onopen = () => {
    S.connected = true;
    emit('status', 'open');
    if (wantLogin && lastName) send({ t: 'login', name: lastName });
  };
  ws.onmessage = (ev) => {
    let msg: S2C;
    try {
      msg = JSON.parse(String(ev.data)) as S2C;
    } catch {
      return;
    }
    dispatch(msg);
  };
  ws.onclose = () => {
    S.connected = false;
    if (S.loggedIn) {
      // dropped mid-game: overlay + auto retry + auto re-login
      wantLogin = true;
      resetForLogout();
      emit('dropped');
    }
    emit('status', 'closed');
    scheduleRetry();
  };
  ws.onerror = () => {
    // onclose follows and handles retry
  };
}

function scheduleRetry(): void {
  if (retryTimer !== null) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    connect();
  }, 2000);
}

export function send(msg: C2S): void {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

export function login(name: string, newCharacter: boolean): void {
  lastName = name;
  wantLogin = true;
  // Login first; if "New character" was checked, wipe then log in again.
  send({ t: 'login', name });
  if (newCharacter) {
    send({ t: 'newCharacter' });
    send({ t: 'login', name });
  }
}

export function logout(): void {
  wantLogin = false;
  lastName = '';
  send({ t: 'logout' });
  resetForLogout();
  emit('loggedOut');
}

function dispatch(msg: S2C): void {
  switch (msg.t) {
    case 'loginFail':
      emit('loginFail', msg.reason);
      break;
    case 'init': {
      S.itemDefs = msg.itemDefs;
      S.npcDefs = msg.npcDefs;
      S.objectDefs = msg.objectDefs;
      S.spells = msg.spells;
      S.prayers = msg.prayers;
      S.questDefs = msg.quests;
      S.recipes = msg.recipes ?? [];
      S.map = msg.map;
      S.staticObjects = msg.objects;
      S.self = msg.self;
      S.combatLevel = msg.self.combatLevel;
      S.totalLevel = msg.self.totalLevel;
      S.questPoints = msg.self.questPoints;
      S.settings = msg.settings || {};
      S.friends = (msg.friends || []).map((n) => ({ name: n, online: false }));
      S.ignores = msg.ignores || [];
      S.clan = msg.clan ? { name: msg.clan, members: [] } : null;
      S.tickN = msg.tick;
      S.loggedIn = true;
      wantLogin = true;
      emit('init');
      break;
    }
    case 'tick':
      applyTick(msg);
      break;
    case 'inv':
      if (S.self) S.self.inventory = msg.items;
      emit('inv');
      break;
    case 'equip':
      if (S.self) S.self.equipment = msg.items as typeof S.self.equipment;
      S.equipBonuses = msg.bonuses;
      emit('equip');
      break;
    case 'stats':
      if (S.self) S.self.skills = msg.skills;
      S.combatLevel = msg.combatLevel;
      S.totalLevel = msg.totalLevel;
      S.questPoints = msg.questPoints;
      emit('stats');
      break;
    case 'prayer':
      if (S.self) {
        S.self.prayerPoints = msg.points;
        S.self.prayerMax = msg.max;
        S.self.prayersActive = msg.active;
      }
      emit('prayer');
      break;
    case 'levelup':
      emit('levelup', msg);
      break;
    case 'msg':
      emit('chatline', { from: '', text: msg.text, kind: msg.kind ?? 'game' });
      break;
    case 'bank':
      S.bank = msg.open ? { open: true, tabs: msg.tabs, activeTab: msg.activeTab } : null;
      emit('bank');
      break;
    case 'shop':
      S.shop = msg.open && msg.shop
        ? { open: true, id: msg.shop.id, name: msg.shop.name, stock: msg.shop.stock, prices: msg.shop.prices, sellPrices: msg.shop.sellPrices }
        : null;
      emit('shop');
      break;
    case 'dlg':
      S.dlg = msg.view;
      emit('dlg');
      break;
    case 'quests':
      S.questStates = msg.states;
      emit('quests');
      break;
    case 'friends':
      S.friends = msg.list;
      emit('friends');
      break;
    case 'ignores':
      S.ignores = msg.list;
      emit('ignores');
      break;
    case 'clan':
      S.clan = msg.name ? { name: msg.name, members: msg.members } : null;
      emit('clan');
      break;
    case 'death':
      emit('death');
      break;
    case 'music':
      S.musicTrack = msg.track;
      S.musicPlaying = msg.playing;
      emit('music');
      break;
  }
}
