// Wire protocol: every client->server message is an INTENT; every
// server->client message is authoritative STATE. JSON over a single ws.
import type { SkillId } from './constants.js';
import type {
  TickUpdate, SelfState, Inventory, ItemStack, Bonuses,
} from './types.js';
import type {
  ItemDef, NpcDef, ObjectDef, SpellDef, PrayerDef, QuestDef, ShopDef, TileData, Recipe,
} from './data.js';

// =============== Client -> Server ===============
export type C2S =
  | { t: 'login'; name: string }
  | { t: 'newCharacter' }                       // wipe save for this name
  | { t: 'walk'; x: number; y: number; run?: boolean }   // target tile on current z
  | { t: 'npcAct'; id: number; opt: number }    // opt = index into NpcDef.options
  | { t: 'objAct'; x: number; y: number; id: string; opt: number }
  | { t: 'groundAct'; uid: number; opt: number }         // 0 = Take, 1 = Examine
  | { t: 'invAct'; slot: number; act: string }  // 'use'|'drop'|'equip'|'eat'|'bury'|'examine'|'empty'
  | { t: 'invSwap'; from: number; to: number }           // drag rearrange
  | { t: 'invUseOnInv'; slot: number; target: number }
  | { t: 'invUseOnObj'; slot: number; x: number; y: number; id: string }
  | { t: 'invUseOnNpc'; slot: number; id: number }
  | { t: 'equipRemove'; slot: string }
  | { t: 'style'; idx: number }
  | { t: 'retaliate'; on: boolean }
  | { t: 'autocast'; spell: string | null }
  | { t: 'cast'; spell: string; target: number }         // combat spell on entity
  | { t: 'pray'; id: string; on: boolean }
  | { t: 'bank'; act: 'deposit' | 'withdraw'; slot: number; amt: number; tab?: number; noted?: boolean }
  | { t: 'bankTab'; tab: number }                        // select active bank tab
  | { t: 'bankCollapse'; from: number; to: number }      // move item between tabs
  | { t: 'shop'; act: 'buy' | 'sell'; slot: number; amt: number }
  | { t: 'prod'; idx: number; amt: number }              // craft recipe idx (from init recipes), amt 1/5/65535=all
  | { t: 'closeModal' }                                  // close bank/shop/dialogue
  | { t: 'dlg'; option: number }                         // -1 = continue (space), else option idx
  | { t: 'chat'; text: string }
  | { t: 'cmd'; text: string }
  | { t: 'friend'; act: 'add' | 'del'; name: string }
  | { t: 'ignore'; act: 'add' | 'del'; name: string }
  | { t: 'clan'; act: 'create' | 'leave'; name?: string }
  | { t: 'setting'; key: string; value: unknown }
  | { t: 'emote'; id: string }
  | { t: 'music'; track: string; on: boolean }
  | { t: 'logout' };

// =============== Server -> Client ===============
export type S2C =
  | { t: 'loginFail'; reason: string }
  | {
      t: 'init';
      self: SelfState;
      map: TileData;                       // all z-levels, concatenated
      objects: { id: string; x: number; y: number; z: number }[];
      itemDefs: Record<string, ItemDef>;
      recipes: Recipe[];                   // full production recipe list (client filters by facility/tool)
      npcDefs: Record<string, NpcDef>;
      objectDefs: Record<string, ObjectDef>;
      spells: SpellDef[];
      prayers: PrayerDef[];
      quests: QuestDef[];
      friends: string[];
      ignores: string[];
      clan: string | null;
      settings: Record<string, unknown>;
      tick: number;
    }
  | TickUpdate
  | { t: 'inv'; items: Inventory }
  | { t: 'equip'; items: Record<string, ItemStack | null>; bonuses: Bonuses & { speed: number } }
  | { t: 'stats'; skills: SelfState['skills']; combatLevel: number; totalLevel: number; questPoints: number }
  | { t: 'prayer'; points: number; max: number; active: string[] }
  | { t: 'levelup'; skill: SkillId; level: number }
  | { t: 'msg'; text: string; kind?: 'game' | 'filter' | 'warning' }
  | { t: 'bank'; open: boolean; tabs: { name: string; items: (ItemStack | null)[] }[]; activeTab: number }
  | { t: 'shop'; open: boolean; shop?: { id: string; name: string; stock: (ItemStack | null)[]; prices: number[]; sellPrices: number[] } }
  | { t: 'dlg'; view: DialogueView | null }  // null closes the dialogue box
  | { t: 'quests'; states: Record<string, number> }       // quest id -> stage (-1 not started, 100 done)
  | { t: 'friends'; list: { name: string; online: boolean }[] }
  | { t: 'ignores'; list: string[] }
  | { t: 'clan'; name: string | null; members: { name: string; rank: string }[] }
  | { t: 'death' }
  | { t: 'music'; track: string | null; playing: boolean };

export interface DialogueView {
  npcName?: string;
  speaker: 'npc' | 'player';
  text: string;
  options?: string[];      // absent = "Click here to continue"
}
