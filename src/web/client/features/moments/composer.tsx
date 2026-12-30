import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronLeft, ChevronRight, ImagePlus, Send, Smile, Trash2, X } from 'lucide-react'
import { storageKey } from '../../core/api'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, Popup } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import type { MomentDraft, MomentScope } from './api'
import { AudienceNote, AudienceOptions, AudiencePicker, staleSelection, useAudience, visibilityOptions } from './audience'
import { compressPhoto, imageTypes } from './composer-image'
import './composer.css'

const emptyDraft: MomentDraft = { text: '', visibility: 'default', images: [] }
const dragType = 'application/x-sib-moment-image'
const textLimit = 2000
const photoLimit = 9
const emoji = ['😀', '😄', '😂', '😉', '😊', '🥰', '😎', '🤔', '😅', '🥹', '😮', '😴',
  '👍', '👏', '🙌', '💪', '🤝', '🙏', '❤️', '✨', '🎉', '🚀', '💡', '☕']

export function MomentEmoji({ insert, disabled }: { insert: (value: string) => void; disabled?: boolean }) {
  return <Popup className="icon-btn" trigger={<Smile size={18} />} name="表情" tip="表情" wide={252} disabled={disabled}>
    {(close) => <div className="moment-emojis">{emoji.map((value) =>
      <button key={value} type="button" onClick={() => { close(); insert(value) }}>{value}</button>)}</div>}
  </Popup>
}

type Saved = { revision: number; draft: MomentDraft }

// One local draft per account. A second tab must not overwrite or clear a newer draft.
function localDraft(key: string, change?: { base?: number; draft?: MomentDraft }) {
  return new Promise<Saved | undefined>((resolve, reject) => {
    const open = indexedDB.open('sib.moment-drafts', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('drafts')
    open.onerror = () => reject()
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('drafts', change ? 'readwrite' : 'readonly')
      const drafts = tx.objectStore('drafts')
      const read = drafts.get(key)
      read.onsuccess = () => {
        if (!change) return
        if (read.result?.revision !== change.base) {
          reject(Error('草稿已在其他窗口更改，请重新打开'))
          tx.abort()
        } else if (change.draft) {
          drafts.put({ revision: Date.now(), draft: change.draft }, key)
        } else drafts.delete(key)
      }
      tx.onabort = () => reject()
      tx.oncomplete = () => resolve(read.result)
      db.close()
    }
  })
}

type Props = { close: () => void; publish: (draft: MomentDraft) => Promise<void> }

export function MomentComposer(props: Props) {
  const { user } = useApp()
  const scope = storageKey('sib.moment.' + user.id)
  return createPortal(<Editor key={scope} scope={scope} {...props} />, document.body)
}

