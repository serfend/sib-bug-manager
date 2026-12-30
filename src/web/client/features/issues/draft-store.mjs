// @ts-check
/** @import { Draft, Project, TestLink } from '../../../../shared/workspace-types.js' */
/** @import { AttachmentKind } from './attachment-inputs.js' */
/** @import { EvidenceFile } from './step-evidence-api.js' */
import { currentOutput, generalAttachment } from '../../../../shared/attachments.mjs'
import { defectKeys, sameTestLink } from '../../../../shared/defect-fields.mjs'
import { validOwnerIds } from '../../../../shared/issue-owners.mjs'
import { productionError, traceKeys } from '../../../../shared/product-trace.mjs'
import { runEvidence } from './run-evidence.mjs'

/**
 * @typedef {{file: File, kind: AttachmentKind}} Pending
 * @typedef {{draft: Draft, pending: Pending[], selected: EvidenceFile[],
 *   link?: TestLink, evidence?: ReturnType<typeof runEvidence>}} DraftContent
 * @typedef {Pick<NonNullable<DraftContent['evidence']>, 'link'|'executor'|'executed'|'version'|'result'|'legacy'>} Source
 * @typedef {Omit<DraftContent, 'evidence'> & {evidence?: Source}} Snapshot
 * @typedef {Snapshot & {scope: string, id: number, updated: number}} SavedDraft
 */

/** @param {number} actor @param {number} project */
export const draftScope = (actor, project) => 'sib.issue-drafts.' + actor + '.' + project

/** @param {DraftContent} current @param {Snapshot} [saved] */
export function attachmentsChanged({ pending, selected }, saved) {
  return pending.length !== (saved?.pending.length ?? 0) || selected.length !== (saved?.selected.length ?? 0) ||
    pending.some(({ file, kind }, i) => file !== saved?.pending[i].file || kind !== saved.pending[i].kind) ||
    selected.some(({ id, step }, i) => id !== saved?.selected[i].id || step !== saved.selected[i].step)
}

/** @param {TestLink} link */
const validLink = (link) => Number.isSafeInteger(link?.planId) &&
  (link.caseId === undefined || Number.isSafeInteger(link.caseId)) &&
  (link.run === undefined || Number.isSafeInteger(link.run))

// Incomplete form values are allowed, but never hydrate a broken file or an arbitrary evidence path.
/** @param {Snapshot} content */
export function readableDraft({ draft, pending, selected, link, evidence }) {
  return typeof draft?.title === 'string' && typeof draft.description === 'string' &&
    [draft.owner, draft.priority, draft.module, draft.version, draft.environment].every(Number.isSafeInteger) &&
    (draft.owners === undefined || (validOwnerIds(draft.owners) && draft.owners[0] === draft.owner)) &&
    [draft.productModel, draft.department, draft.transferDepartment, draft.affiliation,
      ...[...defectKeys, ...traceKeys].map((key) => draft[key])]
      .every((value) => value === undefined || typeof value === 'string') &&
    (!draft.production || !productionError(draft.production)) &&
    Array.isArray(draft.tags) && draft.tags.every(Number.isSafeInteger) &&
    (!draft.sampleChange?.changed || typeof draft.sampleChange.content === 'string') &&
    (!draft.testLink || validLink(draft.testLink)) &&
    (!draft.testLinks || (Array.isArray(draft.testLinks) && draft.testLinks.every(validLink))) &&
    (!link || validLink(link)) && (!evidence || (link?.run && sameTestLink(link, evidence.link))) &&
    Array.isArray(pending) && pending.every((item) => item?.file instanceof File && item.file.size > 0 &&
      (item.kind === generalAttachment || item.kind === currentOutput)) &&
    Array.isArray(selected) && selected.every((file) => evidence && !evidence.legacy &&
      Number.isSafeInteger(file?.step) && typeof file.id === 'string' && /^[0-9a-f]{32}$/.test(file.id) &&
      typeof file.name === 'string' && Number.isSafeInteger(file.size))
}

// A link can point at a different attempt after the project was restored from a backup.
/** @param {Project} project @param {Snapshot} content */
export function restoreSource(project, { link, evidence }) {
  if (!evidence) return { link }
  const run = runEvidence(project, link)
  if (!run || run.executed !== evidence.executed || run.executor !== evidence.executor ||
    run.version !== evidence.version || run.result !== evidence.result || !!run.legacy !== !!evidence.legacy)
    return
  return { link, evidence: run }
}

export class DraftConflict extends Error {}

/** @returns {Promise<IDBDatabase>} */
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('sib.issue-drafts', 1)
    let blocked = false
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('drafts', { keyPath: 'id', autoIncrement: true })
      store.createIndex('scope', 'scope')
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(Error('blocked'))
    }
    request.onsuccess = () => blocked ? request.result.close() : resolve(request.result)
  })
}

/** @template T @param {IDBRequest<T>} request @returns {Promise<T>} */
function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** @template T @param {IDBTransactionMode} mode @param {(store: IDBObjectStore) => Promise<T>} action */
async function transaction(mode, action) {
  const db = await openDatabase()
  try {
    const tx = db.transaction('drafts', mode)
    // A put request can succeed before a quota failure aborts the transaction.
    const commit = new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    const [result] = await Promise.all([action(tx.objectStore('drafts')), commit])
    return result
  } finally {
    db.close()
  }
}

/** @param {string} scope @returns {Promise<SavedDraft[]>} */
export async function listDrafts(scope) {
  const rows = await transaction('readonly', (store) => read(store.index('scope').getAll(scope)))
  return rows.sort((a, b) => b.updated - a.updated || b.id - a.id)
}

/** @param {IDBObjectStore} store @param {string} scope @param {SavedDraft} saved */
async function checkRevision(store, scope, saved) {
  const row = await read(store.get(saved.id))
  if (row?.scope !== scope || row.updated !== saved.updated) throw new DraftConflict()
}

/** @param {string} scope @param {DraftContent} content @param {SavedDraft} [saved] @returns {Promise<SavedDraft>} */
export async function saveDraft(scope, content, saved) {
  if (!readableDraft(content)) throw Error('invalid draft')
  // Keep the source identity, not a second copy of prefilled text the author may have cleared.
  const { draft, selected, link, evidence } = content
  const source = evidence && {
    link: evidence.link, executor: evidence.executor, executed: evidence.executed,
    version: evidence.version, result: evidence.result, legacy: evidence.legacy,
  }
  // Detach from files on disk, which can change or disappear before the next session.
  const pending = await Promise.all(content.pending.map(async ({ file, kind }) => ({
    file: new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified }),
    kind,
  })))
  const updated = Math.max(Date.now(), (saved?.updated ?? 0) + 1)
  return transaction('readwrite', async (store) => {
    if (saved) await checkRevision(store, scope, saved)
    const row = { draft, pending, selected, link, evidence: source, scope, updated, ...(saved && { id: saved.id }) }
    const id = Number(await read(store.put(row)))
    return { ...row, id }
  })
}

/** @param {string} scope @param {SavedDraft} saved */
export function deleteDraft(scope, saved) {
  return transaction('readwrite', async (store) => {
    await checkRevision(store, scope, saved)
    await read(store.delete(saved.id))
  })
}
