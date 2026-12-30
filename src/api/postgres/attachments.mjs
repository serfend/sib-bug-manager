import { attachmentLabel } from '../../shared/attachments.mjs'
import { check, checkAttachmentWrite, checkIssueUpload, hasAccess } from '../workspace/workspace-rules.mjs'
import { canDeleteAttachment } from '../../shared/permissions.mjs'
import { verifyBytes } from '../attachments/attachment-files.mjs'
import { checksum, postgresFiles } from './files.mjs'
import { requireSession, teamWriter } from './team.mjs'
import { appendHistory } from './issues.mjs'

const columns = 'id, "user", name, type, size, width, height, created, kind'
const metadata = (tx, issue) =>
  tx.all(`SELECT ${columns} FROM attachments WHERE issue=$1 ORDER BY id`, [issue])

async function authorize(tx, ctx, operation = 'read', lock = operation !== 'read') {
  const actor = await requireSession(tx, ctx.session)
  const fields = operation === 'upload' ? "project, reporter, owner, extra::json->'owners' AS owners" : 'project'
  const issue = await tx.one('SELECT ' + fields + ' FROM issues WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [ctx.issue])
  check(issue && hasAccess(actor, issue.project), '缺陷不存在或无权访问', 404)
  if (operation === 'upload') checkIssueUpload(actor, issue)
  if (operation === 'delete') checkAttachmentWrite(actor, issue.project)
  return { actor, project: issue.project }
}

async function record(tx, issue, actor, time, action) {
  await tx.query('UPDATE issues SET updated=$2 WHERE id=$1', [issue, time])
  await appendHistory(tx, issue, [{ user: actor.id, time, action }])
}

async function find(tx, { issue, id }, bytes) {
  const file = await tx.one(`SELECT ${columns}, key, sha256${bytes ? ',data' : ''}
    FROM attachments WHERE issue=$1 AND id=$2`, [issue, id])
  check(file, '附件不存在或已删除', 404)
  return file
}

export async function postgresAttachments(db) {
  const write = teamWriter(db)
  const root = process.env.SIB_ATTACHMENT_ROOT
  const { namespace, linked } = await db.read((tx) => tx.one(`SELECT namespace,
    EXISTS(SELECT 1 FROM attachments WHERE key IS NOT NULL) AS linked FROM settings`))
  if (linked && !root) throw Error('PostgreSQL: 缺少 SIB_ATTACHMENT_ROOT，无法访问已有文件附件')
  const files = root ? postgresFiles(root, namespace, !linked) : null

  return {
    authorize(_actor, ctx, method) {
      if (method === 'POST') return db.read((tx) => authorize(tx, ctx, 'upload', false))
    },
    list(ctx) {
      return db.read(async (tx) => ({
        ...await authorize(tx, ctx),
        files: await metadata(tx, ctx.issue),
      }))
    },
    upload(ctx, { name, type, data, width, height, kind }, checkQuota) {
      return write(async (tx) => {
        const { actor, project } = await authorize(tx, ctx, 'upload')
        checkQuota(await metadata(tx, ctx.issue), data.length)
        const time = Date.now()
        const sha256 = checksum(data)
        const key = files ? await files.write(tx, data, sha256) : null
        const file = await tx.one(`INSERT INTO attachments
          (issue,"user",name,type,size,width,height,created,kind,data,key,sha256)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${columns}`,
          [ctx.issue, actor.id, name, type, data.length, width, height, time, kind, key ? null : data, key, sha256])
        await record(tx, ctx.issue, actor, time, '上传了' + attachmentLabel(kind) + '「' + name + '」')
        return { ...file, canDelete: canDeleteAttachment(actor, file, project) }
      }, { change: () => ({ issues: [ctx.issue] }) })
    },
    download(ctx) {
      return db.read(async (tx) => {
        await authorize(tx, ctx)
        const file = await find(tx, ctx, true)
        try {
          const data = file.key ? await files.read(file) : verifyBytes(file.data, file.size, file.sha256)
          return { name: file.name, type: file.type, data }
        } catch {
          check(false, '附件暂时不可用，请联系管理员检查存储', 503)
        }
      })
    },
    remove(ctx, checkDelete) {
      return write(async (tx) => {
        const { actor, project } = await authorize(tx, ctx, 'delete')
        const file = await find(tx, ctx, false)
        checkDelete(actor, file, project)
        if (file.key) {
          check(files, '请先恢复附件存储配置', 503)
          tx.afterCommit(() => files.discard(file.key))
        }
        await tx.query('DELETE FROM attachments WHERE id=$1', [file.id])
        await record(tx, ctx.issue, actor, Date.now(), '删除了' + attachmentLabel(file.kind) + '「' + file.name + '」')
      }, { change: () => ({ issues: [ctx.issue] }) })
    },
  }
}
