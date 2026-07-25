// Chatbox: filter tabs (All/Game/Public/Private/Clan/Trade), scrollback
// rendered in the pixel font, input line with history.
import type { ChatMsg } from '../../shared/types.js';
import { drawSegments } from '../font.js';
import { on } from '../state.js';
import { send } from '../net.js';
import { sfx } from '../audio.js';

type Filter = 'all' | 'game' | 'public' | 'private' | 'clan' | 'trade';

interface Line {
  kind: string;
  from: string;
  text: string;
}

const MAX_LINES = 300;
const lines: Line[] = [];
let filter: Filter = 'all';
let linesEl: HTMLElement;
let inputEl: HTMLInputElement;
let history: string[] = [];
let histIdx = -1;

const KIND_COLOR: Record<string, string> = {
  public: '#ffffff',
  game: '#e8d840',
  filter: '#e8d840',
  warning: '#e03020',
  private: '#e060e0',
  clan: '#40c060',
  trade: '#80c0e0',
};

export function initChat(): void {
  linesEl = document.getElementById('chat-lines')!;
  inputEl = document.getElementById('chat-input') as HTMLInputElement;

  for (const btn of document.querySelectorAll<HTMLElement>('#chat-tabs .chat-tab')) {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter as Filter;
      for (const b of document.querySelectorAll('#chat-tabs .chat-tab')) b.classList.remove('active');
      btn.classList.add('active');
      renderLines();
      sfx('click');
    });
  }

  inputEl.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      const text = inputEl.value.trim();
      if (text) {
        if (text.startsWith('::')) send({ t: 'cmd', text: text.slice(2) });
        else send({ t: 'chat', text });
        history.push(text);
        if (history.length > 30) history.shift();
      }
      inputEl.value = '';
      histIdx = -1;
      inputEl.blur();
      e.preventDefault();
    } else if (e.key === 'ArrowUp') {
      if (history.length) {
        histIdx = histIdx < 0 ? history.length - 1 : Math.max(0, histIdx - 1);
        inputEl.value = history[histIdx];
      }
      e.preventDefault();
    } else if (e.key === 'ArrowDown') {
      if (histIdx >= 0) {
        histIdx = Math.min(history.length - 1, histIdx + 1);
        inputEl.value = history[histIdx];
      }
      e.preventDefault();
    } else if (e.key === 'Escape') {
      inputEl.blur();
    }
  });

  on('chatline', (msg: ChatMsg & { kind: string }) => addLine(msg.kind, msg.from ?? '', msg.text));
  on('init', () => {
    lines.length = 0;
    renderLines();
  });
}

export function focusChat(): void {
  inputEl.focus();
}

export function addGameMessage(text: string): void {
  addLine('game', '', text);
}

function addLine(kind: string, from: string, text: string): void {
  lines.push({ kind, from, text });
  if (lines.length > MAX_LINES) lines.shift();
  const visible = matchesFilter(lines[lines.length - 1]);
  if (visible) appendLineEl(lines[lines.length - 1]);
}

function matchesFilter(l: Line): boolean {
  if (filter === 'all') return true;
  if (filter === 'game') return l.kind === 'game' || l.kind === 'filter' || l.kind === 'warning';
  return l.kind === filter;
}

function renderLines(): void {
  linesEl.innerHTML = '';
  for (const l of lines) if (matchesFilter(l)) appendLineEl(l, false);
  linesEl.scrollTop = linesEl.scrollHeight;
}

function appendLineEl(l: Line, prune = true): void {
  const nearBottom = linesEl.scrollTop + linesEl.clientHeight >= linesEl.scrollHeight - 24;
  const segs: { text: string; color: string }[] = [];
  if (l.kind === 'public' && l.from) {
    segs.push({ text: `${l.from}: `, color: '#ffffff' });
    segs.push({ text: l.text, color: '#e8e8b0' });
  } else if (l.from) {
    segs.push({ text: `${l.from}: `, color: KIND_COLOR[l.kind] ?? '#ffffff' });
    segs.push({ text: l.text, color: KIND_COLOR[l.kind] ?? '#ffffff' });
  } else {
    segs.push({ text: l.text, color: KIND_COLOR[l.kind] ?? '#e8d840' });
  }
  // measure: 6px per char + 1px between segments + 1px shadow
  let w = 1;
  for (const s of segs) w += s.text.length * 6 + 1;
  const c = document.createElement('canvas');
  c.className = 'chat-line-canvas';
  c.width = Math.max(1, w);
  c.height = 10;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  drawSegments(ctx, 0, 1, segs, 1, true);
  const wrap = document.createElement('div');
  wrap.className = 'chat-line';
  wrap.appendChild(c);
  linesEl.appendChild(wrap);
  // prune DOM to match buffer
  if (prune) {
    while (linesEl.childElementCount > MAX_LINES) linesEl.removeChild(linesEl.firstChild!);
  }
  if (nearBottom) linesEl.scrollTop = linesEl.scrollHeight;
}
