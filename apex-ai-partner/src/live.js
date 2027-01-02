import { EventEmitter } from 'node:events';
import { GoogleGenAI, Modality } from '@google/genai';
import { buildSystemInstruction } from './prompt.js';

const CONNECT_TIMEOUT_MS = 15_000;
const MAX_BACKOFF_MS = 30_000;
const UNSTABLE_MS = 5_000; // これより早く切れた接続は「失敗」とみなす
const MAX_HISTORY = 40;
const MAX_HISTORY_CHARS = 300;
const MAX_PENDING_AUDIO = 125; // 40ms × 125 = 5秒ぶん
const STALLED_BYTES = 2_000_000; // 送信が詰まった = 回線が死んでいる

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
    if (signal.aborted) done();
  });

/**
 * Gemini Live API との接続を1本維持する。
 * 切れたら「再開ハンドル」で復帰し、それが拒否されたら会話の記録を添えて新規接続する。
 *
 * イベント: status {state, message} / audio Buffer / subtitle {turn, text} / interrupted
 */
export class LiveConnection extends EventEmitter {
  #apiKey;
  #ai;
  #getConfig;
  #run = null; // 動作中だけ AbortController
  #session = null;
  #endSession = null;
  #handle = null;
  #handleSettings = '';
  #history = [];
  #userText = '';
  #aiText = '';
  #turn = 0;
  #aiSpeaking = false;
  #lastUserAt = 0;
  #pendingAudio = [];

