import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { parse } from 'yaml';

const DEFAULTS = {
  personality: '毒舌だけど憎めない相方。1回15文字前後。撃ち合い中は黙る',
  voice: 'Puck',
  model: 'gemini-3.8-live',
  silence_ms: 700,
  image_max_size: 1024,
  subtitle_seconds: 4,
  character: {
    body: 'body.svg',
    eyes_open: 'eyes_open.svg',
    eyes_closed: 'eyes_closed.svg',
    mouth_closed: 'mouth_closed.svg',
    mouth_half: 'mouth_half.svg',
    mouth_open: 'mouth_open.svg',
  },
  port: 8787,
};

const withoutNulls = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v != null));
// メモ帳が付けることのあるBOMを取り除く
const readText = (file) => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');

export function loadConfig(file) {
  const raw = withoutNulls(parse(readText(file)));
  const config = { ...DEFAULTS, ...raw, character: { ...DEFAULTS.character, ...withoutNulls(raw.character) } };
  for (const key of ['silence_ms', 'image_max_size', 'subtitle_seconds', 'port']) {
    if (!(Number.isFinite(config[key]) && config[key] > 0)) {
      throw new Error(`config.yaml の ${key} は正の数字にしてください`);
    }
  }
  config.personality = String(config.personality).trim();
  return config;
}

export function loadApiKey(file) {
  let text;
  try {
    text = readText(file);
  } catch {
    return '';
  }
  return (parseEnv(text).GEMINI_API_KEY ?? '').trim();
}
