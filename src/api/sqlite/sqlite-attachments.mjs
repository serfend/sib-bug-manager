import { attachmentLabel } from '../../shared/attachments.mjs'
import { check, checkAttachmentWrite, checkIssueUpload } from '../workspace/workspace-rules.mjs'
import { canDeleteAttachment } from '../../shared/permissions.mjs'
import { openAttachmentStorage } from './attachment-storage.mjs'

export function sqliteAttachments({ db, getIssue, getMembers, saveIssue, transaction }) {
  transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, issue INTEGER NOT NULL, user INTEGER NOT NULL,
        name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER,
        created INTEGER NOT NULL, data BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS attachments_issue ON attachments(issue);
    `)
    if (!db.prepare("SELECT 1 FROM pragma_table_info('attachments') WHERE name='kind'").get()) {
      db.exec(`ALTER TABLE attachments ADD COLUMN kind TEXT NOT NULL DEFAULT 'general'
        CHECK (kind='general' OR (kind='current-output' AND type IN ('image/png','image/jpeg')))`)
    }
  })
  const storage = openAttachmentStorage(db)
  const columns = 'id, user, name, type, size, width, height, created, kind'
  const list = db.prepare(`SELECT ${columns} FROM attachments WHERE issue=? ORDER BY id`)
  const find = db.prepare(`SELECT ${columns} FROM attachments WHERE issue=? AND id=?`)
  const insert = db.prepare(`INSERT INTO attachments (issue,user,name,type,size,width,height,created,kind,data)
    VALUES (?,?,?,?,?,?,?,?,?,?)`)
  const remove = db.prepare('DELETE FROM attachments WHERE issue=? AND id=?')
  function issueFor(ctx) {
    const actor = ctx.recheck()
    const issue = getIssue(ctx.issue)
    check(issue, '缺陷不存在', 404)
    return { issue, actor }
  }
  function fileFor(ctx) {
    const file = find.get(ctx.issue, ctx.id)
    check(file, '附件不存在或已删除', 404)
    return file
  }
  function record(issue, actor, time, action) {
    saveIssue({ ...issue, updated: time, history: [...issue.history, { user: actor.id, time, action }] })
  }
  return {
    authorize(actor, ctx, method) {
      check(actor && getMembers().some((m) => m.id === actor.id), '请先登录', 401)
      if (method === 'POST') checkIssueUpload(actor, issueFor(ctx).issue)
    },
    list(ctx) {
      const { actor, issue } = issueFor(ctx)
      return { actor, project: issue.project, files: list.all(issue.id) }
    },
    upload(ctx, { name, type, width, height, kind, data }, checkQuota) {
      return storage.change(transaction, ({ attach }) => {
        const { actor, issue } = issueFor(ctx)
        checkIssueUpload(actor, issue)
        checkQuota(list.all(issue.id), data.length)
        const time = Date.now()
        const { lastInsertRowid } = insert.run(
          issue.id, actor.id, name, type, data.length, width, height, time, kind,
          storage.files ? Buffer.alloc(0) : data,
        )
        attach(lastInsertRowid, data)
        record(issue, actor, time, '上传了' + attachmentLabel(kind) + '「' + name + '」')
        const file = find.get(issue.id, lastInsertRowid)
        return { ...file, canDelete: canDeleteAttachment(actor, file, issue.project) }
      })
    },
    download(ctx) {
      issueFor(ctx)
      const file = fileFor(ctx)
      try {
        return { ...file, data: storage.read(file) }
      } catch (error) {
        console.error('附件读取失败', file.id, error.code || error.message)
        check(false, '附件暂时不可用，请联系管理员检查存储', 503)
      }
    },
    remove(ctx, checkDelete) {
      storage.change(transaction, ({ detach }) => {
        const { actor, issue } = issueFor(ctx)
        checkAttachmentWrite(actor, issue.project)
        const file = fileFor(ctx)
        checkDelete(actor, file, issue.project)
        detach(file.id)
        remove.run(issue.id, file.id)
        record(issue, actor, Date.now(), '删除了' + attachmentLabel(file.kind) + '「' + file.name + '」')
      })
    },
  }
}
