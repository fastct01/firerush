/** Frame-time telemetry: rolling statistics for the HUD and full per-frame logs for benchmarks. */

export interface FrameSample {
  frame: number;
  /** Time between animation frames (ms). */
  frameMs: number;
  /** CPU time spent in our frame callback (ms). */
  workMs: number;
  /** Heat solver step time (CPU-side, ms) summed over the ticks of this frame. */
  heatMs: number;
  /** GPU solver time from timer queries (ms), 0 if unavailable. */
  gpuMs: number;
  readbackBlockMs: number;
  readbackLatencyFrames: number;
  readbackLatencyMs: number;
  substeps: number;
  ticks: number;
  quality: number;
  gridSize: number;
  particles: number;
  /** Mutants on the field (0 in the settlement scenario, which has none), and sprites drawn: the siege benchmark's load. */
  mobs: number;
  sprites: number;
}

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[i];
}

export function summarize(values: number[]): { median: number; p95: number; p99: number; mean: number; max: number } {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
  return { median: percentile(s, 50), p95: percentile(s, 95), p99: percentile(s, 99), mean, max: s[s.length - 1] ?? 0 };
}

export class Telemetry {
  private ring: number[] = [];
  private workRing: number[] = [];
  recording: FrameSample[] | null = null;
  readonly size = 240;

  push(sample: FrameSample): void {
    this.ring.push(sample.frameMs);
    this.workRing.push(sample.workMs);
    if (this.ring.length > this.size) { this.ring.shift(); this.workRing.shift(); }
    if (this.recording) this.recording.push(sample);
  }

  stats(): { fps: number; median: number; p99: number; work: number } {
    const s = summarize(this.ring);
    const w = summarize(this.workRing);
    return { fps: s.mean > 0 ? 1000 / s.mean : 0, median: s.median, p99: s.p99, work: w.median };
  }

  /** Recent frame times for the sparkline. */
  recent(): readonly number[] { return this.ring; }
}

export function toCSV(samples: FrameSample[]): string {
  if (!samples.length) return '';
  const keys = Object.keys(samples[0]) as (keyof FrameSample)[];
  return [keys.join(','), ...samples.map((s) => keys.map((k) => s[k]).join(','))].join('\n');
}

export function download(name: string, text: string, type = 'text/plain'): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
