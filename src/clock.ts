// Wall clock with an optional offset to a reference time server.
//
// Everyone hears the same thing only if everyone agrees on what time it is.
// Device clocks are usually NTP-synced to within a few tens of milliseconds,
// which is good enough to start with (offset 0). For tighter sync, point
// `sync()` at an endpoint that returns the server time in epoch milliseconds,
// either as a bare number or as JSON {"now": <ms>}. The offset is estimated
// NTP-style from several round trips, keeping the one with the lowest RTT.

export class Clock {
  declare offsetMs: number;
  declare rttMs: number | null;
  declare source: string;
  declare allowDateHeader: boolean | undefined;
  declare fetchImpl: typeof fetch | undefined;
  declare samples: number | undefined;
  declare rtt: number;
  declare offset: number;

  constructor() {
    this.offsetMs = 0;
    this.rttMs = null;
    this.source = 'system';
  }

  /** Local monotonic wall clock in epoch ms (immune to system clock jumps). */
  local() {
    return performance.timeOrigin + performance.now();
  }

  /** Best estimate of true time in epoch ms. */
  now() {
    return this.local() + this.offsetMs;
  }

  /** Map a performance.now() timestamp to true epoch ms. */
  fromPerformance(perfMs: number): number {
    return performance.timeOrigin + perfMs + this.offsetMs;
  }

  async sync(url: string, { samples = 5, fetchImpl = fetch, allowDateHeader = false } = {}): Promise<{ rtt: number; offset: number }> {
    let best: { rtt: number; offset: number } | null = null;
    for (let i = 0; i < samples; i++) {
      const t0 = performance.now();
      const res = await fetchImpl(url, { cache: 'no-store' });
      const t1 = performance.now();
      if (!res.ok) throw new Error(`flowcast: time server answered ${res.status}`);
      const server = await parseServerTime(res, allowDateHeader);
      if (server === null) continue;
      const rtt = t1 - t0;
      const offset = server - (performance.timeOrigin + (t0 + t1) / 2);
      if (!best || rtt < best.rtt) best = { rtt, offset };
    }
    if (!best) throw new Error('flowcast: time server returned no usable timestamp');
    this.offsetMs = best.offset;
    this.rttMs = best.rtt;
    this.source = url;
    return best;
  }
}

async function parseServerTime(res: Response, allowDateHeader: boolean): Promise<number | null> {
  const text = (await res.text()).trim();
  let v = Number(text);
  if (!Number.isFinite(v)) {
    try { v = Number(JSON.parse(text).now); } catch { v = NaN; }
  }
  if (Number.isFinite(v) && v > 1e12) return v;
  // HTTP Date header: one-second resolution, so only on explicit opt-in.
  const date = allowDateHeader ? res.headers.get('date') : null;
  return date ? Date.parse(date) + 500 : null;
}
