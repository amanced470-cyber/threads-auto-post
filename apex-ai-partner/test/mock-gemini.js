// Gemini Live API の代わりになるテスト用サーバー
import { WebSocketServer } from 'ws';

export async function startMockGemini(onSetup = () => {}) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.once('listening', r));
  const mock = {
    baseUrl: `http://127.0.0.1:${wss.address().port}`,
    setups: [],
    inputs: [],
    urls: [],
    socket: null,
    send: (m) => mock.socket.send(JSON.stringify(m)),
    close: () => {
      wss.clients.forEach((c) => c.terminate());
      wss.close();
    },
  };
  wss.on('connection', (ws, req) => {
    mock.urls.push(req.url);
    ws.on('message', (data) => {
      const m = JSON.parse(data);
      if (m.setup) {
        mock.setups.push(m.setup);
        const rejection = onSetup(m.setup, mock.setups.length);
        if (rejection) return ws.close(rejection.code, rejection.reason);
        mock.socket = ws;
        ws.send(JSON.stringify({ setupComplete: {} }));
      } else if (m.realtimeInput) {
        mock.inputs.push(m.realtimeInput);
      }
    });
  });
  return mock;
}

export async function until(check, ms = 8000) {
  const limit = Date.now() + ms;
  while (!check()) {
    if (Date.now() > limit) throw new Error(`時間切れ: ${check}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
