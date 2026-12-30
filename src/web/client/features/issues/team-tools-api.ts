import { apiFetch } from '../../core/api'

export type Tool = {
  id: string
  rev: number
  title: string
  version: string
  description: string
  filename: string
  size: number
  publisher: string
  updated: number
}
export type ToolDraft = Pick<Tool, 'title' | 'version' | 'description'> & { tool?: Tool; file?: File }

async function request(actor: number, path: string, options: RequestInit) {
  const response = await apiFetch('tools' + path, { ...options, headers: { 'X-Sib-Actor': String(actor) } })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw Error(error?.message || '团队工具暂不可用，请稍后重试')
  }
  return response
}

export async function listTools(actor: number, signal: AbortSignal): Promise<Tool[]> {
  return (await request(actor, '', { signal })).json()
}

export async function saveTool(actor: number, draft: ToolDraft): Promise<Tool> {
  const body = new FormData()
  for (const key of ['title', 'version', 'description'] as const) body.set(key, draft[key].trim())
  if (draft.file) body.set('file', draft.file)
  if (draft.tool) body.set('rev', String(draft.tool.rev))
  const path = draft.tool ? '/' + draft.tool.id : ''
  return (await request(actor, path, { method: 'POST', body })).json()
}

const item = ({ id, rev }: Tool) => '/' + id + '?rev=' + rev

export async function deleteTool(actor: number, tool: Tool) {
  await request(actor, item(tool), { method: 'DELETE' })
}

export async function downloadTool(actor: number, tool: Tool) {
  const blob = await (await request(actor, item(tool), {})).blob()
  if (blob.size !== tool.size) throw Error('下载文件不完整，请刷新后重试')
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = tool.filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}
