// Ambient declarations for browser APIs that TypeScript's DOM library does
// not ship, and for build-time constants.

/** The worklet's source, inlined by scripts/build.js (undefined in src/). */
declare const __FLOWCAST_WORKLET__: string | undefined;

// AudioWorkletGlobalScope (src/worklet.ts runs there)
declare const sampleRate: number;
declare const currentFrame: number;
declare function registerProcessor(name: string, processorCtor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: AudioWorkletNodeOptions);
}

// Audio Session API (Safari 16.4+)
interface AudioSession { type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record' }
interface Navigator { readonly audioSession?: AudioSession }
