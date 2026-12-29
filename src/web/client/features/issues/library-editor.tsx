import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react'
import { caseTypes } from '../../../../shared/defect-fields.mjs'
import { canCollaborate } from '../../../../shared/permissions.mjs'
import { priorities } from '../../../../shared/workspace.mjs'
import type { CaseStep, LibraryFields, LibraryVersion } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { LibraryStatus, VersionFields, memberName, useLibraryPage } from './library-versions'

const blankStep = (): CaseStep => ({ description: '', expected: '' })

function fields({ code, title, module, precondition, notes, steps, caseType, importance, automated,
  maintainer }: LibraryVersion): LibraryFields {
  return { code, title, module, precondition, notes, steps, caseType, importance, automated, maintainer }
}

function StepEditor({ steps, update, disabled }: {
  steps: CaseStep[]; update: (steps: CaseStep[]) => void; disabled: boolean
}) {
  function move(from: number, to: number) {
    const next = steps.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    update(next)
  }
  return <section className="library-steps" aria-label="测试步骤">
    {steps.map((step, i) => {
      const label = '步骤 ' + (i + 1)
      const patch = (change: Partial<CaseStep>) =>
        update(steps.map((s, j) => i === j ? { ...s, ...change } : s))
      return <div className="library-step" key={i}>
        <label className="field">{label} 描述
          <textarea required rows={2} maxLength={1000} disabled={disabled} value={step.description}
            onChange={(e) => patch({ description: e.target.value })} />
        </label>
        <label className="field">{label} 预期
          <textarea rows={2} maxLength={1000} disabled={disabled} value={step.expected}
            onChange={(e) => patch({ expected: e.target.value })} />
        </label>
        <div className="library-step-tools">
          <IconButton name={'上移' + label} icon={ArrowUp} disabled={disabled || !i} onClick={() => move(i, i - 1)} />
          <IconButton name={'下移' + label} icon={ArrowDown} disabled={disabled || i === steps.length - 1}
            onClick={() => move(i, i + 1)} />
          <IconButton name={'删除' + label} icon={Trash2} disabled={disabled || steps.length === 1}
            onClick={() => update(steps.filter((_, j) => i !== j))} />
        </div>
      </div>
    })}
    <button type="button" className="link" disabled={disabled || steps.length >= 50}
      onClick={() => update([...steps, blankStep()])}><Plus size={15} />添加步骤</button>
    <small>{steps.length} / 50</small>
  </section>
}

