import { useEffect, useState } from 'react'
import {
  BookOpenText, Bot, Check, CircleAlert, CircleCheck, Eye, EyeOff, KeyRound, PlugZap, RotateCcw, ShieldCheck, SlidersHorizontal, Trash2,
} from 'lucide-react'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { effortError, effortLimit, effortPresets } from '../../../../shared/reasoning-effort.mjs'
import { IconButton } from '../../ui/controls'
import { request } from '../accounts/session'
import './model-settings.css'

type Config = {
  enabled: boolean; endpoint: string; model: string; revision: number; threshold: number; limit: number
  hasKey: boolean; keyReady: boolean
  reasoningEffort: string; customEffort: boolean; autoKnowledge: boolean
}
type Notice = { error?: boolean; text: string }

export default function ModelSettings({ actor, embedded }: { actor: number; embedded?: boolean }) {
  const [saved, store] = useState<Config>()
  const [draft, set] = useState<Config>()
  const [apiKey, token] = useState('')
  const [customText, remember] = useState('')
  const [clearKey, clear] = useState(false)
  const [visible, reveal] = useState(false)
  const [notice, report] = useState<Notice>()
  const [reload, load] = useState(0)
  const [testing, test] = useState(false)
  const [busy, run] = useSubmission()
  const modified = !!apiKey || clearKey || JSON.stringify(saved) !== JSON.stringify(draft)
  usePageGuard({ modified, busy })
  function reset(data: Config) {
    store(data)
    set(data)
    remember(data.customEffort ? data.reasoningEffort : '')
    token('')
    clear(false)
    reveal(false)
    report(undefined)
  }
  useEffect(() => {
    const controller = new AbortController()
    report(undefined)
    request('admin/model', undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
      .then(data => { if (!controller.signal.aborted) reset(data) })
      .catch(error => {
        if (!controller.signal.aborted) report({ error: true, text: error.name === 'Error' ? error.message : '模型设置加载失败' })
      })
    return () => controller.abort()
  }, [actor, reload])
  function patch(value: Partial<Config>) {
    set({ ...draft!, ...value })
    report(undefined)
  }
  function submit(testing: boolean) {
    test(testing)
    report(undefined)
    void run(async () => {
      try {
        const result = await request('admin/model' + (testing ? '/test' : ''),
          { ...draft, actor, apiKey: apiKey.trim(), clearKey }, AbortSignal.timeout(testing ? 65000 : 16000))
        if (!testing) reset(result)
        report({ text: testing ? '连接成功，已验证相似项返回格式' : '模型设置已保存' })
      } catch (error) {
        report({ error: true, text: error instanceof Error && error.name === 'Error' ? error.message : '暂时无法连接服务，请稍后重试' })
      }
    })
  }
  if (!draft || !saved) return <div className="empty">{notice?.text ?? '正在读取模型设置…'}
    {notice && <button className="link" onClick={() => load(reload + 1)}>重新载入</button>}
  </div>
  const incomplete = !draft.model.trim() || !draft.endpoint.trim()
  const effortProblem = effortError(draft.reasoningEffort)
  const retained = draft.hasKey && !clearKey && !apiKey
  return <section className="model-page">
    {!embedded && <div className="heading"><h1>模型设置</h1></div>}
    <fieldset disabled={busy}>
      <div className="model-intro">
        <span className="model-symbol"><Bot size={23} /></span>
        <div><h3>历史相似项检查</h3>
          <small>缺陷、设计变更、客诉 · {draft.enabled ? '模型分析' : '本地匹配'}</small>
        </div>
        <button type="button" role="switch" aria-label="启用模型分析" aria-checked={draft.enabled}
          onClick={() => patch({ enabled: !draft.enabled, autoKnowledge: false })}><span /></button>
      </div>
      <div className="model-line">
        <h3><PlugZap size={17} />模型连接</h3>
        <div>
          <label className="field">接口地址 <small>OpenAI 兼容</small>
            <input type="url" value={draft.endpoint} autoComplete="off" maxLength={512}
              placeholder="https://api.example.com/v1" onChange={e => patch({ endpoint: e.target.value.trim() })} />
          </label>
          <div className="model-choice"><label className="field">模型名称
            <input maxLength={128} value={draft.model} autoComplete="off" placeholder="服务提供的模型 ID"
              onChange={e => patch({ model: e.target.value })} />
          </label>
          <div className="model-effort">思考强度
            <div role="group" aria-label="思考强度">
              {Object.entries(effortPresets).map(([reasoningEffort, label]) =>
                <button type="button" key={reasoningEffort} aria-pressed={!draft.customEffort && draft.reasoningEffort === reasoningEffort}
                  onClick={() => patch({ reasoningEffort, customEffort: false })}>{label}</button>)}
              <button type="button" aria-pressed={draft.customEffort}
                onClick={() => patch({ reasoningEffort: customText, customEffort: true })}>自定义</button>
            </div>
          </div></div>
          {draft.customEffort && <label className="field model-custom-effort">自定义思考强度 <small>reasoning_effort</small>
            <input aria-label="自定义思考强度" value={draft.reasoningEffort} maxLength={effortLimit}
              placeholder="例如 xhigh 或 minimal" autoComplete="off" autoCapitalize="none" spellCheck={false}
              onChange={e => { remember(e.target.value); patch({ reasoningEffort: e.target.value }) }} />
            {draft.reasoningEffort && effortProblem && <span role="alert">{effortProblem}</span>}
          </label>}
          <div className="model-key">
            <label className="field">API 密钥
              <input type={visible ? 'text' : 'password'} autoComplete="new-password" maxLength={2048}
                value={apiKey} disabled={!draft.keyReady} placeholder={retained ? '已加密保存，留空保留原密钥' :
                  clearKey ? '保存后清除原密钥' : '无需鉴权时可留空'}
                onChange={e => { token(e.target.value); clear(false); report(undefined) }} />
            </label>
            <IconButton icon={visible ? EyeOff : Eye} name={visible ? '隐藏密钥' : '显示密钥'} disabled={!apiKey}
              onClick={() => reveal(!visible)} />
            {draft.hasKey && !apiKey && <IconButton icon={clearKey ? RotateCcw : Trash2} name={clearKey ? '撤销清除' : '清除密钥'}
              onClick={() => { clear(!clearKey); report(undefined) }} />}
          </div>
          {!draft.keyReady && <small>服务器未配置 SIB_MAIL_KEY，暂不能保存密钥。</small>}
          {retained && draft.endpoint !== saved.endpoint && <small>更换服务地址需重新输入或清除原密钥。</small>}
        </div>
      </div>
      <div className="model-line">
        <h3><SlidersHorizontal size={17} />匹配规则</h3>
        <div className="model-rules">
          <label>最低相似度 <output>{draft.threshold}%</output>
            <input aria-label="最低相似度" type="range" min="50" max="95" step="5" value={draft.threshold}
              onChange={e => patch({ threshold: +e.target.value })} />
          </label>
          <label className="field">结果上限
            <select value={draft.limit} onChange={e => patch({ limit: +e.target.value })}>
              {[1, 2, 3, 4, 5].map(n => <option value={n} key={n}>{n} 条</option>)}
            </select>
          </label>
        </div>
      </div>
      <div className="model-line model-ingest">
        <h3><BookOpenText size={17} />知识库</h3>
        <div>
          <strong>自动构建与持续收录</strong>
          <small>全部项目 · 存量回填与增量更新</small>
          <button type="button" role="switch" aria-label="自动构建与持续收录" aria-checked={draft.autoKnowledge}
            disabled={!draft.enabled} onClick={() => patch({ autoKnowledge: !draft.autoKnowledge })}><span /></button>
        </div>
      </div>
      <div className="model-privacy"><ShieldCheck size={17} />
        {draft.autoKnowledge ? '保存后，所有项目的创建记录、正文、流程、评论及知识内容将按项目发送至所填服务，可能产生模型费用。请确认已获授权。附件和客户名称字段不发送。' :
          '启用模型后，仅发送登记类型、新标题和本项目最多 24 条候选的编号、类型与标题。持续收录关闭时，不发送正文或评论。'}
      </div>
      <div className="model-actions">
        {notice && <span data-error={!!notice.error} role={notice.error ? 'alert' : 'status'}>
          {notice.error ? <CircleAlert size={15} /> : <CircleCheck size={15} />}{notice.text}</span>}
        {modified && <IconButton name="撤销修改" icon={RotateCcw} onClick={() => reset(saved)} />}
        <button type="button" className="btn" disabled={incomplete || !!effortProblem} onClick={() => submit(true)}>
          <KeyRound size={15} />{busy && testing ? '测试中…' : '测试连接'}
        </button>
        <button type="button" className="btn primary" disabled={!modified || !!effortProblem || (draft.enabled && incomplete)} onClick={() => submit(false)}>
          <Check size={16} />{busy && !testing ? '保存中…' : '保存设置'}
        </button>
      </div>
    </fieldset>
  </section>
}
