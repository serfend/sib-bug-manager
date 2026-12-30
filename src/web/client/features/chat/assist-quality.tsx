import { useEffect, useMemo, useRef, useState } from 'react'
import { Gauge, Monitor, Signal, SignalLow, Sparkles, Zap } from 'lucide-react'
import { useApp } from '../../core/workspace'
import { MenuItem, Popup } from '../../ui/controls'
import { adapt, encoding, initial, parameters } from './assist-bandwidth.mjs'
import { connectionPath } from './assist-ice'

const modes = {
  auto: { name: '自动', icon: Sparkles },
  detail: { name: '高清', icon: Monitor },
  smooth: { name: '流畅', icon: Zap },
  saver: { name: '省流', icon: Gauge },
}
type Mode = keyof typeof modes
type Sample = {
  time: number; bytes: number; frames: number; resolution?: string; fps?: number; kbps?: number
  rtt?: number; path?: string; available?: number; loss?: number; queue?: number
  packets?: number; lost?: number; delay?: number; reportTime?: number; cpu: boolean; bandwidth: boolean
}

function measure(report: RTCStatsReport, sharing: boolean, previous?: Sample): Sample {
  let pair: RTCIceCandidatePairStats | undefined
  let video: RTCOutboundRtpStreamStats & RTCInboundRtpStreamStats | undefined
  report.forEach(item => {
    if (item.type === 'transport' && item.selectedCandidatePairId) pair = report.get(item.selectedCandidatePairId)
    if (!pair && item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded') pair = item
    if (item.type === (sharing ? 'outbound-rtp' : 'inbound-rtp') && item.kind === 'video') video = item
  })
  const remote = sharing && video?.remoteId ? report.get(video.remoteId) : undefined
  const rtt = remote?.roundTripTime ?? pair?.currentRoundTripTime
  const bytes = (sharing ? video?.bytesSent : video?.bytesReceived) ?? 0
  const frames = (sharing ? video?.framesEncoded : video?.framesDecoded) ?? 0
  const time = performance.now()
  const elapsed = previous ? time - previous.time : 0
  const delta = (value: number, factor: number) => previous && elapsed > 0 && value >= 0 ? Math.round(value * factor / elapsed) : undefined
  const packets = sharing ? video?.packetsSent : video?.packetsReceived
  const count = packets != null && previous?.packets != null ? packets - previous.packets : 0
  const delay = video?.totalPacketSendDelay
  const lost = video?.packetsLost
  const missing = lost != null && previous?.lost != null ? Math.max(0, lost - previous.lost) : 0
  // RTCP reports can be less frequent than our samples. Don't react to one
  // lossy interval more than once, or to a cumulative counter after a reset.
  const loss = sharing ? remote?.timestamp !== previous?.reportTime ? remote?.fractionLost : undefined :
    count > 0 && lost != null ? missing / (count + missing) : undefined
  return {
    bytes, frames, time, packets, delay, lost, loss, reportTime: remote?.timestamp,
    queue: count > 0 && delay != null && previous?.delay != null ? Math.max(0, delay - previous.delay) * 1000 / count : undefined,
    rtt: rtt == null ? undefined : Math.round(rtt * 1000),
    available: pair?.availableOutgoingBitrate ? pair.availableOutgoingBitrate / 1000 : undefined,
    path: pair ? connectionPath(report, pair) : undefined,
    resolution: video?.frameWidth && video.frameHeight ? video.frameWidth + ' × ' + video.frameHeight : undefined,
    fps: video?.framesPerSecond ?? delta(frames - (previous?.frames ?? 0), 1000),
    kbps: delta(bytes - (previous?.bytes ?? 0), 8),
    cpu: video?.qualityLimitationReason === 'cpu',
    bandwidth: video?.qualityLimitationReason === 'bandwidth',
  }
}

async function tune(sender: RTCRtpSender, mode: Mode, target: ReturnType<typeof encoding>) {
  const track = sender.track
  if (!track) return
  const params = sender.getParameters()
  if (!params.encodings?.length) throw Error('缺少视频编码参数')
  const limits = parameters(track, target)
  for (const item of params.encodings) Object.assign(item, limits)
  const motion = mode === 'smooth'
  params.degradationPreference = motion ? 'maintain-framerate' :
    mode === 'detail' || target.kbps <= 3200 ? 'maintain-resolution' : 'balanced'
  await sender.setParameters(params)
  track.contentHint = motion ? 'motion' : mode === 'detail' ? 'text' : 'detail'
}

const rate = (kbps?: number) => kbps == null ? '采样中' : kbps < 1000 ? kbps + ' kbps' :
  Number((kbps / 1000).toFixed(2)) + ' Mbps'

export function AssistQuality({ peer, sharing, revision, paused }: {
  peer: RTCPeerConnection; sharing: boolean; revision: number; paused: boolean
}) {
  const { toast } = useApp()
  const [mode, select] = useState<Mode>('auto')
  const [state, step] = useState(initial)
  const [stats, update] = useState<Sample>()
  const [applied, setApplied] = useState<number>()
  const updates = useRef(Promise.resolve())
  const target = useMemo(() => encoding(mode, state.level), [mode, state.level])
  const limited = target.kbps < encoding(mode).kbps
  useEffect(() => {
    let disposed = false
    let timer: number
    let previous: Sample | undefined
    const probeUntil = performance.now() + 3500
    async function sample() {
      try {
        const report = await peer.getStats()
        if (disposed) return
        const next = measure(report, sharing, previous)
        previous = next
        update(next)
        // New sources start with a large keyframe and a conservative BWE.
        if (sharing && !paused && peer.connectionState === 'connected' &&
            (next.time >= probeUntil || (next.loss ?? 0) >= .08)) step(old => adapt(old, next))
      } catch { /* Metrics are optional and must not interrupt the call. */ }
      if (!disposed) timer = window.setTimeout(sample, sharing && !paused ? 1000 : 2000)
    }
    void sample()
    return () => { disposed = true; clearTimeout(timer) }
  }, [peer, sharing, paused, revision])

  useEffect(() => {
    const sender = peer.getSenders().find(item => item.track?.kind === 'video')
    if (!sender) return
    let disposed = false
    // Each setParameters transaction must finish before reading the next one.
    updates.current = updates.current.then(async () => {
      if (disposed) return
      try {
        await tune(sender, mode, target)
        if (!disposed) setApplied(target.kbps)
      } catch {
        if (disposed) return
        setApplied(undefined)
        if (mode !== 'auto') {
          select('auto')
          toast('此设备不支持指定画质，已恢复自动调节')
        }
      }
    })
    return () => { disposed = true }
  }, [peer, mode, target, revision])

  const rtt = stats?.rtt === undefined ? undefined : stats.rtt + ' ms'
  const weak = (stats?.loss ?? 0) >= .025 || (stats?.rtt ?? 0) >= 260 || state.pressure > 0
  const Bars = weak ? SignalLow : Signal
  const title = sharing ? '共享画质与连接信息' : '连接信息'
  return <Popup className="assist-quality" name={title} tip={title} wide={292} align="right"
    trigger={<><Bars size={17} data-weak={weak} />
      <span>{sharing ? modes[mode].name : stats?.path ?? '连接'}</span>
      {rtt && <small>{rtt}</small>}</>}>
    {close => <div className="assist-metrics">
      <div className="assist-network" data-weak={weak}>
        <Bars size={16} />{paused ? '已暂停' : weak ? '连接波动' : !stats ? '检测中' :
          limited && applied ? '动态降档' : '连接正常'}
        <span>{stats?.path}</span>
      </div>
      <dl>
        <div><dt>视频分辨率</dt><dd>{stats?.resolution ?? '检测中'}</dd></div>
        <div><dt>帧率</dt><dd>{stats?.fps == null ? '检测中' : Math.round(stats.fps) + ' fps'}</dd></div>
        <div><dt>往返延迟</dt><dd>{rtt ?? '检测中'}</dd></div>
        <div><dt>丢包率</dt><dd>{stats?.loss == null ? '采样中' : (stats.loss * 100).toFixed(1) + '%'}</dd></div>
        <div><dt>实时码率</dt><dd>{rate(stats?.kbps)}</dd></div>
        {sharing && <div><dt>视频上限</dt><dd>{applied ? rate(applied) : '设备调节'}</dd></div>}
      </dl>
      {sharing && <>
        <div className="menu-label">共享画质</div>
        {(Object.keys(modes) as Mode[]).map(key => {
          const { icon: Icon, name } = modes[key]
          const { edge, frames } = encoding(key)
          return <MenuItem key={key} selected={mode === key} onClick={() => { select(key); close() }}>
            <Icon size={15} />{name}
            <small>{key === 'auto' ? '随网络调节' : edge + ' px · ' + frames + ' fps'}</small>
          </MenuItem>
        })}
      </>}
    </div>}
  </Popup>
}
