import type { AssistCandidate } from '../../../../shared/chat-types'
import type { ChatApi } from './chat-api'

type Exchange = {
  api: ChatApi; room: string; id: number; signal: AbortSignal; trickle?: boolean
}

// Give host candidates one short gathering window. Older servers only support
// a single SDP per endpoint, so they still need the full gathering window.
async function describe(peer: RTCPeerConnection, signal: AbortSignal, wait: number) {
  await peer.setLocalDescription()
  signal.throwIfAborted()
  if (peer.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
    const timer = window.setTimeout(finish, wait)
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      peer.removeEventListener('icegatheringstatechange', change)
      resolve()
    }
    function change() {
      if (peer.iceGatheringState === 'complete') finish()
    }
    signal.addEventListener('abort', finish, { once: true })
    peer.addEventListener('icegatheringstatechange', change)
  })
  signal.throwIfAborted()
  return peer.localDescription!.sdp
}

export async function publish(peer: RTCPeerConnection, command: 'offer' | 'answer',
  { api, room, id, signal, trickle }: Exchange) {
  const sdp = await describe(peer, signal, trickle ? 100 : 6000)
  const pending: AssistCandidate[] = []
  let published = false, sending = false, sent = 0
  let timer: number | undefined
  function schedule() {
    if (!published || sending || timer !== undefined || !pending.length || signal.aborted) return
    timer = window.setTimeout(flush, 50)
  }
  async function flush() {
    timer = undefined
    if (signal.aborted || peer.connectionState === 'connected') return
    sending = true
    const batch = pending.splice(0)
    try {
      await api.assistIce(room, id, batch, signal)
    } catch (error) {
      // A direct connection may already have closed the signaling window.
      const status = (error as { status?: number }).status
      if (!signal.aborted && (!status || status >= 500) && peer.iceConnectionState !== 'connected') {
        await api.assistIce(room, id, batch, signal).catch(() => {})
      }
    } finally {
      sending = false
      schedule()
    }
  }
  if (trickle && peer.iceGatheringState !== 'complete') {
    peer.addEventListener('icecandidate', ({ candidate }) => {
      if (!candidate?.candidate || candidate.sdpMLineIndex == null || sent >= 32) return
      pending.push({ candidate: candidate.candidate, sdpMLineIndex: candidate.sdpMLineIndex })
      sent++
      schedule()
    }, { signal })
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  }
  await api.assist(room, id, command, sdp)
  published = true
  schedule()
}

// Status reads contain all late candidates, including those sent before the
// remote description was applied. The server preserves their insertion order.
export async function receive(peer: RTCPeerConnection, candidates: AssistCandidate[], offset: number) {
  while (offset < candidates.length && peer.signalingState !== 'closed') {
    const candidate = candidates[offset++]
    try { await peer.addIceCandidate(candidate) } catch { /* Keep trying other available paths. */ }
  }
  return offset
}

export function connectionPath(report: RTCStatsReport, pair: RTCIceCandidatePairStats) {
  const types = [pair.localCandidateId, pair.remoteCandidateId].map(id => report.get(id)?.candidateType)
  if (types.includes('relay')) return 'TURN 中继'
  if (types.includes('srflx') || types.includes('prflx')) return 'P2P 打洞'
  if (types.every(type => type === 'host')) return 'P2P 直连'
  return '检测中'
}
