import { useId, useRef, useState, type FormEvent } from 'react'
import { Download, EyeOff, FolderKanban, LockKeyhole, Plus, Power, RotateCcw, Upload, X } from 'lucide-react'
import {
  builtInModels, canSelectModel, hasModelName, modelDescriptionLimit, modelIcons, modelProfile, modelProfileError,
  modelTagLimit, productModelError, productModelLimit, productModelsFor, productModelText,
} from '../../../../shared/product-model.mjs'
import type { ProductModelProfile } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { ModelGlyph, modelGlyphs } from './product-model'
import { convertModelIcon, downloadModelIcon } from './product-model-icon'
import './product-model-dialog.css'

export type ModelTask = { action: 'add' } | {
  action: 'edit' | 'remove'
  previous: string
  profile: ProductModelProfile
  counts: { issues: number; plans: number }
}

function splitTags(text: string) {
  return text.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean)
}

function ModelIconPicker({ name, value, onChange, run }: {
  name: string
  value: ProductModelProfile['icon']
  onChange: (next: ProductModelProfile['icon']) => void
  run: ReturnType<typeof useSubmission>[1]
}) {
  const file = useRef<HTMLInputElement>(null)
  const [error, report] = useState('')
  const custom = value && typeof value === 'object' ? value : null
  function choose(next: ProductModelProfile['icon']) {
    report('')
    onChange(next)
  }
  function upload(image: File) {
    void run(async () => {
      try {
        choose(await convertModelIcon(image))
      } catch (err) {
        report(err instanceof Error ? err.message : '图标转换失败')
      }
    })
  }
  return <div className="field model-icon-field">
    <div className="model-icon-heading">
      型号图标
      <small className="grow">{!value ? '自动生成' : typeof value === 'string' ? modelGlyphs[value][1] : '自定义'}</small>
      {custom && <IconButton name="下载 ICO 图标" icon={Download} onClick={() => downloadModelIcon(name, custom.png)} />}
      {value && <IconButton name="清除图标" title="清除图标，恢复自动生成" icon={RotateCcw} onClick={() => choose(null)} />}
      <button type="button" className="link" title="PNG · 最大 5 MB" onClick={() => file.current?.click()}>
        <Upload size={15} />{custom ? '更换 PNG' : '上传 PNG'}
      </button>
      <input hidden type="file" ref={file} accept="image/png,.png" aria-label="选择 PNG 文件"
        onChange={(event) => {
          const image = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (image) upload(image)
        }} />
    </div>
    <SelectionGroup className="model-icons" aria-label="型号图标">
      {modelIcons.map((icon) => {
        const [Icon, label] = modelGlyphs[icon]
        return <IconButton key={icon} icon={Icon} name={label} aria-pressed={value === icon}
          onClick={() => choose(value === icon ? null : icon)} />
      })}
    </SelectionGroup>
    {error && <div className="model-error" role="alert">{error}</div>}
  </div>
}

