import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronRight, LoaderCircle, MessagesSquare } from 'lucide-react'
import type { ForwardItem, ForwardPreview } from '../../../../shared/chat-types'
import { cardLabels } from '../../../../shared/chat-content.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import type { ThreadProps } from './chat-model'
import { PageCard } from './page-card'
import { ThreadBody } from './thread-body'
import { ThreadMedia } from './thread-media'
import './forward-record.css'

type Props = Pick<ThreadProps, 'forwarded' | 'file'> & { id: number; preview: ForwardPreview }
type Level = { record: NonNullable<ForwardItem['forward']>; index: number; scrollTop: number }

function RecordDetail({ id, forwarded, file, preview, close }: Props & { close: () => void }) {
  const { members, issues, open } = useApp()
  const [items, setItems] = useState<ForwardItem[]>()
  const [path, setPath] = useState<Level[]>([])
  const detail = useRef<HTMLDivElement>(null)
  const returning = useRef<Level>(undefined)
  const current = path.at(-1)?.record
  const rows = current?.items ?? items
  const [error, report] = useState('')
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    forwarded(id, controller.signal).then(rows => {
      if (!controller.signal.aborted) setItems(rows)
    }).catch(reason => {
      if (!controller.signal.aborted) report(reason.message)
    })
    return () => controller.abort()
  }, [forwarded, id, attempt])
  function enter(record: Level['record'], index: number) {
    const scrollTop = detail.current!.parentElement!.scrollTop
    setPath([...path, { record, index, scrollTop }])
  }
  function back() {
    returning.current = path.at(-1)
    setPath(path.slice(0, -1))
  }
  useLayoutEffect(() => {
    const body = detail.current!
    const from = returning.current
    if (from) {
      body.parentElement!.scrollTop = from.scrollTop
      body.children[from.index]?.querySelector<HTMLButtonElement>('.forward-record')?.focus({ preventScroll: true })
      returning.current = undefined
    } else if (path.length) {
      body.parentElement!.scrollTop = 0
      body.focus({ preventScroll: true })
    }
  }, [path])
  return <Modal title={<>
    {current && <IconButton icon={ArrowLeft} name="返回上一级" onClick={back} />}
    聊天记录 · {(current ?? preview).count} 条
    {current && <span className="forward-depth">第 {path.length + 1} 层</span>}
  </>} close={close}>
    <div className="forward-detail" ref={detail} tabIndex={-1} key={path.length}>
      {error ? <div className="thread-error" role="alert">{error}
        <button className="link" onClick={() => { report(''); retry(attempt + 1) }}>重试</button></div> :
        !rows ? <div className="chat-state"><LoaderCircle className="thread-spinner" /></div> :
        rows.map(({ sender, created, text, attachments, markdown, issue, page, card, forward }, index) => {
          const member = members.find(m => m.id === sender)
          const linked = issue && issues.find(item => item.id === issue)
          return <article key={index}>
            <Avatar member={member} size={32} />
            <div className="grow">
              <div className="forward-author"><strong className="truncate" title={member?.login}>{member?.name || '前成员'}</strong>
                <time>{stamp(created)}</time></div>
              {page && <PageCard page={page} preview />}
              {card && <div>[{cardLabels[card.kind]}] {card.name}</div>}
              {issue && <button className="link" disabled={!linked} onClick={() => { close(); open(issue) }}>
                {issueKey(issue)} {linked ? linked.title : '缺陷不可用'}</button>}
              {(text || attachments?.length) ? <div className="thread-render">
                <ThreadBody text={text} markdown={markdown} attachments={attachments} media={(item, compact) =>
                  <ThreadMedia id={id} file={item} fetchFile={file} compact={compact} />} />
              </div> : null}
              {forward && <RecordButton preview={forward} onClick={() => enter(forward, index)} />}
            </div>
          </article>
        })}
    </div>
  </Modal>
}

function RecordButton({ preview, onClick }: { preview: ForwardPreview; onClick: () => void }) {
  const { members } = useApp()
  return <button className="forward-record" aria-label={'查看合并聊天记录，' + preview.count + ' 条消息'} onClick={onClick}>
    <strong><MessagesSquare size={17} />聊天记录</strong>
    {preview.lines.map(({ sender, text }, i) => <span key={i} className="truncate">
      {members.find(m => m.id === sender)?.name || '前成员'}：{text}
    </span>)}
    <small>共 {preview.count} 条消息<ChevronRight size={14} /></small>
  </button>
}

export function ForwardRecord(props: Props) {
  const [shown, show] = useState(false)
  return <>
    <RecordButton preview={props.preview} onClick={() => show(true)} />
    {shown && createPortal(<RecordDetail {...props} close={() => show(false)} />, document.body)}
  </>
}
