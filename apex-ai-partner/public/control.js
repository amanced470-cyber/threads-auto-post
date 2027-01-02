const $ = (id) => document.getElementById(id);
const AUDIO = 1;
const IMAGE = 2;

let ws;
let running = null; // 動作中だけ {screen, mic, micContext, worker}
let player = null;
let replaced = false;

const json = (data) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(data));
function binary(kind, buffer) {
  if (ws?.readyState !== WebSocket.OPEN) return;
  const packet = new Uint8Array(buffer.byteLength + 1);
  packet[0] = kind;
  packet.set(new Uint8Array(buffer), 1);
  ws.send(packet);
}
function show(state, message) {
  $('status').dataset.state = state;
  $('status').textContent = message;
}

function connect() {
  ws = new WebSocket(`ws://${location.host}/ws/control`);
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => running && json({ type: 'start' });
  ws.onmessage = ({ data }) => {
    if (data instanceof ArrayBuffer) {
      player?.node.port.postMessage(data, [data]);
      return;
    }
    const m = JSON.parse(data);
    if (m.type === 'status') {
      show(m.state, m.message);
      if (m.state === 'error') stop(false);
    } else if (m.type === 'interrupted') {
      player?.node.port.postMessage('clear');
    } else if (m.type === 'replaced') {
      replaced = true;
      stop(false);
      show('error', '別の操作画面が開かれました。この画面は閉じてください。');
    }
  };
  ws.onclose = () => {
    if (replaced) return;
    show('error', 'アプリ本体とつながっていません。黒いウィンドウが開いているか確認してください。');
    setTimeout(connect, 1000);
  };
}

async function createPlayer() {
  const context = new AudioContext({ sampleRate: 24000 });
  await context.audioWorklet.addModule('/worklets.js');
  const node = new AudioWorkletNode(context, 'player', { numberOfInputs: 0, outputChannelCount: [1] });
  node.connect(context.destination);
  node.port.onmessage = ({ data }) => json(data);
  return { context, node };
}

async function startMic() {
  const mic = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const micContext = new AudioContext({ sampleRate: 16000 });
  await micContext.audioWorklet.addModule('/worklets.js');
  const node = new AudioWorkletNode(micContext, 'recorder', { numberOfOutputs: 0 });
  micContext.createMediaStreamSource(mic).connect(node);
  node.port.onmessage = ({ data }) => mic.getAudioTracks()[0].enabled && binary(AUDIO, data);
  return { mic, micContext };
}

// ゲームの裏に隠れたタブでは通常のタイマーや描画が止まるので、画像化はWorkerで行う
function startFrames(track, maxSize) {
  const { readable } = new MediaStreamTrackProcessor({ track });
  const worker = new Worker('/frames.js');
  worker.onmessage = ({ data }) => {
    binary(IMAGE, data);
    if (document.hidden) return;
    URL.revokeObjectURL($('preview').src);
    $('preview').src = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
  };
  worker.postMessage({ readable, maxSize }, [readable]);
  return worker;
}

async function start() {
  if (!window.MediaStreamTrackProcessor) {
    show('error', 'このブラウザでは動きません。Chrome か Edge で開いてください。');
    return;
  }
  $('start').disabled = true;
  const session = {};
  try {
    session.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
    Object.assign(session, await startMic());
    player ??= await createPlayer();
    await player.context.resume();
    const settings = await (await fetch('/settings.json')).json();
    const [track] = session.screen.getVideoTracks();
    track.onended = () => {
      stop();
      show('error', '画面共有が終わったので停止しました。「開始」で再開できます。');
    };
    session.worker = startFrames(track, settings.image_max_size);
  } catch (e) {
    release(session);
    $('start').disabled = false;
    show('error', e.name === 'NotAllowedError'
      ? '画面共有またはマイクが許可されませんでした。'
      : `開始できませんでした: ${e.message}`);
    return;
  }
  running = session;
  $('stop').disabled = $('mic').disabled = false;
  $('mic').textContent = 'マイクをOFFにする';
  json({ type: 'start' });
}

function release({ screen, mic, micContext, worker }) {
  worker?.terminate();
  for (const stream of [screen, mic]) stream?.getTracks().forEach((t) => t.stop());
  micContext?.close();
}

function stop(notify = true) {
  if (!running) return;
  release(running);
  running = null;
  player?.node.port.postMessage('clear');
  $('start').disabled = false;
  $('stop').disabled = $('mic').disabled = true;
  if (notify) json({ type: 'stop' });
}

function toggleMic() {
  const [track] = running.mic.getAudioTracks();
  track.enabled = !track.enabled;
  $('mic').textContent = track.enabled ? 'マイクをOFFにする' : 'マイクをONにする';
  if (!track.enabled) json({ type: 'mic_off' });
}

$('start').onclick = start;
$('stop').onclick = () => stop();
$('mic').onclick = toggleMic;
connect();