export function ModelAction({ task, close, background, select, fromIssue }: {
  task: ModelTask
  close: (saved?: boolean) => void
  background?: DraftStatus
  select?: (name: string) => void
  fromIssue?: boolean
}) {
  const { change, project } = useApp()
  const form = useId()
  const [busy, run] = useSubmission()
  const adding = task.action === 'add'
  const removing = task.action === 'remove'
  const previous = adding ? '' : task.previous
  const builtIn = builtInModels.includes(previous)
  const original = adding ? modelProfile(project, '') : task.profile
  const [draft, set] = useState(previous)
  const [details, update] = useState(original)
  const [pending, typeTag] = useState('')
  const model = productModelText(draft)
  const tags = [...details.tags, ...splitTags(pending)]
  const profile = { ...details, alias: details.alias.trim(), description: details.description.trim(), tags }
  const profileError = modelProfileError(profile)
  const models = productModelsFor(project)
  const profileChanged = JSON.stringify(profile) !== JSON.stringify(original)
  const existing = fromIssue && adding && select && !profileChanged
    ? models.find((name) => name.toLowerCase() === model.toLowerCase() && canSelectModel(project, name)) : undefined
  const modified = !removing && (draft !== previous || profileChanged)
  const stale = !adding && (!models.includes(previous) || modelProfile(project, previous).rev !== original.rev)
  const nameError = productModelError(draft) || (!existing && model !== previous && hasModelName(models, model, previous)
    ? '此产品型号已存在' : '')
  const error = stale ? '该型号已被修改或移除，请返回目录。' : removing ? '' : nameError || profileError
  const disabled = busy || !!error || (!removing && (!model || (model === previous && !profileChanged)))
  const title = adding ? '新增产品型号' : removing ? '移除产品型号' : '编辑产品型号'
  const pick = select && profile.enabled && !profile.hidden
  const submitLabel = removing ? '确认移除' : !pick ? '保存' : existing ? '选用已有型号' : adding ? '新增并选用' : '保存并选用'
  usePageGuard({ ...background, busy: busy || !!background?.busy, modified: modified || background?.modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function commitTags(text: string) {
    const next = [...details.tags, ...splitTags(text)]
    if (modelProfileError({ ...profile, tags: next })) return typeTag(text)
    update({ ...details, tags: next })
    typeTag('')
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled) return
    if (existing && select) return select(existing)
    void run(async () => {
      const result = adding
        ? await change({ kind: 'addProductModel', name: model, profile }, '已新增产品型号')
        : removing
          ? await change({ kind: 'manageProductModel', action: 'remove', previous, rev: original.rev }, '已移除产品型号')
          : await change({ kind: 'manageProductModel', action: 'edit', previous, name: model, profile }, '已保存产品型号')
      if (result === undefined) return
      if (select && pick && !removing) select(model)
      else close(true)
    })
  }
  return <Modal small={removing} title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className={'btn primary' + (removing ? ' model-remove' : '')} form={form} disabled={disabled} aria-busy={busy}>
      {submitLabel}
    </button>
  </>}>
    <form id={form} onSubmit={submit} className="model-action">
      {removing ? <>
        <div className="catalog-project"><FolderKanban size={15} />{project.name}</div>
        <strong>从项目目录中移除「{previous}」？</strong>
      </> : <fieldset className="model-editor" disabled={busy}>
        <div className="model-preview" data-origin={builtIn ? 'system' : 'project'}>
          <i className="model-glyph"><ModelGlyph icon={details.icon} name={model} size={24} /></i>
          <div className="grow">
            <strong className="truncate">{model || '新型号'}{profile.alias && <span>{profile.alias}</span>}</strong>
            <div className="model-context"><FolderKanban size={13} /><span className="truncate">{project.name}</span></div>
          </div>
          <span className="catalog-source">{builtIn ? '系统内置' : '自定义'}</span>
        </div>
        <div className="model-names">
          <div className="field">
            <label htmlFor={form + '-name'}>型号名称 {builtIn ? <LockKeyhole size={13} /> : <em aria-hidden="true">*</em>}</label>
            {!builtIn && <small>{draft.length} / {productModelLimit}</small>}
            <input autoFocus={!builtIn} required id={form + '-name'} value={draft} placeholder="输入型号名称" readOnly={builtIn}
              aria-invalid={!!nameError} autoComplete="off" spellCheck={false} onChange={(e) => set(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={form + '-alias'}>别名</label>
            <input autoFocus={builtIn} id={form + '-alias'} value={details.alias} placeholder="选填" maxLength={productModelLimit}
              onChange={(e) => update({ ...details, alias: e.target.value })} />
          </div>
        </div>
        {existing && <small role="status">该型号已在当前项目目录中</small>}
        {nameError && <small className="model-error" role="alert">{nameError}</small>}
        <ModelIconPicker name={model} value={details.icon} run={run}
          onChange={(icon) => update((current) => ({ ...current, icon }))} />
        <div className="field">
          <label htmlFor={form + '-tags'}>标签</label><small>{tags.length} / {modelTagLimit}</small>
          <div className="model-tag-input">
            {details.tags.map((tag) => <span className="model-tag" key={tag}>{tag}
              <button type="button" aria-label={'移除标签 ' + tag}
                onClick={() => update({ ...details, tags: details.tags.filter((t) => t !== tag) })}><X size={13} /></button>
            </span>)}
            <input id={form + '-tags'} value={pending} placeholder={details.tags.length ? '' : '添加标签，逗号分隔'}
              onChange={(e) => typeTag(e.target.value)} autoComplete="off"
              onPaste={(e) => {
                const text = e.clipboardData.getData('text')
                if (!/[,，\n]/.test(text)) return
                e.preventDefault()
                const { selectionStart, selectionEnd } = e.currentTarget
                commitTags(pending.slice(0, selectionStart ?? 0) + text + pending.slice(selectionEnd ?? pending.length))
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (['Enter', ',', '，'].includes(e.key)) {
                  e.preventDefault()
                  commitTags(pending)
                } else if (e.key === 'Backspace' && !pending) update({ ...details, tags: details.tags.slice(0, -1) })
              }} />
            <button type="button" aria-label="添加标签" disabled={!pending.trim() || !!profileError}
              onClick={() => commitTags(pending)}><Plus size={16} /></button>
          </div>
          {profileError && <div className="model-error" role="alert">{profileError}</div>}
        </div>
        <div className="field">
          <label htmlFor={form + '-description'}>简介</label><small>{details.description.length} / {modelDescriptionLimit}</small>
          <textarea id={form + '-description'} rows={3} value={details.description} maxLength={modelDescriptionLimit}
            placeholder="产品特点、适用场景等" onChange={(e) => update({ ...details, description: e.target.value })} />
        </div>
        <div className="model-switches">
          <button type="button" role="switch" aria-checked={details.enabled}
            onClick={() => update({ ...details, enabled: !details.enabled })}>
            <Power size={16} />启用型号<span />
          </button>
          <button type="button" role="switch" aria-checked={details.hidden}
            onClick={() => update({ ...details, hidden: !details.hidden })}>
            <EyeOff size={16} />隐藏型号<span />
          </button>
        </div>
      </fieldset>}
      {stale && <small className="model-error" role="alert">{error}</small>}
      {!adding && (removing || model !== previous) && <p>已有 {task.counts.issues} 个缺陷、{task.counts.plans} 个归档版本使用此型号。
        {removing ? '移除' : '重命名'}后，历史记录仍保留原型号。</p>}
    </form>
  </Modal>
}
