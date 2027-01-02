// マイク: 16kHz・16bitのPCMを40msずつ送る
class Recorder extends AudioWorkletProcessor {
  buffer = new Int16Array(640);
  length = 0;
  process([[channel]]) {
    for (const sample of channel ?? []) {
      this.buffer[this.length++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.length === this.buffer.length) {
        this.port.postMessage(this.buffer.buffer, [this.buffer.buffer]);
        this.buffer = new Int16Array(640);
        this.length = 0;
      }
    }
    return true;
  }
}

// AIの声: 届いたPCMを順番に再生し、口パク用の音量を知らせる
class Player extends AudioWorkletProcessor {
  queue = [];
  offset = 0;
  sum = 0;
  count = 0;
  playing = false;
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === 'clear') {
        this.queue = [];
        this.offset = 0;
      } else {
        this.queue.push(new Int16Array(data));
      }
    };
  }
  process(_, [[out]]) {
    let i = 0;
    while (i < out.length && this.queue.length) {
      const sample = this.queue[0][this.offset++] / 32768;
      out[i++] = sample;
      this.sum += sample * sample;
      if (this.offset >= this.queue[0].length) {
        this.queue.shift();
        this.offset = 0;
      }
    }
    if (i > 0 && !this.playing) {
      this.playing = true;
      this.port.postMessage({ type: 'playing', value: true });
    }
    this.count += out.length;
    if (this.playing && this.count >= 960) {
      this.port.postMessage({ type: 'level', value: Math.sqrt(this.sum / this.count) });
      this.sum = this.count = 0;
      if (!this.queue.length) {
        this.playing = false;
        this.port.postMessage({ type: 'level', value: 0 });
        this.port.postMessage({ type: 'playing', value: false });
      }
    } else if (!this.playing) {
      this.sum = this.count = 0;
    }
    return true;
  }
}

registerProcessor('recorder', Recorder);
registerProcessor('player', Player);
