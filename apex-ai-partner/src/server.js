import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadApiKey, loadConfig } from './config.js';

const root = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const fail = (message) => {
  console.error(`\n[エラー] ${message}\n`);
  process.exit(1);
};

let config;
try {
  config = loadConfig(root('config.yaml'));
} catch (e) {
  fail(`config.yaml を読めません: ${e.message}`);
}
const apiKey = loadApiKey(root('.env'));
if (!apiKey) fail('.env に GEMINI_API_KEY が設定されていません。.env.example を参考に書いてください。');

const getConfig = () => {
  try {
    config = loadConfig(root('config.yaml'));
  } catch (e) {
    console.error(`config.yaml に誤りがあるため、前回の設定を使います: ${e.message}`);
  }
  return config;
};

const { port } = config;
const { server } = createApp({ apiKey, getConfig });
server.on('error', (e) =>
  fail(e.code === 'EADDRINUSE' ? `ポート ${port} は使用中です。すでに起動していないか確認してください。` : e.message),
);
server.listen(port, '127.0.0.1', () => {
  const url = `http://localhost:${port}`;
  console.log(`\nAI相方を起動しました。このウィンドウは閉じないでください。
  操作画面      : ${url}/control
  OBS用キャラ画面: ${url}/overlay\n`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', `${url}/control`], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
  }
});
