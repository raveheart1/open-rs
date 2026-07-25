// Login screen: centered stone panel, pixel-font title, username field,
// "New character" checkbox, loginFail reason, auto-retry status line.
import { on } from '../state.js';
import { connect, login } from '../net.js';
import { makeTextCanvas } from '../font.js';
import { unlockAudio, sfx } from '../audio.js';

let overlay: HTMLElement;
let nameInput: HTMLInputElement;
let newCharBox: HTMLInputElement;
let errEl: HTMLElement;
let statusEl: HTMLElement;
let btn: HTMLButtonElement;

export function initLogin(): void {
  overlay = document.getElementById('login-overlay')!;

  const panel = document.createElement('div');
  panel.className = 'login-panel stone';

  const title = makeTextCanvas('Open RS', '#e8d840', 4);
  title.className = 'login-title';
  panel.appendChild(title);

  const sub = makeTextCanvas('a 2004-era adventure', '#b0a890', 1);
  sub.className = 'login-sub';
  panel.appendChild(sub);

  const nameRow = document.createElement('div');
  nameRow.className = 'login-row';
  const label = document.createElement('label');
  label.textContent = 'Username:';
  label.htmlFor = 'login-name';
  nameInput = document.createElement('input');
  nameInput.id = 'login-name';
  nameInput.maxLength = 16;
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameRow.appendChild(label);
  nameRow.appendChild(nameInput);
  panel.appendChild(nameRow);

  const newRow = document.createElement('div');
  newRow.className = 'login-row login-newchar';
  newCharBox = document.createElement('input');
  newCharBox.type = 'checkbox';
  newCharBox.id = 'login-newchar';
  const newLabel = document.createElement('label');
  newLabel.textContent = 'New character';
  newLabel.htmlFor = 'login-newchar';
  newRow.appendChild(newCharBox);
  newRow.appendChild(newLabel);
  panel.appendChild(newRow);

  btn = document.createElement('button');
  btn.className = 'stone-btn login-btn';
  btn.textContent = 'Log in';
  btn.addEventListener('click', doLogin);
  panel.appendChild(btn);

  errEl = document.createElement('div');
  errEl.className = 'login-error';
  panel.appendChild(errEl);

  statusEl = document.createElement('div');
  statusEl.className = 'login-status';
  statusEl.textContent = 'Connecting...';
  panel.appendChild(statusEl);

  overlay.appendChild(panel);

  nameInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') doLogin();
  });

  on('loginFail', (reason: string) => {
    errEl.textContent = reason || 'Login failed.';
    statusEl.textContent = '';
  });
  on('status', (s: string) => {
    if (!overlay.classList.contains('hidden')) {
      statusEl.textContent = s === 'open' ? '' : s === 'connecting' ? 'Connecting...' : 'Disconnected — retrying every 2s...';
    }
  });
  on('init', () => hideLogin());
  on('loggedOut', () => showLogin());
  on('dropped', () => showLogin('Connection lost — reconnecting...'));

  showLogin();
  connect();

  // dev convenience: #autologin=Name skips the form
  const m = location.hash.match(/autologin=([\w-]+)/);
  if (m) {
    nameInput.value = m[1];
    doLogin();
  } else {
    nameInput.focus();
  }
}

function doLogin(): void {
  unlockAudio();
  sfx('click');
  const name = nameInput.value.trim();
  if (!name) {
    errEl.textContent = 'Enter a username.';
    return;
  }
  errEl.textContent = '';
  login(name, newCharBox.checked);
}

export function showLogin(msg?: string): void {
  overlay.classList.remove('hidden');
  if (msg) statusEl.textContent = msg;
}

export function hideLogin(): void {
  overlay.classList.add('hidden');
}
