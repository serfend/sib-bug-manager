// @ts-check
// Values are encoder ceilings, not measured link capacity. Leave headroom on a
// shared 10 Mbps uplink for keyframes, retransmission and other applications.
const presets = {
  auto:   { edge: 1920, frames: 22, kbps: 4600 },
  detail: { edge: 2560, frames: 18, kbps: 5200 },
  smooth: { edge: 1600, frames: 30, kbps: 4000 },
  saver:  { edge: 1280, frames: 12, kbps: 1200 },
}

// Give up frame rate before shrinking text. A severe drop can skip steps.
const steps = [
  { edge: 1920, frames: 16, kbps: 3200 },
  { edge: 1600, frames: 15, kbps: 2200 },
  { edge: 1280, frames: 12, kbps: 1300 },
  { edge: 960, frames: 10, kbps: 720 },
]

/** @typedef {keyof typeof presets} Mode */
/** @param {Mode} mode @param {number} [level] */
export function encoding(mode, level = 0) {
  const base = presets[mode]
  const step = steps[level - 1]
  if (!step) return base
  return {
    edge: Math.min(base.edge, step.edge),
    frames: Math.min(base.frames, step.frames),
    kbps: Math.min(base.kbps, step.kbps),
  }
}

/** @param {MediaStreamTrack} track @param {ReturnType<typeof encoding>} target */
export function parameters(track, { edge, frames, kbps }) {
  const { width = 0, height = 0 } = track.getSettings()
  return {
    maxBitrate: kbps * 1000, maxFramerate: frames,
    scaleResolutionDownBy: Math.max(1, width / edge, height / edge),
  }
}

export const initial = { level: 0, pressure: 0, clear: 0, cooldown: 0, available: 0 }

/**
 * Samples arrive once per second. The browser's estimate is demand dependent:
 * a quiet screen or a low starting estimate alone must not trigger downscaling.
 * @param {typeof initial} state
 * @param {{kbps?: number, available?: number, queue?: number, loss?: number,
 *          rtt?: number, cpu?: boolean, bandwidth?: boolean}} sample
 */
export function adapt(state, sample) {
  const { level } = state
  const { available = 0, kbps = 0, loss = 0, rtt = 0, queue = 0 } = sample
  const current = steps[level - 1]?.kbps ?? presets.auto.kbps
  const busy = available > 0 && (kbps > available * .7 || (sample.bandwidth && kbps > available * .4) || queue >= 70)
  // A large fall is different from ramping up after an idle desktop.
  const falling = state.available > 0 && available < state.available * .7
  const tight = busy && available < current * .95 && available <= state.available * 1.03
  const severe = loss >= .08 || queue >= 280 || rtt >= 450 || (tight && falling && available < current * .65)
  const stressed = severe || tight || loss >= .025 || queue >= 150 || rtt >= 260 || sample.cpu
  const cooldown = Math.max(0, state.cooldown - 1)
  const pressure = stressed && !cooldown ? state.pressure + 1 : 0
  if (!cooldown && level < steps.length && (severe || pressure >= 2)) {
    let next = level + 1
    if (busy && (severe || tight)) {
      while (next < steps.length && steps[next - 1].kbps > available * .82) next++
    } else if (severe) next = Math.min(steps.length, level + 2)
    return { ...initial, level: next, cooldown: 3, available }
  }

  // Probe one step at a time. Avoid bouncing at a saturated bottleneck, while
  // allowing capped senders to discover spare capacity after congestion clears.
  const healthy = !stressed && loss < .01 && queue < 100 && rtt < 200
  const clear = level && healthy ? state.clear + 1 : 0
  const higher = steps[level - 2]?.kbps ?? presets.auto.kbps
  if ((clear >= 5 && available >= higher * 1.05) ||
      (clear >= 9 && (!available || available >= current * 1.2)) || (clear >= 15 && !busy)) {
    return { ...initial, level: level - 1, cooldown: 3, available }
  }
  return { level, pressure, clear, cooldown, available }
}