export function LibraryEditor({ item, module, modules, close, saved }: {
  item?: LibraryVersion; module: string; modules: string[]; close: () => void; saved: () => void
}) {
  const { change, user, members, directory, project } = useApp()
  const [saving, save] = useSubmission()
  const [base, setBase] = useState(item)
  const [initial, setInitial] = useState<LibraryFields>(() => item ? fields(item) : {
    code: '', title: '', module, precondition: '', notes: '', steps: [blankStep()],
    caseType: caseTypes[0], importance: 2, automated: false, maintainer: user.id,
  })
  const [draft, setDraft] = useState(initial)
  const patch = (change: Partial<LibraryFields>) => setDraft({ ...draft, ...change })
  const status = { busy: saving, modified: JSON.stringify(initial) !== JSON.stringify(draft) }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  const [checkedRev, setCheckedRev] = useState(project.libraryRev)
  const [conflict, setConflict] = useState(0)
  const check = base && (checkedRev !== project.libraryRev || conflict > 0)
  const { data, error, retry } = useLibraryPage(check ? { id: base.id, page: 1, size: 20 } : null, conflict)
  const latest = data?.items[0]
  const stale = check && latest?.version !== base.version
  const warning = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (stale && !saving && (data || error)) warning.current?.focus()
  }, [stale, saving, data, error])

  function accept(updated: LibraryVersion) {
    const next = fields(updated)
    // Keep locally edited fields, but don't roll back a colleague's untouched changes.
    const edits = (Object.keys(initial) as (keyof LibraryFields)[])
      .filter((key) => JSON.stringify(initial[key]) !== JSON.stringify(draft[key]))
    setDraft({ ...next, ...Object.fromEntries(edits.map((key) => [key, draft[key]])) })
    setBase(updated)
    setInitial(next)
    setCheckedRev(project.libraryRev)
    setConflict(0)
  }

  const collaborators = members.filter(canCollaborate)
  const missing = !collaborators.some((m) => m.id === draft.maintainer)
  const readonly = !canCollaborate(user)
  const disabled = saving || readonly
  const badModule = !!draft.module && draft.module.split('/').some((part) => !part.trim())
  const invalid = disabled || stale || missing || badModule || !status.modified ||
    !draft.code.trim() || !draft.title.trim() || draft.steps.some((s) => !s.description.trim())
  function submit() {
    if (invalid) return
    return save(async () => {
      const id = await change({ kind: 'testLibrary', action: 'save', fields: draft,
        ...(base && { id: base.id, version: base.version }) }, '库用例已保存',
        base ? () => setConflict((n) => n + 1) : undefined)
      if (id !== undefined) saved()
    })
  }

  return <Modal title={base ? '编辑库用例' : '新建库用例'} close={dismiss} footer={<>
    {base && <small>当前 v{base.version}</small>}
    <span className="grow" />
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    <button className="btn primary" type="submit" form="library-editor" disabled={invalid}>保存库用例</button>
  </>}>
    <form id="library-editor" onSubmit={(e) => { e.preventDefault(); submit() }}>
      {readonly && <div className="warning" role="alert">当前角色只读</div>}
      {stale && !saving && <div ref={warning} tabIndex={-1} className="warning" role="alert">
        {!data ? <LibraryStatus error={error} retry={retry} /> : !latest ? '该用例已不可用' : <>
          库用例已更新至 v{latest.version}，草稿已保留。
          <details>
            <summary>对比草稿与最新版本</summary>
            <VersionFields previous={draft} item={latest} headings={['当前草稿', '最新 v' + latest.version]} />
          </details>
          <button type="button" className="btn" onClick={() => accept(latest)}>确认最新版本</button>
        </>}
      </div>}
      <div className="form-grid">
        <label className="field">用例编号
          <input required maxLength={40} readOnly={!!base} disabled={disabled} value={draft.code}
            onChange={(e) => patch({ code: e.target.value })} />
        </label>
        <label className="field">用例模块
          <input maxLength={128} list="library-modules" disabled={disabled} value={draft.module}
            placeholder="例如：账户/登录" aria-invalid={badModule} aria-label="用例模块"
            onChange={(e) => patch({ module: e.target.value })} />
          {badModule && <em role="alert">模块路径中每一段都不能为空</em>}
        </label>
        <datalist id="library-modules">{modules.map((m) => <option value={m} key={m} />)}</datalist>
      </div>
      <label className="field">用例标题
        <input required maxLength={256} disabled={disabled} value={draft.title}
          onChange={(e) => patch({ title: e.target.value })} />
      </label>
      <div className="form-grid library-properties">
        <label className="field">用例类型
          <select disabled={disabled} value={draft.caseType} onChange={(e) => patch({ caseType: e.target.value })}>
            {caseTypes.map((type) => <option key={type}>{type}</option>)}
          </select>
        </label>
        <label className="field">重要程度
          <select disabled={disabled} value={draft.importance} onChange={(e) => patch({ importance: +e.target.value })}>
            {priorities.map((p, i) => <option value={i} key={p}>P{i} {p}</option>)}
          </select>
        </label>
        <label className="field">维护人
          <select disabled={disabled} value={draft.maintainer} onChange={(e) => patch({ maintainer: +e.target.value })}>
            {missing && <option disabled value={draft.maintainer}>{memberName(directory, draft.maintainer)}（不可选）</option>}
            {collaborators.map((m) => <option value={m.id} key={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="library-checkbox"><input type="checkbox" disabled={disabled} checked={draft.automated}
          onChange={(e) => patch({ automated: e.target.checked })} />自动化用例</label>
      </div>
      <label className="field">前置条件
        <textarea rows={2} maxLength={2000} disabled={disabled} value={draft.precondition}
          onChange={(e) => patch({ precondition: e.target.value })} />
      </label>
      <StepEditor steps={draft.steps} update={(steps) => patch({ steps })} disabled={disabled} />
      <label className="field">用例备注
        <textarea rows={2} maxLength={2000} disabled={disabled} value={draft.notes}
          onChange={(e) => patch({ notes: e.target.value })} />
      </label>
    </form>
  </Modal>
}
