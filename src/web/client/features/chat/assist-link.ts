import { useEffect, useRef, useState, type RefObject } from 'react'
import type { AssistCommand } from '../../../../shared/chat-types'
import type { ChatApi } from './chat-api'
import { useApp } from '../../core/workspace'
import { encoding, parameters } from './assist-bandwidth.mjs'
import { publish, receive } from './assist-ice'

export type LinkProps = {
  api: ChatApi; room: string; id: number; stream?: MediaStream
  change: (id: number, command: AssistCommand) => Promise<void>; leave: () => void
}

export async function pickDisplay() {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { max: 2560 }, height: { max: 1440 }, frameRate: { ideal: 30, max: 30 } }, audio: false,
  })
  const track = stream.getVideoTracks()[0]
  if (!track || track.readyState === 'ended') {
    stopStream(stream)
    throw new DOMException('没有可共享的画面')
  }
  track.contentHint = 'detail'
  return stream
}

export function stopStream(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop())
}

export function send(channel: RTCDataChannel | undefined, value: object) {
  if (channel?.readyState !== 'open' || channel.bufferedAmount > 65536) return false
  try { channel.send(JSON.stringify(value)); return true } catch { return false }
}

type Controls = { end: () => void; pause: () => void; replace: () => Promise<void> }
type Phase = 'waiting' | 'connecting' | 'live' | 'reconnecting'

