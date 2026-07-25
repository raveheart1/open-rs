// Quest + dialogue engine: data-driven node graphs with conditions and actions.
import type { DialogueNode, DialogueCond, DialogueAction, QuestDef } from '../shared/data.js';
import type { DialogueView } from '../shared/protocol.js';
import type { SkillId } from '../shared/constants.js';
import {
  GameState, Player, level, addXp, msg, send, giveItem, removeItem, invCount, sendStats,
} from './state.js';
import { openShopFor, openBankFor } from './bankshop.js';

export function questState(p: Player, questId: string): number {
  return p.quests[questId] ?? -1;
}

export function startDialogue(g: GameState, p: Player, npcType: string): void {
  const quest = g.data.quests.find((q) => q.startNpc === npcType);
  if (!quest) {
    const def = g.data.npcs[npcType];
    send(p, {
      t: 'dlg',
      view: { npcName: def?.name, speaker: 'npc', text: def?.chat ?? `${def?.name ?? 'They'} have nothing to say.` },
    });
    p.dialogue = { questId: null, npcType, nodeId: '__simple__' };
    return;
  }
  p.dialogue = { questId: quest.id, npcType, nodeId: 'start' };
  showNode(g, p, quest, 'start');
}

function evalCond(g: GameState, p: Player, cond: DialogueCond): boolean {
  switch (cond.kind) {
    case 'questStage': {
      const st = questState(p, cond.quest);
      if (cond.op === 'eq') return st === cond.value;
      if (cond.op === 'gte') return st >= cond.value;
      return st < cond.value;
    }
    case 'hasItems':
      return Object.entries(cond.items).every(([id, q]) => invCount(p, id) >= q);
    case 'skill':
      return level(p, cond.skill) >= cond.level;
  }
}

// Resolve cond/condElse chains then present the node.
function showNode(g: GameState, p: Player, quest: QuestDef, nodeId: string): void {
  let node = quest.dialogue[nodeId];
  let guard = 0;
  while (node && node.cond && !evalCond(g, p, node.cond) && node.condElse && guard++ < 20) {
    node = quest.dialogue[node.condElse];
  }
  if (!node) { closeDialogue(g, p); return; }
  p.dialogue!.nodeId = nodeId;
  const npcName = g.data.npcs[p.dialogue!.npcType]?.name;
  const view: DialogueView = {
    npcName: node.speaker === 'npc' ? npcName : p.name,
    speaker: node.speaker,
    text: node.text,
    options: node.options
      ?.filter((o) => !o.cond || evalCond(g, p, o.cond))
      .map((o) => o.text),
  };
  send(p, { t: 'dlg', view });
}

export function closeDialogue(g: GameState, p: Player): void {
  p.dialogue = null;
  send(p, { t: 'dlg', view: null });
}

export function dialogueInput(g: GameState, p: Player, option: number): void {
  const d = p.dialogue;
  if (!d) return;
  if (d.nodeId === '__simple__') { closeDialogue(g, p); return; }
  const quest = g.data.quests.find((q) => q.id === d.questId);
  if (!quest) { closeDialogue(g, p); return; }
  let node = quest.dialogue[d.nodeId];
  let guard = 0;
  while (node && node.cond && !evalCond(g, p, node.cond) && node.condElse && guard++ < 20) {
    node = quest.dialogue[node.condElse];
  }
  if (!node) { closeDialogue(g, p); return; }

  let next: string | undefined;
  if (node.options) {
    const visible = node.options.filter((o) => !o.cond || evalCond(g, p, o.cond));
    const chosen = visible[option];
    if (!chosen) return; // invalid option index; keep dialogue open
    next = chosen.next;
  } else {
    if (node.action) applyAction(g, p, node.action);
    next = node.next;
  }
  if (!next) { closeDialogue(g, p); return; }
  showNode(g, p, quest, next);
}

function applyAction(g: GameState, p: Player, a: DialogueAction): void {
  switch (a.kind) {
    case 'startQuest': {
      if ((p.quests[a.quest] ?? -1) === -1) {
        p.quests[a.quest] = 0;
        const q = g.data.quests.find((x) => x.id === a.quest);
        msg(p, `You have started a new quest: ${q?.name ?? a.quest}!`);
        send(p, { t: 'quests', states: p.quests });
      }
      break;
    }
    case 'setStage': {
      p.quests[a.quest] = a.stage;
      send(p, { t: 'quests', states: p.quests });
      break;
    }
    case 'takeItems': {
      for (const [id, q] of Object.entries(a.items)) removeItem(g, p, id, q);
      break;
    }
    case 'giveItems': {
      for (const it of a.items) {
        if (giveItem(g, p, it.item, it.qty) < it.qty) {
          // inventory full: drop at feet
          msg(p, 'Your inventory is full, so some items were dropped at your feet.', 'warning');
        }
      }
      break;
    }
    case 'completeQuest': {
      completeQuest(g, p, a.quest);
      break;
    }
    case 'openShop': {
      openShopFor(g, p, a.shop);
      break;
    }
    case 'openBank': {
      openBankFor(g, p);
      break;
    }
    case 'heal': {
      p.skills.hitpoints.current = level(p, 'hitpoints');
      break;
    }
  }
}

export function completeQuest(g: GameState, p: Player, questId: string): void {
  const q = g.data.quests.find((x) => x.id === questId);
  if (!q || (p.quests[questId] ?? -1) === 100) return;
  // requirements gate (skill-gated quests refuse completion if somehow bypassed)
  for (const [skill, lvl] of Object.entries(q.requirements?.skills ?? {})) {
    if (level(p, skill as SkillId) < (lvl ?? 1)) return;
  }
  p.quests[questId] = 100;
  for (const [skill, xp] of Object.entries(q.rewards.xp ?? {})) {
    addXp(g, p, skill as SkillId, xp ?? 0);
  }
  for (const it of q.rewards.items ?? []) giveItem(g, p, it.item, it.qty);
  msg(p, `Congratulations! You have completed ${q.name}!`, 'filter');
  send(p, { t: 'quests', states: p.quests });
  sendStats(g, p);
}

// Called when a quest NPC is talked to but the quest is already complete.
export function isQuestDoneFor(p: Player, questId: string): boolean {
  return (p.quests[questId] ?? -1) === 100;
}
