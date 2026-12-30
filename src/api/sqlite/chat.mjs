// @ts-check
/** @import { ChatInput } from '../workspace/chat.mjs' */
import {
  chatAnnouncementTable, chatAttachmentTable, chatCardColumns, chatInboxTable, chatMemberSettings, chatMessageState,
  chatNotificationColumns, chatTables, chatTodoColumns, chatTransaction, checkChatAccess,
} from '../workspace/chat.mjs'
import { hasAccess } from '../workspace/workspace-rules.mjs'
import { chatContactsTable } from '../workspace/chat-contacts.mjs'
import { friendshipTable } from '../workspace/chat-friends.mjs'
import { assistanceTable } from '../workspace/chat-assist.mjs'
import { forwardTable } from '../workspace/chat-forward.mjs'
import { contactProfileTable } from '../workspace/contact-profiles.mjs'
import { presenceTables } from '../workspace/chat-presence.mjs'

/** @param {ReturnType<typeof import('../store.mjs').openStore>} store
 * @param {{current: (req: unknown) => import('../../shared/workspace-types.js').Member|undefined}} accounts */
export function sqliteChat(store, accounts) {
  const { db } = store
  store.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='chat_images'").get())
      db.exec('ALTER TABLE chat_images RENAME TO chat_attachments')
    db.exec(chatTables('sqlite') + chatAttachmentTable + chatMemberSettings + chatInboxTable)
    db.exec(presenceTables)
    db.exec(assistanceTable + forwardTable)
    db.exec(chatContactsTable + friendshipTable + chatMessageState + chatAnnouncementTable + contactProfileTable)
    const messageColumns = new Set(db.prepare('PRAGMA table_info(chat_messages)').all().map(c => c.name))
    if (!messageColumns.has('card_kind')) db.exec(chatCardColumns)
    if (!messageColumns.has('page_key')) {
      db.exec('ALTER TABLE chat_messages ADD COLUMN page_key text; ALTER TABLE chat_messages ADD COLUMN markdown integer NOT NULL DEFAULT 0;')
    }
    if (!db.prepare('PRAGMA table_info(chat_rooms)').all().some((c) => c.name === 'owner')) {
      db.exec('ALTER TABLE chat_rooms ADD COLUMN owner integer')
    }
    const memberColumns = new Set(db.prepare('PRAGMA table_info(chat_members)').all().map(c => c.name))
    if (!memberColumns.has('delivery')) db.exec(chatNotificationColumns)
    if (!db.prepare('PRAGMA table_info(chat_message_state)').all().some(c => c.name === 'todo_version')) {
      db.exec(chatTodoColumns)
    }
    if (!memberColumns.has('remark')) {
      db.exec("ALTER TABLE chat_members ADD COLUMN remark text NOT NULL DEFAULT ''")
    }
    if (!memberColumns.has('confirmed_announcement')) {
      db.exec('ALTER TABLE chat_members ADD COLUMN confirmed_announcement text')
    }
  })
  const enabled = db.prepare('SELECT member FROM accounts WHERE disabled=0')
  /** @param {ChatInput} input @param {unknown} req */
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    checkChatAccess(actor, input, store.getProjects().some((p) => p.id === input.project))
    const ids = input.action === 'presence' ? null : new Set(enabled.all().map((r) => r.member))
    const active = ids ? store.getMembers().filter((m) => ids.has(m.id) && hasAccess(m, input.project)) : []
    const projectOwner = ['list', 'manage', 'members', 'profile', 'inbox', 'announcement', 'groupPolicies'].includes(input.action)
      ? store.getFounder() : undefined
    const operation = chatTransaction(input, active.map((m) => m.id), projectOwner, active, 'sqlite')
    let step = operation.next()
    while (!step.done) {
      const { sql, params } = step.value
      const named = Object.fromEntries(params.map((value, i) => ['$' + (i + 1), value]))
      step = operation.next(db.prepare(sql).all(named))
    }
    return step.value
  })
}
