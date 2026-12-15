// AudioWorkletProcessor that runs the engine on the audio thread.
//
// The main thread tells us `frameOffset`: absolute song position minus the
// context's frame counter. Song position for a block is then simply
// currentFrame + frameOffset.

import { Engine, Fingerprint } from './engine.js';

const RESYNC_TOLERANCE = 240; // samples (5 ms). Smaller corrections are ignored.

class FlowcastProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions || {};
    this.engine = new Engine(o.params);
    this.frameOffset = typeof o.frameOffset === 'number' ? o.frameOffset : null;
    this.fingerprint = o.fingerprint === false ? null : new Fingerprint();
    this.port.onmessage = e => this.onMessage(e.data);
  }

  onMessage(m) {
    if (m.type === 'anchor') {
      if (this.frameOffset === null || Math.abs(m.frameOffset - this.frameOffset) > RESYNC_TOLERANCE) {
        this.frameOffset = m.frameOffset;
      }
    } else if (m.type === 'params') {
      this.engine.setParams(m.params, !!m.rebuild);
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    if (this.frameOffset === null) return true;
    const L = out[0], R = out[1] || null;
    const n0 = currentFrame + this.frameOffset;
    this.engine.render(L, R, n0, L.length);
    if (this.fingerprint) {
      const fp = this.fingerprint.push(L, R || L, n0, L.length);
      if (fp) this.port.postMessage({ type: 'fingerprint', ...fp, voices: this.engine.voices.length });
    }
    return true;
  }
}

registerProcessor('flowcast', FlowcastProcessor);
