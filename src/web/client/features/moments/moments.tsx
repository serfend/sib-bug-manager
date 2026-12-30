import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Aperture, Camera, Check, Image, SearchX, X } from 'lucide-react'
import { storageKey } from '../../core/api'
import { useBrowse } from '../../core/journey'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { momentApi, type Moment, type MomentDraft, type MomentPage } from './api'
import { MomentComposer } from './composer'
import { Connections } from './connections'
import { MomentPost } from './post'
import type { MomentInbox } from './use-inbox'
import sunrise from './sunrise.webp'
import lake from './lake.webp'
import beach from './beach.webp'
import './moments.css'

const covers = [
  { name: '海岸', src: beach },
  { name: '日出', src: sunrise },
  { name: '山林', src: lake },
]

function Cover({ compose, mine }: { compose: () => void; mine: () => void }) {
  const { user, toast } = useApp()
  const key = storageKey('sibMomentCover.' + user.id)
  const [chosen, select] = useState(() => covers.find(c => c.name === localStorage.getItem(key)) ?? covers[0])
  const [choosing, choose] = useState(false)
  return <div className="moment-cover">
    <img src={chosen.src} alt="" />
    <button className="moment-owner" type="button" aria-label="查看我的动态" onClick={mine}>
      <Avatar member={user} size={54} title="" />
      <strong className="truncate">{user.name}</strong>
    </button>
    <IconButton name="更换封面" icon={Image} onClick={() => choose(true)} />
    <button className="btn moment-new" onClick={compose}><Camera size={17} />发布动态</button>
    {choosing && createPortal(<Modal title="更换封面" close={() => choose(false)} small>
      <div className="moment-covers">
        {covers.map(c => <button key={c.name} aria-pressed={c === chosen} onClick={() => {
          try {
            localStorage.setItem(key, c.name)
            select(c)
            choose(false)
          } catch { toast('无法在本机保存封面') }
        }}>
          <img src={c.src} alt={c.name} />{c === chosen && <Check size={20} />}
        </button>)}
      </div>
    </Modal>, document.body)}
  </div>
}

type Scope = 'all' | 'mine' | 'interacted' | number
const tabs = { all: '全部动态', mine: '我的动态', interacted: '我参与的' }

