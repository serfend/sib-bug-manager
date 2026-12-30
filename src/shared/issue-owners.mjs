// @ts-check
/** @import { Activity, Issue } from './workspace-types.js' */
/** @typedef {Pick<Issue, 'owner' | 'owners'>} Assignment */

/** @param {Assignment} issue */
export const ownerIds = ({ owner, owners }) => owners ?? (owner ? [owner] : [])

/** @param {number[]} ids @returns {Assignment} */
export const ownerFields = (ids) => ({ owner: ids[0] ?? 0, owners: ids.length > 1 ? ids : undefined })

/** @param {number[]} a @param {number[]} b */
export const sameOwners = (a, b) => a.length === b.length && a.every((id, index) => id === b[index])

/** @param {unknown} ids @returns {ids is number[]} */
export const validOwnerIds = (ids) => Array.isArray(ids) &&
  ids.every((id) => Number.isSafeInteger(id) && id > 0) && new Set(ids).size === ids.length

/** @param {Pick<Activity, 'assignedTo' | 'assignedIds'>} event */
export const assignedIds = ({ assignedTo, assignedIds }) => assignedIds ?? (assignedTo ? [assignedTo] : [])
