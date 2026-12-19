class Probe extends AudioWorkletProcessor {
  constructor() { super(); this.born = currentFrame; this.calls = []; }
  process(_i, outputs) {
    if (this.calls.length < 4) this.calls.push(currentFrame);
    if (this.calls.length === 4 && !this.sent) { this.sent = true; this.port.postMessage({ born: this.born, calls: this.calls }); }
    outputs[0][0].fill(1);
    return true;
  }
}
registerProcessor('probe', Probe);
