// @ts-check
/** @import { ContactProfile, ContactProfiles } from '../../shared/chat-types.js' */
import { check } from './workspace-rules.mjs'

// Like friendships, these preferences follow the account across projects. They
// are directional and never form part of the shared member or room records.
export const contactProfileTable = `
  CREATE TABLE IF NOT EXISTS chat_contact_profiles (
    owner integer NOT NULL, member integer NOT NULL, rev integer NOT NULL,
    remark text NOT NULL, phone text NOT NULL, muted integer NOT NULL, blocked integer NOT NULL,
    hide_theirs integer NOT NULL, hide_mine integer NOT NULL, chat_only integer NOT NULL,
    PRIMARY KEY(owner,member), CHECK(owner <> member)
  );
  CREATE INDEX IF NOT EXISTS contact_profile_member ON chat_contact_profiles(member);`

/** @template T @typedef {Generator<{sql:string,params:(string|number)[]},T,unknown[]>} Operation */
/** @param {number} actor @param {Set<number>} active @returns {Operation<ContactProfiles>} */
export function* contactProfiles(actor, active) {
  const rows = /** @type {{member:number,rev:number,remark:string,phone:string,muted:number,blocked:number,
    hide_theirs:number,hide_mine:number,chat_only:number}[]} */ (yield {
    sql: 'SELECT * FROM chat_contact_profiles WHERE owner=$1', params: [actor],
  })
  /** @type {ContactProfiles} */
  const profiles = {}
  for (const row of rows) {
    if (!active.has(row.member)) continue
    profiles[row.member] = {
      rev: row.rev, remark: row.remark, phone: row.phone, muted: !!row.muted, blocked: !!row.blocked,
      hideTheirs: !!row.hide_theirs, hideMine: !!row.hide_mine, chatOnly: !!row.chat_only,
    }
  }
  return profiles
}

/** @param {{actor:number,member:number,profile:ContactProfile}} input @param {Set<number>} active
 * @returns {Operation<{value:ContactProfile,notify:number[],moments?:number[]}>} */
export function* saveContactProfile({ actor, member, profile }, active) {
  check(member !== actor && active.has(member), '请选择其他有效的项目成员')
  const { rev, remark, phone, muted, blocked, hideTheirs, hideMine, chatOnly } = profile
  check(Number.isSafeInteger(rev) && rev >= 0 && rev < 2147483647, '联系人版本无效')
  check(typeof remark === 'string' && remark.isWellFormed() && remark.trim().length <= 40 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(remark), '备注最多 40 个字符，不能包含控制字符')
  check(typeof phone === 'string' && phone.trim().length <= 32 &&
    (!phone.trim() || (/^\+?[0-9 ()#-]+$/.test(phone.trim()) && phone.replace(/\D/g, '').length >= 3)),
  '请填写有效的电话号码，最多 32 个字符')
  check([muted, blocked, hideTheirs, hideMine, chatOnly].every(flag => typeof flag === 'boolean'), '联系人设置无效')
  const [previous] = /** @type {{rev:number,hide_theirs:number,hide_mine:number,chat_only:number}[]} */ (yield {
    sql: 'SELECT rev,hide_theirs,hide_mine,chat_only FROM chat_contact_profiles WHERE owner=$1 AND member=$2',
    params: [actor, member],
  })
  const conflict = '联系人设置已变更，请重新打开主页后再试'
  check((previous?.rev ?? 0) === rev, conflict, 409)
  const value = { rev: rev + 1, remark: remark.trim(), phone: phone.trim(), muted, blocked, hideTheirs, hideMine, chatOnly }
  const saved = yield {
    sql: `INSERT INTO chat_contact_profiles(owner,member,rev,remark,phone,muted,blocked,hide_theirs,hide_mine,chat_only)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(owner,member) DO UPDATE SET
      rev=excluded.rev,remark=excluded.remark,phone=excluded.phone,muted=excluded.muted,blocked=excluded.blocked,
      hide_theirs=excluded.hide_theirs,hide_mine=excluded.hide_mine,chat_only=excluded.chat_only
      WHERE chat_contact_profiles.rev=$11 RETURNING rev`,
    params: [actor, member, value.rev, value.remark, value.phone, +muted, +blocked, +hideTheirs, +hideMine, +chatOnly, rev],
  }
  check(saved.length, conflict, 409)
  const changed = !!previous?.hide_theirs !== hideTheirs || !!previous?.hide_mine !== hideMine || !!previous?.chat_only !== chatOnly
  return { value, notify: [actor], ...(changed && { moments: [actor, member] }) }
}

/** @param {number} actor @returns {Operation<{hidden:Set<number>,excluded:Set<number>}>} */
export function* momentRestrictions(actor) {
  const rows = /** @type {{owner:number,member:number,hide_theirs:number,hide_mine:number,chat_only:number}[]} */ (yield {
    sql: `SELECT owner,member,hide_theirs,hide_mine,chat_only FROM chat_contact_profiles
      WHERE (owner=$1 OR member=$1) AND (hide_theirs=1 OR hide_mine=1 OR chat_only=1)`, params: [actor],
  })
  const hidden = new Set(), excluded = new Set()
  for (const row of rows) {
    const mine = row.owner === actor
    const peer = mine ? row.member : row.owner
    if (row.chat_only || (mine ? row.hide_theirs : row.hide_mine)) hidden.add(peer)
    if (row.chat_only || (mine ? row.hide_mine : row.hide_theirs)) excluded.add(peer)
  }
  return { hidden, excluded }
}
