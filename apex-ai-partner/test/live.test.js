import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { LiveConnection } from '../src/live.js';
import { startMockGemini, until } from './mock-gemini.js';

const KEY = 'TEST-SECRET-KEY-123';
const config = loadConfig(fileURLToPath(new URL('../config.yaml', import.meta.url)));

async function setup(t, onSetup, getConfig = () => config) {
  const mock = await startMockGemini(onSetup);
  const live = new LiveConnection({ apiKey: KEY, getConfig, baseUrl: mock.baseUrl });
  const statuses = [];
  live.on('status', (s) => statuses.push(s));
  t.after(() => {
    live.stop();
    mock.close();
  });
  live.start();
  return { mock, live, statuses, ready: () => until(() => statuses.at(-1)?.state === 'ready') };
}
const say = (mock, user, ai) => {
  mock.send({ serverContent: { inputTranscription: { text: user } } });
  mock.send({ serverContent: { outputTranscription: { text: ai } } });
  mock.send({ serverContent: { turnComplete: true } });
};
const prompt = (s) => s.systemInstruction.parts.map((p) => p.text).join('');

test('性格・固定ルール・必要な設定を送り、3.8で使えない設定は送らない', async (t) => {
  const { mock, live, ready } = await setup(t);
  await ready();
  const [s] = mock.setups;
  assert.match(mock.urls[0], /\.v1beta\.GenerativeService\.BidiGenerateContent/);
  assert.equal(s.model, 'models/gemini-3.8-live');
  assert.match(prompt(s), /毒舌だけど憎めない相方。1回15文字前後。撃ち合い中は黙る/);
  assert.match(prompt(s), /敵の位置、方向、人数、距離、接近を知らせない/);
  assert.ok(s.contextWindowCompression.slidingWindow);
  assert.ok(s.sessionResumption && s.outputAudioTranscription && s.inputAudioTranscription);
  assert.ok(!s.proactivity && !s.generationConfig.thinkingConfig && !s.generationConfig.enableAffectiveDialog);

  live.sendAudio(Buffer.from([1, 2]));
  live.sendImage(Buffer.from([3]));
  await until(() => mock.inputs.length === 2);
  assert.deepEqual(mock.inputs[0].audio, { data: 'AQI=', mimeType: 'audio/pcm;rate=16000' });
  assert.deepEqual(mock.inputs[1].video, { data: 'Aw==', mimeType: 'image/jpeg' });
});

test('突然切れても会話の記録つきで再接続し、その間の声も届ける', async (t) => {
  const { mock, live, statuses, ready } = await setup(t);
  await ready();
  say(mock, '今の見た?', 'ヘタすぎて見てない');
  await new Promise((r) => setTimeout(r, 50));
  mock.socket.terminate();
  await until(() => statuses.at(-1).state === 'reconnecting');
  live.sendAudio(Buffer.from([9]));
  await until(() => mock.setups.length === 2);
  assert.match(prompt(mock.setups[1]), /プレイヤー: 今の見た\?\nあなた: ヘタすぎて見てない/);
  await until(() => mock.inputs.some((i) => i.audio?.data === 'CQ=='));
});

test('切断予告では再開ハンドルで引き継ぐ', async (t) => {
  const { mock, ready } = await setup(t);
  await ready();
  mock.send({ sessionResumptionUpdate: { newHandle: 'H1', resumable: true } });
  mock.send({ goAway: { timeLeft: '50s' } });
  await until(() => mock.setups.length === 2);
  assert.equal(mock.setups[1].sessionResumption.handle, 'H1');
});

test('再開ハンドルが拒否されたら、会話の記録で新規接続する', async (t) => {
  const { mock, ready } = await setup(t, (s) =>
    s.sessionResumption?.handle ? { code: 1007, reason: 'invalid handle' } : null);
  await ready();
  say(mock, 'おはよう', '遅いわ');
  mock.send({ sessionResumptionUpdate: { newHandle: 'BAD', resumable: true } });
  mock.send({ goAway: { timeLeft: '50s' } });
  await until(() => mock.setups.length === 3);
  assert.equal(mock.setups[1].sessionResumption.handle, 'BAD');
  assert.ok(!mock.setups[2].sessionResumption.handle);
  assert.match(prompt(mock.setups[2]), /おはよう/);
  await ready();
});

test('性格を変えたら古いセッションを再開せず、記録だけ引き継ぐ', async (t) => {
  let current = config;
  const { mock, live, ready } = await setup(t, undefined, () => current);
  await ready();
  say(mock, 'やあ', 'なんだ');
  mock.send({ sessionResumptionUpdate: { newHandle: 'H1', resumable: true } });
  await new Promise((r) => setTimeout(r, 50));
  live.stop();
  current = { ...config, personality: 'とても優しい' };
  live.start();
  await until(() => mock.setups.length === 2);
  assert.ok(!mock.setups[1].sessionResumption.handle);
  assert.match(prompt(mock.setups[1]), /とても優しい[\s\S]*やあ/);
});

test('APIキーの誤りでは再接続を繰り返さず、キーも出さない', async (t) => {
  const { mock, statuses } = await setup(t, () => ({ code: 1007, reason: `API key not valid: ${KEY}` }));
  await until(() => statuses.at(-1)?.state === 'error');
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(mock.setups.length, 1);
  assert.ok(mock.urls[0].includes(KEY), 'キーはGeminiにだけ送られる');
  assert.ok(!JSON.stringify(statuses).includes(KEY));
});

test('ローカルサーバーはキーや設定ファイルを配らず、他サイトからの接続を拒否する', async (t) => {
  const logs = [];
  const app = createApp({ apiKey: KEY, getConfig: () => config, log: (m) => logs.push(m) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const { port } = app.server.address();
  for (const p of ['/.env', '/..%2f.env', '/..%2fconfig.yaml', '/..%2f..%2fsrc%2fapp.js', '/%E0%A4%A']) {
    assert.equal((await fetch(`http://127.0.0.1:${port}${p}`)).status, 404, p);
  }
  for (const p of ['/control', '/overlay', '/settings.json', '/control.js', '/overlay.js']) {
    const r = await fetch(`http://127.0.0.1:${port}${p}`);
    assert.equal(r.status, 200, p);
    assert.ok(!(await r.text()).includes(KEY));
  }
  const open = (origin) =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/control`, { origin });
      ws.on('open', () => resolve(true)).on('error', () => resolve(false));
    });
  assert.equal(await open('https://evil.example'), false);
  assert.equal(await open(`http://127.0.0.1:${port}`), true);
  assert.ok(!logs.join().includes(KEY));
});