function Editor({ scope, close, publish }: Props & { scope: string }) {
  const { user, toast } = useApp()
  const source = useAudience()
  const [editing, update] = useState<MomentDraft>()
  // A restored draft or an explicit choice takes precedence over later directory refreshes.
  const draft = editing ?? { ...emptyDraft, ...source.directory?.last }
  const [saved, restore] = useState<Saved>()
  const [loading, load] = useState(true)
  const [error, report] = useState('')
  const [progress, status] = useState('')
  const [over, highlight] = useState<number | 'files'>()
  const [busy, run] = useSubmission()
  const editor = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const { text, visibility, images } = draft
  const [choosing, choose] = useState(false)
  const pending = (visibility === 'default' || visibility === 'custom') &&
    (!source.directory || staleSelection(draft, source.directory))
  function audience(value: MomentScope) {
    update({ text, images, ...value })
    report('')
    choose(false)
  }
  const previews = useMemo(() => images.map((image) => 'data:image/jpeg;base64,' + image), [images])
  const filled = !!(text.trim() || images.length)
  const modified = editing !== saved?.draft && (filled || !!saved)
  const disabled = busy || loading || (!editing && !source.directory && !source.error)
  const { icon: Audience, label } = visibilityOptions[visibility]
  usePageGuard({ busy, modified })

  useEffect(() => {
    let active = true
    localDraft(scope).then((row) => {
      if (!active || !row) return
      restore(row)
      update(row.draft)
    }).catch(() => {
      if (active) report('暂时无法读取本地草稿')
    }).finally(() => { if (active) load(false) })
    return () => { active = false }
  }, [scope])

  function leave(discard = false) {
    if (busy || (discard && !window.confirm('确定放弃这条动态的草稿吗？'))) return
    if ((!modified && !discard) || (discard && !saved)) return close()
    void run(async () => {
      const keep = !discard && filled
      try {
        await localDraft(scope, { base: saved?.revision, draft: keep ? draft : undefined })
        if (keep) toast('已保存到本地草稿')
        close()
      } catch (error) {
        if (discard) {
          toast('本地草稿未清除')
          close()
        } else if (error instanceof Error && !(error instanceof DOMException)) report(error.message)
        else report('本地草稿保存失败，请重试')
      }
    })
  }

  function submit() {
    if (disabled || pending || !filled || text.length > textLimit) return
    void run(async () => {
      report('')
      status('正在发布…')
      try {
        await publish({ ...draft, text: text.trim(), root: visibility === 'default' ? source.directory?.root : undefined })
        if (saved) await localDraft(scope, { base: saved.revision }).catch(() => toast('动态已发布，本地草稿未清除'))
      } catch (error) {
        report(error instanceof Error ? error.message : '发布失败，请重试')
        if ((error as { status?: number }).status === 409) source.refresh()
      } finally {
        status('')
      }
    })
  }

  function add(files: File[]) {
    if (disabled || !files.length) return
    const room = photoLimit - images.length
    void run(async () => {
      const chosen = files.slice(0, room)
      const photos: string[] = []
      const problems = new Set<string>()
      if (files.length > room) problems.add('最多添加 9 张图片')
      report('')
      for (const [index, file] of chosen.entries()) {
        status('正在处理图片 ' + (index + 1) + '/' + chosen.length)
        try {
          photos.push(await compressPhoto(file))
        } catch (error) {
          problems.add(error instanceof Error ? error.message : '图片处理失败')
        }
      }
      if (photos.length) update({ ...draft, images: [...images, ...photos] })
      status('')
      report([...problems].join('；'))
    })
  }

  function move(from: number, to: number) {
    if (disabled || !images[from] || !images[to] || from === to) return
    const next = images.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    update({ ...draft, images: next })
  }

  function insert(value: string) {
    const field = editor.current!
    field.focus()
    if (text.length - (field.selectionEnd - field.selectionStart) + value.length > textLimit)
      return report('动态不能超过 2000 字')
    field.setRangeText(value, field.selectionStart, field.selectionEnd, 'end')
    update({ ...draft, text: field.value })
    report('')
  }

  return <Modal title="发布动态" close={() => leave()} footer={<>
    {(error || progress) && <small className="moment-compose-status" role={error ? 'alert' : 'status'}>
      {error || progress}
    </small>}
    <div className="moment-compose-tools">
      <IconButton name="添加图片" icon={ImagePlus} disabled={disabled || images.length >= photoLimit}
        onClick={() => input.current?.click()} />
      <MomentEmoji insert={insert} disabled={disabled} />
      {(filled || saved) && <IconButton name="放弃草稿" icon={Trash2} disabled={disabled} onClick={() => leave(true)} />}
    </div>
    <button className="btn" disabled={disabled || !filled} onClick={() => leave()}>存草稿</button>
    <button className="btn primary" disabled={disabled || pending || !filled || text.length > textLimit}
      onClick={submit}><Send size={15} />发布</button>
  </>}>
    <div className="moment-compose" data-over={over === 'files'} aria-busy={disabled}
      onPaste={(event) => {
        if (!event.clipboardData?.files.length) return
        event.preventDefault()
        add(Array.from(event.clipboardData.files))
      }}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (!disabled) highlight('files')
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) highlight(undefined)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return
        event.preventDefault()
        highlight(undefined)
        add(Array.from(event.dataTransfer.files))
      }}>
      <div className="moment-compose-author">
        <Avatar member={user} size={36} /><strong className="truncate grow">{user.name}</strong>
        <Popup name="谁可以看" disabled={disabled} className="moment-audience" align="right" wide={290}
          trigger={<><Audience size={15} />{label}<ChevronDown size={14} /></>}>
          {close => <AudienceOptions value={visibility} close={close}
            choose={key => key === 'custom' ? choose(true) : audience({ visibility: key })} />}
        </Popup>
      </div>
      <textarea ref={editor} readOnly={disabled} aria-label="动态内容" placeholder="分享这一刻的想法…"
        value={text} maxLength={textLimit} rows={5} onChange={(event) => {
          update({ ...draft, text: event.target.value })
          report('')
        }} onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            submit()
          }
        }} />
      <input type="file" aria-label="选择图片" ref={input} hidden multiple accept={imageTypes.join(',')}
        disabled={disabled} onChange={(event) => {
          add(Array.from(event.target.files ?? []))
          event.target.value = ''
        }} />
      {!!images.length && <div className="moment-compose-photos">
        {previews.map((src, i) => <div key={i} className="moment-compose-photo" data-over={over === i}
          draggable={!disabled} onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData(dragType, String(i))
          }} onDragOver={(event) => {
            if (!event.dataTransfer.types.includes(dragType)) return
            event.preventDefault()
            highlight(i)
          }} onDrop={(event) => {
            if (!event.dataTransfer.types.includes(dragType)) return
            event.preventDefault()
            move(Number(event.dataTransfer.getData(dragType)), i)
            highlight(undefined)
          }} onDragEnd={() => highlight(undefined)}>
          <img alt={'图片 ' + (i + 1)} src={src} draggable={false} />
          <IconButton name={'移除图片 ' + (i + 1)} icon={X} disabled={disabled} onClick={() => {
            update({ ...draft, images: images.filter((_, index) => index !== i) })
            report('')
          }} />
          {images.length > 1 && <div>
            <IconButton name={'前移图片 ' + (i + 1)} icon={ChevronLeft} disabled={disabled || !i}
              onClick={() => move(i, i - 1)} />
            <IconButton name={'后移图片 ' + (i + 1)} icon={ChevronRight} disabled={disabled || i === images.length - 1}
              onClick={() => move(i, i + 1)} />
          </div>}
        </div>)}
      </div>}
      <AudienceNote scope={draft} source={source} edit={() => !disabled && choose(true)} />
      {choosing && <AudiencePicker scope={draft} close={() => choose(false)}
        save={value => { audience(value); source.refresh() }} />}
      <div className="moment-compose-state">
        <small>{saved && !modified && '已恢复本地草稿'}</small>
        <small>{images.length > 0 && images.length + '/9 张 · '}{text.length} / {textLimit}</small>
      </div>
    </div>
  </Modal>
}
