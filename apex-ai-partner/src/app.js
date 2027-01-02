import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { LiveConnection } from './live.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
};
const PAGES = { '/': 'control.html', '/control': 'control.html', '/overlay': 'overlay.html' };
const AUDIO = 1;
const IMAGE = 2;

export function createApp({ apiKey, getConfig, baseUrl, log = console.log }) {
  const live = new LiveConnection({ apiKey, getConfig, baseUrl });
  const overlays = new Set();
  let control = null;
  let lastStatus = { type: 'status', state: 'stopped', message: '停止中' };

  const sendJson = (ws, data) => ws?.readyState === 1 && ws.send(JSON.stringify(data));
  const toOverlays = (data) => overlays.forEach((ws) => sendJson(ws, data));

  live.on('status', (s) => {
    lastStatus = { type: 'status', ...s };
    log(`[${new Date().toLocaleTimeString('ja-JP')}] ${s.message}`);
    sendJson(control, lastStatus);
  });
  live.on('audio', (pcm) => control?.readyState === 1 && control.send(pcm));
  live.on('interrupted', () => sendJson(control, { type: 'interrupted' }));
  live.on('subtitle', (s) => toOverlays({ type: 'subtitle', ...s }));

  // このPCの自分の画面からのアクセスだけを受け付ける
  const isLocalHost = (host) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '');

  const server = createServer(async (req, res) => {
    const reply = (code, type, body) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(body);
    };
    if (!isLocalHost(req.headers.host)) return reply(403, 'text/plain', 'Forbidden');
    try {
      const url = decodeURIComponent(req.url.split('?')[0]);
      if (url === '/settings.json') {
        // ブラウザに渡すのは表示に必要な項目だけ
        const { character, subtitle_seconds, image_max_size } = getConfig();
        return reply(200, 'application/json', JSON.stringify({ character, subtitle_seconds, image_max_size }));
      }
      const file = path.join(PUBLIC, PAGES[url] ?? url);
      const type = TYPES[path.extname(file).toLowerCase()];
      if (!file.startsWith(PUBLIC) || !type) return reply(404, 'text/plain', 'Not found');
      reply(200, type, await readFile(file));
    } catch (e) {
      const missing = e.code === 'ENOENT' || e instanceof URIError;
      if (!missing) log(`エラー: ${live.redact(e)}`);
      reply(missing ? 404 : 500, 'text/plain', missing ? 'Not found' : 'Error');
    }
  });

  const wss = new WebSocketServer({
    server,
    maxPayload: 8 * 1024 * 1024,
    verifyClient: ({ req, origin }) =>
      isLocalHost(req.headers.host) && origin === `http://${req.headers.host}`,
  });
  wss.on('error', () => {}); // 起動エラーは server 側で扱う

  wss.on('connection', (ws, req) => {
    ws.on('error', () => {});
    if (req.url === '/ws/overlay') {
      overlays.add(ws);
      ws.on('close', () => overlays.delete(ws));
      return;
    }
    if (req.url !== '/ws/control') return ws.close();

    // 操作画面は1つだけ。後から開いたほうを優先する
    sendJson(control, { type: 'replaced' });
    control?.close();
    live.stop();
    control = ws;
    sendJson(ws, lastStatus);

    ws.on('message', (data, isBinary) => {
      if (ws !== control) return;
      if (isBinary) {
        if (data[0] === AUDIO) live.sendAudio(data.subarray(1));
        else if (data[0] === IMAGE) live.sendImage(data.subarray(1));
        return;
      }
      let m;
      try {
        m = JSON.parse(data);
      } catch {
        return;
      }
      if (m.type === 'start') live.start();
      else if (m.type === 'stop') live.stop();
      else if (m.type === 'mic_off') live.micOff();
      else if (m.type === 'level') toOverlays({ type: 'level', value: Number(m.value) || 0 });
      else if (m.type === 'playing') toOverlays({ type: 'playing', value: !!m.value });
    });
    ws.on('close', () => {
      if (ws !== control) return;
      control = null;
      live.stop();
      toOverlays({ type: 'playing', value: false });
    });
  });

  return {
    server,
    close() {
      live.stop();
      wss.clients.forEach((c) => c.terminate());
      server.close();
    },
  };
}
