# open-rs

A complete, single-player, locally-runnable web game recreating the mechanical feel of
2004–2007 era RuneScape. TypeScript end-to-end, server-authoritative over websockets,
rendered with Three.js in a fixed 765×503 classic frame.

![stack](https://img.shields.io/badge/stack-TS%20%2B%20Node%20%2B%20Vite%20%2B%20Three.js%20%2B%20ws-blue)

## Run it

```bash
npm install
npm run dev
```

Then open **http://localhost:5173** and log in with any name. That's it — no Docker,
no database, no API keys, nothing external. Your character persists across sessions
(JSON save file per name, autosaved every 30s and on logout).

- `npm run typecheck` — strict TS check of everything
- `npm run build` — typecheck + production client build
- Test suites (need a running server): `node test/smoke.mjs` (core loop: login →
  walk → bank → shop → quest start → chop → burn → equip → fight → loot → die → relog),
  `node test/systems.mjs` (mine → smelt → smith, fish → cook, quest completion,
  thieving, ranged + ammo, prayer altar), `node test/magic.mjs` (essence → air/mind
  runes → staff autocast kill). 58 scripted checks total.

## Architecture

```
/shared   constants, exact formulas, wire protocol (C2S/S2C), data schemas
/server   Node + ws. Tick loop, A*, map builder, combat, skills, quests, shops, bank, saves
/client   Vite + Three.js. Renderer, camera, procedural icons/fonts, 14-tab UI, chat, modals
/data     All content as JSON: items, npcs, objects, recipes, spells, prayers, shops, quests, maps
/test     smoke.mjs — a bot that plays the game over the real protocol
```

The client sends **intents** only (`walk`, `npcAct`, `invAct`, `bank`, `dlg`, …).
The server simulates everything and broadcasts **state** every tick. Even solo,
the split holds: the smoke test plays the entire game without ever touching client code.

## The tick model

Everything resolves on a **600ms server tick** — movement, combat, gathering, respawns,
prayer drain, HP regen, shop restock, autosave. Players walk 1 tile/tick, run 2.
The client interpolates between the previous and current tile so motion looks fluid,
but positions are always discrete and server-decided.

Each tick the server sends every player: their own entity, entities within 30 tiles,
transient object states (fires, depleted rocks/trees/stalls), ground items, hitsplats,
and chat. Inventories, stats, equipment, bank, shop, dialogue and quest state are pushed
eagerly whenever they change.

## Formulas (exact, in `shared/formulas.ts`)

- **XP curve**: `xpForLevel(L) = floor( Σ_{n=1}^{L-1} floor(n + 300·2^(n/7)) / 4 )` — level 99 = 13,034,431 xp.
- **Combat level**: `floor(0.25·(Def+HP+⌊Pray/2⌋) + max(0.325·(Atk+Str), 0.325·⌊Ranged·1.5⌋, 0.325·⌊Magic·1.5⌋))`
- **Melee max hit**: `floor(0.5 + (⌊Str·prayer⌋+style+8)·(equipStr+64)/640)` — style +3 aggressive / +1 controlled.
- **Accuracy**: rolls `eff·(bonus+64)` for attacker and defender; if atk>def then
  `1 − (def+2)/(2·(atk+1))` else `atk/(2·(def+1))`. Damage is uniform `0..maxHit` (0 = blue splat).
- **Gathering**: `chance = (low + (high−low)·(level−1)/98) / 255`, rolled per attempt.
- Combat XP: 4 xp per damage to the styled skill (split ⅓ each on Controlled), 1.33 hp xp per damage.
  Magic adds spell base xp + 2 per damage. Ranged consumes one ammo per shot.

## Content at launch

- **World**: 128×128 surface (town of Eastvale, chicken farm, cow pen, forests, river with
  bridge and fishing spots, mine, wilderness with ruins) + a multi-room dungeon on a second
  z-level reached by a ladder, with a boss (Gravemaw) and the chaos altar.
- **17 fully functional skills**: Attack, Strength, Defence, Ranged, Magic, Hitpoints, Prayer,
  Woodcutting, Mining, Fishing, Cooking, Firemaking, Smithing, Crafting, Fletching, Thieving,
  Runecrafting. Agility, Herblore, Slayer, Farming, Construction and Hunter are visible in the
  Stats tab and can hold XP, but have no training content yet.
- **Combat**: melee (bronze→rune, daggers/swords/scimitars/2h, 4 styles each, attack speeds
  3/4/5 ticks), ranged (bows + arrows through rune, ammo consumption), magic (16 spells in the
  strike/bolt/blast/wave ladder, rune costs, staves with unlimited elemental runes, autocast),
  auto-retaliate, hitsplats, HP bars, death with "Oh dear, you are dead!", keep-3-items,
  town-square respawn, drops on the death tile.
- **NPCs**: men, chickens, giant rats, cows, goblins, guards, skeletons, zombies, shopkeepers,
  bankers, quest givers, and the dungeon boss — all data-driven (stats, aggression, wander,
  respawn, weighted 1-in-N drop tables). Ground drops despawn after 60 ticks.
- **Items**: ~150 definitions — full bronze→rune melee tiers, bows/arrows, staves, robes,
  leather, tools, runes, food, quest items — with procedural icons and examine text.
- **Bank**: 9 tabs, deposit/withdraw 1/5/10/X/All, noted-item withdrawal.
- **Shops**: general store + weapon shop with stock, restock timers, and prices that scale
  with over/under-stock.
- **Quests**: a data-driven quest engine (stage machine, dialogue trees with player options,
  skill/item/stage conditions, rewards) and three original quests:
  *The Baker's Appetite* (fetch), *Green Menace* (kill task), *Runic Resonance* (skill-gated).
- **UI**: fixed 765×503 frame, 14 working tabs (Combat, Stats, Quests, Inventory, Equipment,
  Prayer, Magic, Friends, Ignore, Logout, Settings, Emotes, Music, Clan), right-click context
  menus, hover action text, chatbox with filters and `::` commands, procedural 5×7 bitmap font,
  WebAudio chiptunes and sound effects.

## How to add content (no engine changes needed)

Everything below is pure JSON in `/data`. The server hot-loads it on boot.

### Add an item
Add an entry to `data/items.json`:
```json
"dragon_dagger": {
  "name": "Dragon dagger", "examine": "A vicious dagger.", "value": 24000,
  "equip": { "slot": "weapon", "req": { "attack": 60 },
    "bonuses": { "astab": 40, "aslash": 25, "strength": 40, "speed": 3 },
    "styles": [ {"name":"Accurate","atkType":"stab","xpMode":"attack"}, ... ] },
  "icon": { "shape": "dagger", "c1": "#8a2a2a" }
}
```
It can now be dropped, sold, equipped, smithed (add a recipe), or put in a drop table.

### Add an NPC
Add to `data/npcs.json` (stats, max hit, aggression, respawn, `drops` with 1-in-N rarities,
colors), then place it in `data/map_surface.json` (or `map_dungeon.json`) under `npcs`.

### Add a gathering node / skill action
Add an object with a `resource` block to `data/objects.json`:
```json
"tree_maple": { "name": "Maple tree", "examine": "...", "options": ["Chop down"],
  "resource": { "skill": "woodcutting", "level": 45, "toolKind": "axe", "xp": 100,
    "low": 16, "high": 70, "product": { "item": "maple_logs", "min": 1, "max": 1 },
    "respawnTicks": 60, "depletedState": "stump", "rollEveryTicks": 4 },
  "render": { "kind": "tree", "c1": "#6a4a2a", "c2": "#4a3520" } }
```
then place it in a map's `objects` list. The gather loop, tool checks, XP, depletion and
respawn are automatic. Fishing spots, stalls, furnaces, anvils, altars and banks work the
same way via their own blocks. Production (smelt/smith/cook/craft/fletch/rune/fire) is a
line in `data/recipes.json`.

### Add a quest
Add to `data/quests.json`: `stages` (journal text), `startNpc`, optional `requirements`
and `killTask`, `rewards`, and a `dialogue` graph. Each node has `speaker`, `text`, optional
`cond`/`condElse`, `options` (with their own `cond`), and `action`
(`startQuest`, `setStage`, `takeItems`, `giveItems`, `completeQuest`, `openShop`, `heal`).
The engine evaluates conditions and applies actions — writing a quest is writing data.

### Add a spell / prayer / shop
Append to `data/spells.json` (level, runes, max hit), `data/prayers.json` (level, drain,
effect), or `data/shops.json` (stock + restock). All UI updates automatically.

## Deliberately left out

Ideas intentionally deferred — ask for any of these next:

- Run energy and weight
- Special attacks, poison, disease
- F2P skills content for the 6 stubbed skills (agility courses, herblore, slayer masters, farming patches, construction POH, hunter)
- More spellbooks (curses/teleports/enchantments), bind spells
- Multiplayer-visible persistence worlds, trading, dueling
- More quests, more dungeons, more towns — the engine supports them as data
- Minimap, world map
- Sound effects beyond the core set; more music tracks
- Item degradation, noted-item usage beyond bank/shop
