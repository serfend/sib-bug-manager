import { apiFetch } from '../../core/api'

export type EvidenceFile = {
  id: string; step: number; name: string; user: number; type: 'image/png' | 'text/plain'
  size: number; created: number; canDelete: boolean
}
export type RunTarget = { planId: number; caseId: number; run: number }
export const evidencePath = (project: number, link: RunTarget) =>
  ['step-evidence', project, link.planId, link.caseId, link.run].join('/')
export const evidenceItem = (path: string, file: Pick<EvidenceFile, 'step' | 'id'>) =>
  [path, file.step, file.id].join('/')
export const evidenceError = (error: unknown) =>
  error instanceof Error && !(error instanceof TypeError) ? error.message : '连接失败，请重试'

export async function evidenceRequest(path: string, actor: number, options: RequestInit = {}) {
  const res = await apiFetch(path, { ...options, cache: 'no-store', headers: {
    'X-Sib-Actor': String(actor), ...options.headers,
  } })
  if (!res.ok) {
    const error = await res.json().catch(() => null)
    throw Error(error?.message || '执行附件操作失败，请重试')
  }
  return res
}

export async function evidenceCopy(path: string, actor: number, file: EvidenceFile) {
  const res = await evidenceRequest(evidenceItem(path, file), actor)
  const blob = await res.blob()
  if (blob.size !== file.size || blob.type.split(';')[0] !== file.type) throw Error('附件内容不完整，请重试')
  return new File([blob], file.name, { type: file.type })
}
