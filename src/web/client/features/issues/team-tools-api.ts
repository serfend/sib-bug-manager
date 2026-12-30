import { toolChunkSize, toolDirectLimit } from '../../../../shared/team-tools.mjs'
import { apiFetch, apiPath } from '../../core/api'

export type Tool = {
  id: string
  rev: number
  title: string
  version: string
  description: string
  url: string
  filename: string
  size: number
  publisher: string
  updated: number
}
export type ToolDraft = Pick<Tool, 'title' | 'version' | 'description' | 'url'> & {
  source: 'file' | 'link'; tool?: Tool; file?: File
}

function responseError(status: number, message?: string) {
  if (message) return Error(message)
  if (status === 413) return Error('上传请求超过网关限制（413），请检查代理是否允许 1 MiB 请求体')
  if (status === 401) return Error('登录已失效，请重新登录')
  if (status === 403) return Error('请求被拒绝，请检查账号权限或网关设置')
  if (status === 404) return Error('工具接口不可用，请检查服务端版本')
  return Error('团队工具请求失败（HTTP ' + status + '），请稍后重试')
}

async function request(actor: number, path: string, options: RequestInit) {
  const response = await apiFetch('tools' + path, { ...options, headers: { 'X-Sib-Actor': String(actor) } })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw responseError(response.status, error?.message)
  }
  return response
}

export async function listTools(actor: number, signal: AbortSignal): Promise<Tool[]> {
  return (await request(actor, '', { signal })).json()
}

// Fetch does not expose upload progress. Preserve the same cookie and actor checks.
function publish(actor: number, path: string, body: FormData, progress?: (n: number) => void) {
  return new Promise<Tool>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiPath('tools' + path))
    xhr.withCredentials = true
    xhr.timeout = 300000
    xhr.setRequestHeader('X-Sib-Actor', String(actor))
    xhr.responseType = 'json'
    if (progress) xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) progress(Math.floor(event.loaded * 100 / event.total))
    }
    xhr.onerror = () => reject(Error('上传连接中断，请刷新列表确认是否已发布'))
    xhr.ontimeout = () => reject(Error('上传超时，请刷新列表确认是否已发布'))
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) return reject(responseError(xhr.status, xhr.response?.message))
      if (!xhr.response?.id) return reject(Error('未收到发布结果，请刷新工具列表确认'))
      resolve(xhr.response)
    }
    xhr.send(body)
  })
}

export async function saveTool(actor: number, draft: ToolDraft, progress: (n: number) => void): Promise<Tool> {
  const body = new FormData()
  for (const key of ['title', 'version', 'description'] as const) body.set(key, draft[key].trim())
  const file = draft.source === 'file' ? draft.file : undefined
  if (draft.source === 'link') body.set('url', draft.url.trim())
  if (draft.tool) body.set('rev', String(draft.tool.rev))
  const path = draft.tool ? '/' + draft.tool.id : ''
  if (!file || file.size <= toolDirectLimit) {
    if (file) body.set('file', file)
    return publish(actor, path, body, progress)
  }
  let upload = ''
  for (let offset = 0; offset < file.size; offset += toolChunkSize) {
    const chunk = file.slice(offset, offset + toolChunkSize, 'application/octet-stream')
    const query = new URLSearchParams({ size: String(file.size), upload })
    const response = await request(actor, '/uploads/' + offset + '?' + query, {
      method: 'POST', body: chunk, signal: AbortSignal.timeout(90000),
    })
    upload = (await response.json()).upload
    if (!upload) throw Error('未收到分片上传凭证，请重新上传')
    progress(Math.floor((offset + chunk.size) * 100 / file.size))
  }
  body.set('upload', upload)
  body.set('filename', file.name)
  return publish(actor, path, body)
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
