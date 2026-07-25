// Classic right-click context menu: dark translucent list at the cursor,
// colored action/name segments, Cancel at the bottom, click-away closes.
export interface MenuSeg { text: string; color: string }
export interface MenuEntry { segs: MenuSeg[]; cb: () => void }

let menuEl: HTMLElement | null = null;

export function menuOpen(): boolean {
  return menuEl !== null;
}

export function hideMenu(): void {
  if (menuEl) {
    menuEl.remove();
    menuEl = null;
  }
}

/** x/y are frame-relative pixel coordinates. */
export function showMenu(x: number, y: number, entries: MenuEntry[]): void {
  hideMenu();
  const frame = document.getElementById('frame');
  if (!frame) return;
  const el = document.createElement('div');
  el.id = 'ctxmenu';
  const header = document.createElement('div');
  header.className = 'ctx-header';
  header.textContent = 'Choose Option';
  el.appendChild(header);
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'ctx-row';
    for (const seg of entry.segs) {
      const span = document.createElement('span');
      span.textContent = seg.text;
      span.style.color = seg.color;
      row.appendChild(span);
    }
    row.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideMenu();
      entry.cb();
    });
    el.appendChild(row);
  }
  const cancel = document.createElement('div');
  cancel.className = 'ctx-row ctx-cancel';
  cancel.textContent = 'Cancel';
  cancel.style.color = '#b0b0b0';
  cancel.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    hideMenu();
  });
  el.appendChild(cancel);
  frame.appendChild(el);
  // clamp inside the frame
  const fw = frame.clientWidth;
  const fh = frame.clientHeight;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  el.style.left = `${Math.max(0, Math.min(x, fw - w - 4))}px`;
  el.style.top = `${Math.max(0, Math.min(y, fh - h - 4))}px`;
  menuEl = el;
}
