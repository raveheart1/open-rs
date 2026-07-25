// Entry point: load data, boot the game, serve websocket connections.
import { WebSocketServer, WebSocket } from 'ws';
import { WS_PORT } from '../shared/constants.js';
import type { C2S } from '../shared/protocol.js';
import { loadGameData } from './data.js';
import { Game } from './game.js';
import { savePlayer } from './persist.js';
import type { Player } from './state.js';

const data = loadGameData();
const game = new Game(data);
game.start();
console.log(`[open-rs] world online (${game.g.npcs.size} npcs, ${game.g.map.objects.length} objects)`);

const wss = new WebSocketServer({ port: WS_PORT });
console.log(`[open-rs] listening on ws://localhost:${WS_PORT}`);

wss.on('connection', (ws: WebSocket) => {
  let player: Player | null = null;

  ws.on('message', (raw) => {
    let m: C2S;
    try {
      m = JSON.parse(String(raw)) as C2S;
    } catch {
      return;
    }
    try {
      if (m.t === 'login') {
        if (player) return;
        const res = game.login(m.name, ws);
        if (typeof res === 'string') {
          ws.send(JSON.stringify({ t: 'loginFail', reason: res }));
          return;
        }
        player = res;
        console.log(`[open-rs] ${player.name} logged in`);
        return;
      }
      if (!player) return;
      if (m.t === 'logout') {
        game.handle(player, m);
        game.logout(player);
        player = null;
        return;
      }
      game.handle(player, m);
    } catch (e) {
      console.error('[open-rs] handler error for', m.t, e);
    }
  });

  ws.on('close', () => {
    if (player) {
      savePlayer(player);
      game.logout(player);
      console.log(`[open-rs] ${player.name} disconnected (saved)`);
      player = null;
    }
  });
});

process.on('SIGINT', () => {
  console.log('\n[open-rs] saving all players...');
  for (const p of game.g.players.values()) savePlayer(p);
  process.exit(0);
});
