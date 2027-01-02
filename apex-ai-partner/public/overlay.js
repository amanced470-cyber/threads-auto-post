if (new URLSearchParams(location.search).has('transparent')) document.documentElement.classList.add('transparent');

const settings = await (await fetch('/settings.json')).json();
const subtitle = document.getElementById('subtitle');

const layers = {};
for (const name of ['body', 'eyes_open', 'eyes_closed', 'mouth_closed', 'mouth_half', 'mouth_open']) {
  const img = new Image();
  img.src = `/character/${encodeURIComponent(settings.character[name])}`;
  img.alt = '';
  layers[name] = img;
  document.getElementById('character').append(img);
}

function setEyes(open) {
  layers.eyes_open.hidden = !open;
  layers.eyes_closed.hidden = open;
}
function setMouth(shape) {
  for (const s of ['closed', 'half', 'open']) layers[`mouth_${s}`].hidden = s !== shape;
}
function blinkLater() {
  setTimeout(() => {
    setEyes(false);
    setTimeout(() => setEyes(true), 130);
    blinkLater();
  }, 2000 + Math.random() * 4000);
}
setEyes(true);
setMouth('closed');
blinkLater();

let level = 0;
function onLevel(value) {
  // 開くのは速く、閉じるのは少し遅く
  level = value > level ? value : level * 0.5 + value * 0.5;
  setMouth(level > 0.11 ? 'open' : level > 0.025 ? 'half' : 'closed');
}

let playing = false;
let hideTimer;
function hideLater() {
  clearTimeout(hideTimer);
  if (!playing) hideTimer = setTimeout(() => (subtitle.textContent = ''), settings.subtitle_seconds * 1000);
}

function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws/overlay`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.type === 'level') onLevel(m.value);
    if (m.type === 'playing') {
      playing = m.value;
      if (!playing) {
        level = 0;
        setMouth('closed');
      }
      hideLater();
    }
    if (m.type === 'subtitle') {
      subtitle.textContent = m.text;
      hideLater();
    }
  };
  ws.onclose = () => {
    playing = false;
    setMouth('closed');
    hideLater();
    setTimeout(connect, 1000);
  };
}
connect();