export function useAssistLink({ api, room, id, stream, change, leave }: LinkProps, video: RefObject<HTMLVideoElement | null>) {
  const { toast } = useApp()
  const notify = useRef(toast)
  notify.current = toast
  const controls = useRef<Controls>(null)
  const [peer, setPeer] = useState<RTCPeerConnection>()
  const [channel, setChannel] = useState<RTCDataChannel>()
  const [phase, setPhase] = useState<Phase>(stream ? 'connecting' : 'waiting')
  const [started, start] = useState(0)
  const [paused, pause] = useState(false)
  const [switching, switchingSource] = useState(false)
  const [revision, revise] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const player = video.current!
    let source = stream
    let sender: RTCRtpSender | undefined
    let pc: RTCPeerConnection | undefined
    let data: RTCDataChannel | undefined
    let timer: number | undefined
    let deadline: number | undefined
    let negotiated = false, established = false, checking = false, pending = false
    let received = 0
    let retries = 0, generation = 0
    function close(report: boolean) {
      if (signal.aborted) return
      controller.abort()
      clearTimeout(timer)
      clearTimeout(deadline)
      stopStream(source)
      data?.close()
      pc?.close()
      player.srcObject = null
      if (report) void change(id, 'end').catch(() => {})
    }
    function finish(reason?: string, report = true) {
      if (signal.aborted) return
      close(report)
      if (reason) notify.current(reason)
      leave()
    }
    const end = () => finish()
    function timeout(ms: number) {
      clearTimeout(deadline)
      deadline = window.setTimeout(() => finish('共享连接已断开，请检查网络或中继配置'), ms)
    }
    function attach(next: MediaStream) {
      source = next
      player.srcObject = source
      const track = source.getVideoTracks()[0]
      track.addEventListener('ended', end, { once: true, signal })
      if (track.readyState === 'ended') end()
    }
    function syncSource(reset = false) {
      if (!source) return
      const paused = !source.getVideoTracks()[0].enabled
      pause(paused)
      if (reset) revise(++generation)
      send(data, { type: 'source', paused, revision: generation })
    }
    controls.current = {
      end,
      pause() {
        const track = source?.getVideoTracks()[0]
        if (!track || signal.aborted) return
        // Disable at the capture track, not just in the local player.
        track.enabled = !track.enabled
        syncSource(!track.enabled)
      },
      async replace() {
        if (!source || !sender || signal.aborted) return
        switchingSource(true)
        let next: MediaStream | undefined
        try {
          next = await pickDisplay()
          signal.throwIfAborted()
          const track = next.getVideoTracks()[0]
          const old = source.getVideoTracks()[0]
          track.enabled = old.enabled
          await sender.replaceTrack(track)
          signal.throwIfAborted()
          old.removeEventListener('ended', end)
          stopStream(source)
          attach(next)
          syncSource(true)
        } catch {
          stopStream(next)
          if (!signal.aborted) notify.current('未更换共享画面，仍保留原来的窗口')
        } finally { if (!signal.aborted) switchingSource(false) }
      },
    }
    function bind(input: RTCDataChannel) {
      if (input.label !== 'pointer' || data || signal.aborted) return input.close()
      data = input
      function ready() {
        setChannel(input)
        syncSource()
      }
      if (input.readyState === 'open') ready()
      else input.addEventListener('open', ready, { once: true, signal })
      input.addEventListener('close', end, { signal })
      if (!stream) input.addEventListener('message', ({ data }) => {
        if (typeof data !== 'string' || data.length > 100) return
        try {
          const message = JSON.parse(data)
          if (message.type === 'source' && typeof message.paused === 'boolean') {
            pause(message.paused)
            if (Number.isSafeInteger(message.revision)) revise(message.revision)
          }
        } catch { /* Ignore unknown channel messages. */ }
      }, { signal })
    }
    function confirm() {
      if (established || !negotiated || signal.aborted || pc?.connectionState !== 'connected') return
      established = true
      // Keep the candidate exchange open until ICE and DTLS actually succeed.
      if (stream) void api.assist(room, id, 'connected').catch(() => finish('无法确认协助连接，请重新发起'))
    }
    function setup(iceServers?: RTCIceServer[]) {
      const connection = new RTCPeerConnection({
        iceServers, iceTransportPolicy: 'all', iceCandidatePoolSize: iceServers?.length ? 1 : 0,
      })
      connection.addEventListener('connectionstatechange', () => {
        switch (connection.connectionState) {
          case 'connected':
            clearTimeout(deadline)
            setPhase('live')
            start(time => time || Date.now())
            syncSource()
            confirm()
            break
          case 'disconnected':
            setPhase('reconnecting')
            timeout(9000)
            break
          case 'failed':
          case 'closed':
            finish(established ? '远程协助连接已断开' : '无法建立连接，请检查网络或配置 TURN 中继')
        }
      }, { signal })
      if (source) {
        const track = source.getVideoTracks()[0]
        // Apply the budget to the first keyframe, before the stats UI mounts.
        try {
          sender = connection.addTransceiver(track, {
            direction: 'sendonly', streams: [source], sendEncodings: [parameters(track, encoding('auto'))],
          }).sender
        } catch {
          sender = connection.addTrack(track, source)
        }
        bind(connection.createDataChannel('pointer'))
      } else {
        connection.ondatachannel = event => bind(event.channel)
        connection.addEventListener('track', ({ track }) => {
          if (track.kind === 'video') player.srcObject = new MediaStream([track])
          track.addEventListener('ended', end, { signal })
        }, { signal })
      }
      setPeer(connection)
      return connection
    }
    // SSE hints let both sides react without waiting for the next poll. Coalesce
    // bursts and keep a fallback for proxies that buffer or drop events.
    function schedule(delay: number) {
      clearTimeout(timer)
      if (!signal.aborted) timer = window.setTimeout(poll, delay)
    }
    function wake(event: Event) {
      const project = (event as CustomEvent).detail?.project
      if (established || (project && project !== api.project)) return
      if (checking) pending = true
      else schedule(40)
    }
    async function poll() {
      checking = true
      try {
        const status = await api.assistStatus(room, id, signal)
        if (signal.aborted) return
        if (status.state !== 'accepted' && status.state !== 'live') return finish('远程协助已结束', false)
        const exchange = { api, room, id, signal, trickle: status.trickle }
        if (!pc) {
          if (status.state === 'live') return finish('协助已在其他设备连接', false)
          pc = setup(status.iceServers)
          if (stream) {
            await publish(pc, 'offer', exchange)
            if (!signal.aborted) timeout(25000)
          }
        }
        if (!negotiated && status.sdp) {
          if (!stream) setPhase('connecting')
          await pc.setRemoteDescription({ type: stream ? 'answer' : 'offer', sdp: status.sdp })
          signal.throwIfAborted()
          if (!stream) {
            timeout(25000)
            await publish(pc, 'answer', exchange)
          }
          negotiated = true
          confirm()
        }
        if (negotiated && !established && status.candidates) {
          received = await receive(pc, status.candidates, received)
        }
        retries = 0
        // Never stop revalidating the workspace session and project permissions.
        schedule(established ? 8000 : pending ? 40 : negotiated || stream ? 1250 : 3000)
      } catch (error) {
        if (signal.aborted) return
        const status = (error as { status?: number }).status
        if (negotiated && (!status || status >= 500) && retries++ < 1) schedule(900)
        else finish(status ? (error as Error).message : '共享连接失败，请重新发起协助', status !== 409)
      } finally {
        checking = false
        pending = false
      }
    }
    if (stream) attach(stream)
    window.addEventListener('pagehide', end, { signal })
    window.addEventListener('sib:stop-sharing', end, { signal })
    window.addEventListener('sib-chat', wake, { signal })
    if (!signal.aborted) void poll()
    return () => {
      controls.current = null
      close(true)
    }
  }, [api, room, id, stream, change, leave, video])
  return { controls, phase, started, paused, switching, peer, channel, revision }
}
