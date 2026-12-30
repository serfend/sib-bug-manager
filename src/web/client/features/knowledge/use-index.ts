import { useEffect, useState } from 'react'
import { useApp } from '../../core/workspace'
import { request } from '../accounts/session'

export const sectionLabels = { summary: '问题概述', cause: '原因分析', solution: '处理经过', verification: '验证结果' }
export type Section = keyof typeof sectionLabels
export type Article = {
  sections: Partial<Record<Section, { text: string; refs: string[] }>>
  keywords: string[]
  evidence: { code: string; type: string; time: number; id: string; text: string; truncated?: boolean }[]
  partial: boolean
  updated: number
  stale: boolean
}
type Index<T> = {
  enabled: boolean; total: number; ready: number; failed: number; last: number
  items: Record<string, T>
}

export function useKnowledgeIndex<T extends boolean>(compact: T) {
  const { user, project, issues } = useApp()
  type Data = Index<T extends true ? Pick<Article, 'keywords'> : Article>
  const [current, set] = useState<{ path: string; data: Data }>()
  const [error, fail] = useState(false)
  const [refresh, tick] = useState(0)
  const path = 'knowledge?project=' + project.id + '&actor=' + user.id + (compact ? '&compact=1' : '')
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      let delay = 30000
      try {
        const data: Data = await request(path, undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
        if (controller.signal.aborted) return
        set({ path, data })
        fail(false)
        if (data.enabled && data.ready + data.failed < data.total) delay = 2500
      } catch {
        if (!controller.signal.aborted) fail(true)
      }
      if (!compact && !controller.signal.aborted) timer = setTimeout(read, delay)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, refresh, compact, issues, project.defectSources])
  return { index: current?.path === path ? current.data : undefined, error, reload: () => tick(n => n + 1) }
}
