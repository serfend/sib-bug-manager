// @ts-check
/** @import { Assistance, AssistCommand, AssistCandidate } from '../../shared/chat-types.js' */
import { check } from './workspace-rules.mjs'

export const assistanceTable = `
  CREATE TABLE IF NOT EXISTS chat_assists (
    message bigint PRIMARY KEY REFERENCES chat_messages(id) ON DELETE CASCADE,
    sharer integer NOT NULL, state text NOT NULL, expires bigint NOT NULL,
    offer text, answer text
  );
  CREATE INDEX IF NOT EXISTS chat_assist_pending ON chat_assists(expires)
    WHERE state IN ('pending','accepted','live');`

/** @param {Assistance} current */
export function publicAssist({ sharer, state, expires }) {
  if (expires <= Date.now()) {
    if (state === 'pending') state = 'expired'
    if (state === 'accepted' || state === 'live') state = 'ended'
  }
  return { sharer, state, expires }
}

/** @typedef {Assistance & {sender:number,offer:string|null,answer:string|null}} AssistRow */

// Keep late ICE candidates in the same short-lived fields as the descriptions.
// Existing sessions and sessions without late candidates use plain SDP.
/** @param {string|null} raw @returns {{sdp?: string, candidates?: AssistCandidate[]}} */
function description(raw) {
  if (!raw) return {}
  return raw.startsWith('{') ? JSON.parse(raw) : { sdp: raw }
}

/** @param {AssistRow} row @param {number} actor */
export function assistStatus(row, actor) {
  const current = publicAssist(row)
  if (current.state !== 'accepted' && current.state !== 'live') return current
  return { ...current, ...description(actor === row.sharer ? row.answer : row.offer) }
}

/** @param {AssistRow} row @param {number} actor @param {AssistCandidate[]} batch */
export function appendCandidates(row, actor, batch) {
  const { state } = publicAssist(row)
  const sharing = actor === row.sharer
  check((state === 'accepted' && sharing && row.offer) || (state === 'live' && row.answer),
    '协助未就绪或已完成连接', 409)
  const key = sharing ? 'offer' : 'answer'
  const { sdp, candidates = [] } = description(row[key])
  const count = candidates.length
  for (const item of batch) {
    if (!candidates.some(c => c.candidate === item.candidate && c.sdpMLineIndex === item.sdpMLineIndex)) {
      candidates.push(item)
    }
  }
  check(candidates.length <= 32, '共享网络地址过多')
  if (count === candidates.length) return null
  return { ...row, [key]: JSON.stringify({ sdp, candidates }) }
}

// Room writes are serialized by the chat transaction. Each side gets just one
// description; a second tab cannot replace a running connection's endpoint.
/** @param {AssistRow} row @param {number} actor @param {AssistCommand} command @param {string} [sdp] */
export function advanceAssist(row, actor, command, sdp) {
  const current = publicAssist(row)
  const { state, sharer } = current
  const conflict = '协助状态已变更或邀请已过期'
  if (command === 'accept' || command === 'decline' || command === 'cancel') {
    check(state === 'pending', conflict, 409)
    check((command === 'cancel') === (row.sender === actor), '无权处理此邀请', 403)
    current.state = command === 'cancel' ? 'cancelled' : command === 'decline' ? 'declined' : 'accepted'
    if (command === 'accept') current.expires = Date.now() + 120000
  } else if (command === 'end') {
    check(state === 'accepted' || state === 'live', conflict, 409)
    current.state = 'ended'
  } else if (command === 'connected') {
    check(state === 'live' && sharer === actor && row.answer, conflict, 409)
    current.expires = Date.now() + 3600000
  } else {
    check(state === 'accepted' && sdp, conflict, 409)
    if (command === 'offer') {
      check(sharer === actor && !row.offer, conflict, 409)
      return { ...current, offer: sdp, answer: null }
    }
    check(command === 'answer' && sharer !== actor && row.offer && !row.answer, conflict, 409)
    current.state = 'live'
    const { candidates } = description(row.offer)
    return { ...current, offer: candidates ? JSON.stringify({ candidates }) : null, answer: sdp }
  }
  return { ...current, offer: null, answer: null }
}
