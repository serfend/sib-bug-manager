import { randomUUID } from 'node:crypto'
import { isAdmin } from '../../shared/permissions.mjs'
import { toolLimits, toolFileError } from '../../shared/team-tools.mjs'
import { check } from './workspace-rules.mjs'

export const toolsTable = `
  CREATE TABLE IF NOT EXISTS team_tools (
    id text PRIMARY KEY, rev integer NOT NULL, title text NOT NULL,
    version text NOT NULL, description text NOT NULL, filename text NOT NULL,
    size integer NOT NULL, publisher text NOT NULL, updated bigint NOT NULL,
    data bytea NOT NULL, CHECK (size > 0 AND length(data) = size)
  )`
export const toolList = 'SELECT id,rev,title,version,description,filename,size,publisher,updated FROM team_tools ORDER BY updated DESC,id'
export const toolInsert = 'INSERT INTO team_tools(title,version,description,filename,size,publisher,updated,data,rev,id)'

const signatures = {
  zip: '504b0304', xlsx: '504b0304', '7z': '377abcaf271c', rar: '526172211a07',
  exe: '4d5a', msi: 'd0cf11e0a1b11ae1', pdf: '25504446',
}

// Inspect only the envelope. Tool files are opaque downloads; never unpack or execute them.
export function checkToolFile(filename, data) {
  const error = toolFileError(filename, data.length)
  check(!error, error, data.length > toolLimits.file ? 413 : 400)
  const signature = signatures[filename.split('.').pop().toLowerCase()]
  if (signature) check(data.subarray(0, 8).toString('hex').startsWith(signature), '文件内容与扩展名不符')
  else check(!data.includes(0), '文本工具不能包含二进制数据')
}

export function checkToolAccess(actor, input) {
  check(actor && actor.id === input.actor, '登录已失效，请重新登录', 401)
  if (input.writing) check(isAdmin(actor), '仅管理员可管理团队工具', 403)
}

export function checkToolVersion(record, input) {
  check(record, '工具不存在或已删除', 404)
  check(record.rev === input.rev, '工具已更新，请刷新列表后重试', 409)
  return record
}

// Called inside a serialized write. Metadata-only edits leave the stored bytes in place.
export function toolChange(actor, input, rows) {
  const previous = input.id && checkToolVersion(rows.find((row) => row.id === input.id), input)
  if (input.remove) return
  const { title, version, description, data } = input
  const filename = input.filename ?? previous?.filename
  const size = data?.length ?? previous?.size
  check(size && filename, '请选择工具文件')
  const other = rows.filter((row) => row.id !== input.id)
  check(!other.some((row) => row.title.toLowerCase() === title.toLowerCase()), '同名工具已存在，请编辑已有工具', 409)
  check(other.length < toolLimits.count, '团队工具已达 100 个上限', 409)
  check(other.reduce((sum, row) => sum + row.size, size) <= toolLimits.total, '团队工具总容量不能超过 256 MB', 413)
  const tool = {
    id: previous?.id ?? randomUUID(), rev: (previous?.rev || 0) + 1,
    title, version, description, filename, size, publisher: actor.name, updated: Date.now(),
  }
  const values = [title, version, description, filename, size, tool.publisher, tool.updated, data ?? null, tool.rev, tool.id]
  return { tool, values }
}
