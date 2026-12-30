import { apiFetch, apiPath } from '../../core/api'
import type { ContactDirectory, ContactGroup } from '../../../../shared/chat-types'

export type MomentVisibility = 'default' | 'custom' | 'team' | 'private'
export type MomentScope = { visibility: MomentVisibility; friends?: number[]; departments?: number[]; groups?: string[]; root?: number }
export type AudienceDirectory = Pick<ContactDirectory, 'assignments' | 'departments'> & {
  friends: number[]
  root: number
  groups: (ContactGroup & { project: number })[]
  last?: MomentScope
}
export type MomentDraft = MomentScope & { text: string; images: string[] }
export type MomentComment = { id: number; author: number; created: number; text: string; replyTo?: number }
export type Moment = MomentScope & {
  id: number
  author: number
  created: number
  text: string
  images: number
  likes: number[]
  comments: MomentComment[]
}
export type MomentNotice = {
  id: number
  actor: number
  created: number
  post: number
  seen: boolean
  kind: 'like' | 'comment' | 'reply'
  text: string
  excerpt: string
}
export type MomentPage<T> = { items: T[]; more: boolean; unread: number }
export type MomentHistoryLimit = { visibleDays: 3 | 30 | 180 | 0 }
export type MomentQuery = { author?: number; interacted?: boolean; q?: string; before?: number; limit?: number }

function query(options: MomentQuery) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(options)) {
    if (value) params.set(key, value === true ? '1' : String(value))
  }
  return params.size ? '?' + params : ''
}

export function momentApi(actor: number) {
  async function request<T>(path: string, method = 'GET', data?: object, signal?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(method === 'POST' && !path ? 90000 : 20000)
    const response = await apiFetch('moments' + path, {
      method,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { 'X-Sib-Actor': String(actor), ...(data && { 'Content-Type': 'application/json' }) },
      body: data && JSON.stringify(data),
    }).catch(() => {
      throw new Error(timeout.aborted ? '请求超时，请刷新后重试' : '暂时无法连接服务器，请稍后重试')
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) {
      throw Object.assign(new Error(result?.message || '暂时无法加载朋友圈，请稍后重试'), { status: response.status })
    }
    return result
  }
  return {
    historyLimit: (signal?: AbortSignal) => request<MomentHistoryLimit>('/history-limit', 'GET', undefined, signal),
    saveHistoryLimit: (visibleDays: MomentHistoryLimit['visibleDays']) =>
      request<MomentHistoryLimit>('/history-limit', 'POST', { visibleDays }),
    list: (options: MomentQuery, signal?: AbortSignal) =>
      request<MomentPage<Moment>>(query(options), 'GET', undefined, signal),
    photos: (author: number, signal: AbortSignal) =>
      request<{ id: number; position: number }[]>('/photos' + query({ author }), 'GET', undefined, signal),
    get: (id: number, signal?: AbortSignal) => request<Moment>('/' + id, 'GET', undefined, signal),
    image: (id: number, index: number) => apiPath('moments/' + id + '/images/' + index),
    publish: (draft: MomentDraft) => request<Moment>('', 'POST', draft),
    audience: (signal: AbortSignal) => request<AudienceDirectory>('/audience', 'GET', undefined, signal),
    like: (id: number, liked: boolean) => request<Moment>('/' + id + '/like', 'POST', { liked }),
    comment: (id: number, text: string, replyTo?: number) =>
      request<Moment>('/' + id + '/comments', 'POST', { text, replyTo }),
    removeComment: (id: number, comment: number) =>
      request<Moment>('/' + id + '/comments/' + comment, 'DELETE'),
    visibility: (id: number, scope: MomentScope) =>
      request<Moment>('/' + id + '/visibility', 'POST', scope),
    remove: (id: number) => request<void>('/' + id, 'DELETE'),
    notices: (limit: number, before?: number, signal?: AbortSignal) =>
      request<MomentPage<MomentNotice>>('/notifications' + query({ limit, before }), 'GET', undefined, signal),
    read: (target: { id: number } | { through: number }) =>
      request<void>('/notifications/read', 'POST', target),
  }
}
