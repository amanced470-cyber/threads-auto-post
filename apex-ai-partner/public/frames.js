// 最新の1枚だけを持っておき、1秒ごとにJPEGにして返す
let latest = null;

onmessage = async ({ data: { readable, maxSize } }) => {
  const canvas = new OffscreenCanvas(1, 1);
  const context = canvas.getContext('2d', { alpha: false });
  let busy = false;

  setInterval(async () => {
    if (!latest || busy) return;
    busy = true;
    try {
      const { displayWidth: w, displayHeight: h } = latest;
      const scale = Math.min(1, maxSize / Math.max(w, h));
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      context.drawImage(latest, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
      const buffer = await blob.arrayBuffer();
      postMessage(buffer, [buffer]);
    } finally {
      busy = false;
    }
  }, 1000);

  const reader = readable.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    latest?.close();
    latest = value;
  }
};
