// @ts-check
/** @import { ChatRoom } from './chat-types.js' */
/** @import { Member } from './workspace-types.js' */
import { isAdmin } from './permissions.mjs'

export const cardLimit = 24
export const groupLimit = 200
export const remarkLimit = 40
export const announcementLimits = { title: 60, text: 2000 }
export const defaultNotifications = { atMe: true, atAll: true, announcement: true, todo: true }
export const policyBatchLimit = 1000
export const allMentions = ['全体成员', '所有人', '全体']

/** @param {ChatRoom} room @param {number} actor */
export function pendingAnnouncement(room, actor) {
  return !!room.announcement && !room.announcement.confirmed.includes(actor)
}

/** @param {ChatRoom} room @param {Member} member */
export function groupManager(room, member) {
  return room.kind !== 'direct' && room.members.includes(member.id) &&
    (room.owner === member.id || isAdmin(member) || !!room.admins?.includes(member.id))
}

/** @param {ChatRoom} room @param {Member} actor @param {Member} target */
export function memberRights(room, actor, target) {
  const owner = room.owner === actor.id
  const other = actor.id !== target.id && target.id !== room.owner
  const moderate = other && (owner || (groupManager(room, actor) && !groupManager(room, target)))
  return {
    admin: other && owner && !isAdmin(target),
    silence: moderate,
    remove: moderate,
    card: actor.id === target.id || moderate,
  }
}