function useFeed(actor: number, scope: Scope, q: string) {
  const peers = useApp().directory.map(m => m.id).join(',')
  const api = useMemo(() => momentApi(actor), [actor])
  const [page, show] = useState<MomentPage<Moment>>()
  const [loading, load] = useState(true)
  const [error, fail] = useState('')
  const [pending, setPending] = useState(false)
  const [paged, setPaged] = useState(false)
  const request = useRef<AbortController | null>(null)
  const filter = useMemo(() => ({ actor, peers, scope, q }), [actor, peers, scope, q])
  const currentFilter = useRef(filter)
  const loadPage = useCallback(async (before?: number, quiet = false) => {
    if (filter !== currentFilter.current) return
    if (request.current && quiet) return
    request.current?.abort()
    const controller = request.current = new AbortController()
    if (!quiet) load(true)
    try {
      const author = typeof scope === 'number' ? scope : scope === 'mine' ? actor : undefined
      const data = await api.list({ author, q, before, interacted: scope === 'interacted' }, controller.signal)
      if (controller.signal.aborted) return
      show(current => before && current ? { ...data, items: [...current.items, ...data.items] } : data)
      setPaged(!!before)
      if (!before) setPending(false)
      fail('')
    } catch (e) {
      if (controller.signal.aborted) return
      if ([401, 403, 409].includes((e as { status: number }).status)) show(undefined)
      fail((e as Error).message)
    } finally {
      if (request.current === controller) {
        request.current = null
        load(false)
      }
    }
  }, [actor, api, scope, q, filter])
  useEffect(() => {
    currentFilter.current = filter
    show(undefined)
    setPending(false)
    fail('')
    void loadPage()
    return () => { request.current?.abort() }
  }, [loadPage, filter])
  // Don't replace later pages or move an open editor when new posts arrive.
  useEffect(() => {
    let timer: number | undefined
    function sync(hint = false) {
      if (document.hidden) return
      if (paged || document.querySelector('main')?.scrollTop ||
          document.querySelector('.moment-editor, [role="dialog"], dialog:modal')) {
        if (hint) setPending(true)
        return
      }
      void loadPage(undefined, true)
    }
    function schedule() {
      if (timer !== undefined) return
      timer = window.setTimeout(() => { timer = undefined; sync(true) }, 220)
    }
    const check = () => sync()
    const poll = setInterval(check, 30000)
    window.addEventListener('sib-moments', schedule)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      clearInterval(poll)
      window.removeEventListener('sib-moments', schedule)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [paged, loadPage])
  function update(id: number, post?: Moment) {
    if (currentFilter.current !== filter) return
    // A list request started before the mutation must not restore stale reactions.
    if (page) request.current?.abort()
    show(current => {
      if (!current) return
      const keep = post && (scope !== 'interacted' || post.likes.includes(actor) || post.comments.some(c => c.author === actor))
      return { ...current, items: current.items.flatMap(m => m.id !== id ? [m] : keep ? [post] : []) }
    })
  }
  return { page, loading, error, pending, loadPage, update, api, peers }
}

export default function Moments({ inbox }: { inbox: MomentInbox }) {
  const { user, directory, toast } = useApp()
  const [scope, setScope] = useBrowse<Scope>('momentsScope', 'all')
  const [search, setSearch] = useBrowse('momentsSearch', '')
  const [q, query] = useState(search.trim())
  const [writing, compose] = useState(false)
  const [detail, setDetail] = useState<Moment>()
  const [opening, setOpening] = useState<number>()
  const top = useRef<HTMLDivElement>(null)
  const { page, loading, error, pending, loadPage, update, api, peers } = useFeed(user.id, scope, q)
  const member = typeof scope === 'number' ? directory.find(m => m.id === scope) : undefined
  const filtered = !!q || scope !== 'all'
  function refresh() {
    top.current?.closest('main')?.scrollTo(0, 0)
    if (q !== search.trim()) query(search.trim())
    else void loadPage()
    void inbox.refresh()
  }
  useEffect(() => {
    if (q === search.trim()) return
    const id = setTimeout(() => query(search.trim()), 250)
    return () => clearTimeout(id)
  }, [search, q])
  useEffect(() => {
    if (!opening) return
    setDetail(undefined)
    const controller = new AbortController()
    api.get(opening, controller.signal).then(post => {
      if (controller.signal.aborted) return
      setDetail(post)
      update(post.id, post)
    }).catch(e => {
      if (controller.signal.aborted) return
      setOpening(undefined)
      toast(e.message)
      if (e.status === 404) {
        update(opening)
        void inbox.refresh()
      }
    })
    return () => controller.abort()
  }, [opening, api, peers])
  function closeDetail() {
    setDetail(undefined)
    setOpening(undefined)
  }
  function choose(next: Scope) {
    closeDetail()
    setScope(next === user.id ? 'mine' : next)
    setSearch('')
    query('')
    top.current?.closest('main')?.scrollTo(0, 0)
  }
  function changed(id: number, post?: Moment) {
    update(id, post)
    if (opening === id) {
      if (post) setDetail(post)
      else closeDetail()
    }
    if (!post) void inbox.refresh()
  }
  async function publish(draft: MomentDraft) {
    await api.publish(draft)
    compose(false)
    choose('all')
    if (!filtered) void loadPage()
    toast('动态已发布')
  }
  const rows = page?.items ?? []
  return <div className="moments-page" ref={top}>
    <Cover compose={() => compose(true)} mine={() => choose('mine')} />
    <Connections inbox={inbox} onAuthor={choose} onPost={setOpening} />
    <section className="moment-stream" aria-label="动态列表">
      <SearchForm className="moment-tools" label="动态筛选" onReset={() => choose('all')}
        onRefresh={refresh} refreshLabel="刷新动态" loading={loading}
        extra={pending && !loading && <button className="moment-pending" onClick={refresh}>动态有更新</button>}>
        {typeof scope === 'number' ?
          <div className="moment-filter">
            <Avatar member={member} size={25} />
            <strong className="truncate" title={member?.login}>{member?.name ?? '前成员'}</strong>的动态
            {member?.login && <small className="truncate" title={member.login}>{member.login}</small>}
            <IconButton icon={X} name="清除成员筛选" onClick={() => choose('all')} />
          </div> :
          <SelectionGroup className="moment-tabs" aria-label="动态范围">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key =>
              <button key={key} aria-pressed={scope === key} onClick={() => choose(key)}>{tabs[key]}</button>)}
          </SelectionGroup>}
        <SearchInput className="moment-search" placeholder="搜索动态" aria-label="搜索动态" maxLength={100}
          value={search} onChange={setSearch} />
      </SearchForm>
      <div aria-busy={loading}>
        {rows.map(post => <MomentPost key={post.id} post={post} onChange={changed} onAuthor={choose} />)}
      </div>
      {error ? <div className="moment-placeholder" role="alert">{error}
        <button className="link" onClick={() => void loadPage()}>重试</button></div> :
        loading ? <div className="moment-placeholder" role="status">正在加载…</div> :
        page?.more ? <button className="moment-load" onClick={() => void loadPage(rows.at(-1)?.id)}>加载更多</button> :
        !rows.length ? <div className="moment-placeholder" role="status">
          {q ? <SearchX size={32} /> : <Aperture size={32} />}
          {q ? '没有找到匹配的动态' : scope === 'interacted' ? '还没有参与过互动' :
            scope === 'mine' ? '还没有发布过动态' : '暂无动态'}
          {filtered ? <button className="link" onClick={() => choose('all')}>查看全部动态</button> :
            <button className="link" onClick={() => compose(true)}>发布第一条动态</button>}
        </div> : rows.length > 5 && <div className="moment-end">已显示全部动态</div>}
    </section>
    {writing && <MomentComposer close={() => compose(false)} publish={publish} />}
    {opening && <Modal title="动态详情" close={closeDetail}>
      {detail ? <MomentPost post={detail} onChange={changed} onAuthor={choose} /> :
        <div className="moment-placeholder" role="status">正在加载…</div>}
    </Modal>}
  </div>
}