  constructor({ apiKey, getConfig, baseUrl }) {
    super();
    this.#apiKey = apiKey;
    this.#getConfig = getConfig;
    this.#ai = new GoogleGenAI({
      apiKey,
      vertexai: false,
      // SDKの既定は v1 だが、Live API は v1beta にしかなく 404 になる
      httpOptions: { apiVersion: 'v1beta', ...(baseUrl && { baseUrl }) },
    });
  }

  /** SDKのエラーはURL(=キー入り)を含み得るので、外に出す文字列は必ずここを通す */
  redact(value) {
    let text = String(value?.message ?? value ?? '');
    if (this.#apiKey) {
      text = text.replaceAll(this.#apiKey, '***').replaceAll(encodeURIComponent(this.#apiKey), '***');
    }
    return text.replace(/([?&](?:key|access_token)=)[^&\s"']+/gi, '$1***');
  }

  start() {
    if (this.#run) return;
    this.#run = new AbortController();
    this.#loop(this.#run.signal).catch((e) => {
      this.#run = null;
      this.#status('error', this.redact(e));
    });
  }

  stop() {
    if (!this.#run) return;
    this.#run.abort();
    this.#run = null;
    this.#pendingAudio = [];
    this.#status('stopped', '停止中');
  }

  sendAudio(pcm) {
    if (!this.#run) return;
    if (!this.#session) {
      // つなぎ直しの間に話した声も届くよう、少しだけ溜めておく
      this.#pendingAudio.push(pcm);
      if (this.#pendingAudio.length > MAX_PENDING_AUDIO) this.#pendingAudio.shift();
      return;
    }
    this.#send({ audio: { data: pcm.toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
  }

  sendImage(jpeg) {
    this.#send({ video: { data: jpeg.toString('base64'), mimeType: 'image/jpeg' } });
  }

  micOff() {
    this.#send({ audioStreamEnd: true });
  }

  #send(input) {
    if (!this.#session) return;
    try {
      this.#session.sendRealtimeInput(input);
    } catch (e) {
      this.#endSession?.({ reason: this.redact(e) });
      return;
    }
    if ((this.#session?.conn?.ws?.bufferedAmount ?? 0) > STALLED_BYTES) {
      this.#endSession?.({ reason: '回線が止まりました', stalled: true });
    }
  }

  #status(state, message) {
    this.emit('status', { state, message });
  }

  async #loop(signal) {
    let failures = 0;
    let handleFailures = 0;
    this.#status('connecting', '接続しています…');

    while (!signal.aborted) {
      const config = this.#getConfig();
      // 設定を変えたあとは、古い設定のセッションを再開しない
      const settings = JSON.stringify([config.personality, config.voice, config.model, config.silence_ms]);
      if (settings !== this.#handleSettings) this.#handle = null;
      this.#handleSettings = settings;

      const usedHandle = this.#handle;
      const result = await this.#connectOnce(config, usedHandle, signal);
      if (signal.aborted) return;

      if (result.connected && (result.planned || result.lasted >= UNSTABLE_MS)) {
        failures = 0;
        handleFailures = 0;
        this.#status('reconnecting', '接続を更新しています…');
        continue;
      }

      const reason = this.redact(result.reason) || '理由不明の切断';
      if (usedHandle) {
        handleFailures++;
        // サーバーに拒否されたハンドルは捨てる。単なる回線断なら数回は粘る
        if (result.rejected || result.connected || handleFailures >= 3) {
          this.#handle = null;
          handleFailures = 0;
          this.#status('reconnecting', '会話の記録を使ってつなぎ直しています…');
          continue;
        }
      } else if (/api[ _]?key|permission|unauthenticated|response: 40[0134]|model.*not (found|supported)|not found for API/i.test(reason)) {
        this.#run = null;
        this.#status('error', `接続できません。APIキーとモデル名を確認してください(${reason})`);
        return;
      }

      const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** failures++);
      this.#status('reconnecting', `${wait / 1000}秒後に再接続します(${reason})`);
      await sleep(wait, signal);
    }
  }

  /** 1回つないで、切れるまで待つ */
  async #connectOnce(config, handle, signal) {
    let end;
    const ended = new Promise((resolve) => (end = resolve));
    const onAbort = () => end({ reason: '停止' });
    signal.addEventListener('abort', onAbort);
    const timeout = setTimeout(() => end({ reason: '接続がタイムアウトしました' }), CONNECT_TIMEOUT_MS);

    let closed = false;
    let socketError = '';
    let session = null;
    let connectedAt = 0;
    const timers = [];

    const connecting = this.#ai.live.connect({
      model: config.model,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice } } },
        systemInstruction: buildSystemInstruction(config.personality, handle ? [] : this.#history),
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: config.silence_ms } },
        // 圧縮なしだと映像つきセッションは約2分で終わる
        contextWindowCompression: { slidingWindow: {} },
        sessionResumption: handle ? { handle } : {},
      },
      callbacks: {
        onmessage: (m) => {
          if (closed) return;
          this.#onMessage(m);
          if (m.goAway) timers.push(this.#scheduleRotation(m.goAway, end));
        },
        onerror: (e) => (socketError = e?.message || 'WebSocketエラー'),
        onclose: (e) =>
          end({ reason: e?.reason || socketError || `切断コード ${e?.code}`, rejected: !socketError }),
      },
    });
    // 待つのをやめた後に接続が成立しても、放置せず閉じる
    connecting.then((s) => closed && s.close()).catch(() => {});

    connecting.then(
      (s) => {
        if (closed) return;
        clearTimeout(timeout);
        session = s;
        connectedAt = Date.now();
        this.#session = s;
        this.#endSession = end;
        this.#status('ready', handle ? '会話中(引き継ぎ済み)' : '会話中');
        for (const pcm of this.#pendingAudio.splice(0)) this.sendAudio(pcm);
      },
      (e) => end({ reason: this.redact(socketError || e) }),
    );

    const result = await ended;
    closed = true;
    clearTimeout(timeout);
    timers.forEach(clearInterval);
    signal.removeEventListener('abort', onAbort);
    if (session) {
      this.#session = null;
      this.#endSession = null;
      if (result.stalled) session.conn?.ws?.terminate?.();
      else session.close();
      this.#finishTurn();
    }
    return { ...result, connected: !!session, lasted: session ? Date.now() - connectedAt : 0 };
  }

  /** サーバーの切断予告を受けたら、会話の切れ目で先につなぎ直す */
  #scheduleRotation(goAway, end) {
    const deadline = Date.now() + Math.max(0, (parseFloat(goAway.timeLeft) || 0) - 3) * 1000;
    return setInterval(() => {
      const idle = !this.#aiSpeaking && Date.now() - this.#lastUserAt > 1500;
      if (idle || Date.now() >= deadline) end({ reason: '切断予告', planned: true });
    }, 250);
  }

  #onMessage(m) {
    const update = m.sessionResumptionUpdate;
    if (update?.resumable && update.newHandle) this.#handle = update.newHandle;

    const c = m.serverContent;
    if (!c) return;

    if (c.inputTranscription?.text) {
      this.#userText += c.inputTranscription.text;
      this.#lastUserAt = Date.now();
    }
    for (const part of c.modelTurn?.parts ?? []) {
      if (part.thought || !part.inlineData?.data) continue;
      this.#aiSpeaking = true;
      this.emit('audio', Buffer.from(part.inlineData.data, 'base64'));
    }
    if (c.outputTranscription?.text) {
      this.#aiText += c.outputTranscription.text;
      this.emit('subtitle', { turn: this.#turn, text: this.#aiText.trim() });
    }
    if (c.interrupted) this.emit('interrupted');
    if (c.turnComplete) this.#finishTurn();
  }

  #finishTurn() {
    this.#remember('user', this.#userText);
    this.#remember('model', this.#aiText);
    this.#userText = '';
    this.#aiText = '';
    this.#aiSpeaking = false;
    this.#turn++;
  }

  #remember(role, text) {
    text = text.replace(/\s+/g, ' ').trim().slice(0, MAX_HISTORY_CHARS);
    if (!text) return;
    this.#history.push({ role, text });
    if (this.#history.length > MAX_HISTORY) this.#history.shift();
  }
}
