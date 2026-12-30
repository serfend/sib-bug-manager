import { useState } from 'react'
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, FileSearch,
  FolderKanban, History, LockKeyhole, PanelsTopLeft, Pencil, Plus, Trash2, UserRound,
} from 'lucide-react'
import {
  adminMenus, defaultMenus, fixedMenus, maxMenuLinks, menuAncestors as ancestors, menuEntries, menuGroups, menuLabelLimit,
  menuManagement, menuRoots, menuTitle, projectManagement,
} from '../../../../shared/menu-catalog.mjs'
import { toolLimits, toolLinkError } from '../../../../shared/team-tools.mjs'
import type { MenuAction, MenuEntry, Workspace } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { request } from '../accounts/session'
import { menuIcon } from './menu'
import './menu-management.css'

const group = (key: string) => Object.hasOwn(menuGroups, key)
function rootOf(item: MenuEntry, items: MenuEntry[]) {
  return (ancestors(item, items).at(-1) ?? item).parent
}
const tabs = ['全部菜单', ...menuRoots]
const tabIcons = [PanelsTopLeft, UserRound, FolderKanban]
const access = (item: MenuEntry) => item.key === projectManagement ? '建队管理员' :
  adminMenus.includes(item.key) || adminMenus.includes(item.parent) ? '管理员' :
  item.key === '用例库' ? '授权成员' : '全部成员'

type Dialog = { rev: number } & (
  | { kind: 'edit'; item?: MenuEntry; parent: string }
  | { kind: 'delete'; item: MenuEntry }
  | { kind: 'reset' }
)
type Save = (action: MenuAction) => void

function MenuDialog({ dialog, items, busy, error, stale, save, close }: {
  dialog: Dialog; items: MenuEntry[]; busy: boolean; error: string; stale: boolean; save: Save; close: () => void
}) {
  const edit = dialog.kind === 'edit' ? dialog : undefined
  const current = edit?.item
  const custom = !current || !!current.url
  const original = current && !custom ? menuTitle({ key: current.key, parent: current.parent }) : ''
  const initial = current ? menuTitle(current) : ''
  const [label, rename] = useState(initial)
  const [parent, move] = useState(edit?.parent ?? '')
  const [url, link] = useState(current?.url ?? '')
  const modified = label !== initial || parent !== edit?.parent || url !== (current?.url ?? '')
  const status = { busy, modified: !!edit && modified }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  const title = dialog.kind === 'reset' ? '恢复默认菜单' : dialog.kind === 'delete' ? '删除菜单' :
    current ? '编辑菜单' : '新增菜单'
  const invalid = edit && custom && !!url.trim() && toolLinkError(url.trim())
  const disabled = busy || stale || !!invalid || (!!edit && (!modified || !label.trim() || (custom && !url.trim())))
  function submit() {
    if (disabled) return
    if (dialog.kind === 'reset') save({ action: 'reset' })
    else if (dialog.kind === 'delete') save({ action: 'delete', key: dialog.item.key })
    else save({ action: 'save', key: current?.key, label: label.trim(), ...(custom && { parent, url: url.trim() }) })
  }
  return <Modal small title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className={edit ? 'btn primary' : 'btn menu-destructive'} disabled={disabled} aria-busy={busy}
      form="menu-dialog">{busy ? '提交中…' : edit ? '保存' : dialog.kind === 'reset' ? '确认恢复' : '确认删除'}</button>
  </>}>
    <form id="menu-dialog" onSubmit={event => { event.preventDefault(); submit() }}>
      {dialog.kind === 'delete' ? <p>确定从团队导航中删除「{menuTitle(dialog.item)}」吗？</p> :
        dialog.kind === 'reset' ? <p>所有内置菜单将重新显示并启用，名称和顺序将恢复默认。所有自定义链接将被删除，确定恢复吗？</p> :
          <>
            <label className="field">菜单名称
              <input autoFocus required maxLength={menuLabelLimit} value={label} disabled={busy}
                placeholder="请输入菜单名称" onChange={event => rename(event.target.value)} />
            </label>
            {custom ? <>
              <label className="field">上级菜单
                <select value={parent} disabled={busy} onChange={event => move(event.target.value)}>
                  {menuRoots.map(root => <optgroup key={root} label={root}>
                    <option value={root}>{root}（一级菜单）</option>
                    {items.filter(item => rootOf(item, items) === root && group(item.key)).map(item =>
                      <option key={item.key} value={item.key}>
                        {ancestors(item, items).reverse().map(row => menuTitle(row) + ' / ')}
                        {menuTitle(item)}{item.key === '系统管理' ? '（仅管理员）' : ''}
                        {[item, ...ancestors(item, items)].some(row => row.hidden) ? '（已隐藏）' : ''}
                        {[item, ...ancestors(item, items)].some(row => row.disabled) ? '（已禁用）' : ''}
                      </option>)}
                  </optgroup>)}
                </select>
              </label>
              <label className="field">外部链接
                <input type="url" required value={url} maxLength={toolLimits.url} disabled={busy}
                  placeholder="https://" onChange={event => link(event.target.value)} />
              </label>
            </> : <div className="menu-original">默认名称：{original}
              {label !== original && <button type="button" className="link" disabled={busy}
                onClick={() => rename(original)}>恢复名称</button>}
            </div>}
          </>}
      {(error || invalid || stale) && <p className="menu-error" role="alert">
        {stale ? '菜单已更新，请关闭后重新打开。' : invalid || error}
      </p>}
    </form>
  </Modal>
}

export default function MenuManagement({ data, refresh, embedded }: {
  data: Workspace; refresh: () => Promise<void>; embedded?: boolean
}) {
  const items = menuEntries(data.menuCatalog)
  const rev = data.menuCatalog?.rev ?? 0
  const [busy, run] = useSubmission()
  const [dialog, setDialog] = useState<Dialog>()
  const [error, report] = useState('')
  const [tab, select] = useState(tabs[0])
  const [query, search] = useState('')
  const [state, filter] = useState('')
  const [folded, fold] = useState<string[]>([])
  const keyword = query.trim().toLowerCase()
  const filtering = !!(keyword || state)
  const full = items.filter(item => item.url).length >= maxMenuLinks
  const parentOf = (key: string) => items.find(item => item.key === key)
  const roots = menuRoots.filter(root => tab === tabs[0] || root === tab)
  const siblings = (parent: string) => items.filter(item => item.parent === parent)
  const groups = items.filter(item => roots.includes(rootOf(item, items)) && group(item.key))
  const expanded = groups.some(item => !folded.includes(item.key))
  function matches(item: MenuEntry) {
    const path = [item, ...ancestors(item, items)]
    if (state === 'hidden' || state === 'shown') {
      if ((state === 'hidden') !== path.some(row => row.hidden)) return false
    } else if (state && (state === 'disabled') !== path.some(row => row.disabled)) return false
    return [menuTitle(item), item.key, item.url].some(value => value?.toLowerCase().includes(keyword))
  }
  function tree(parent: string): MenuEntry[] {
    return siblings(parent).flatMap(item => {
      const children = group(item.key) && (filtering || !folded.includes(item.key)) ? tree(item.key) : []
      return matches(item) || children.length ? [item, ...children] : []
    })
  }
  const rows = roots.flatMap(tree)
  function reset() {
    search('')
    filter('')
  }
  function open(next?: Dialog) {
    report('')
    setDialog(next)
  }
  function save(action: MenuAction) {
    void run(async () => {
      report('')
      try {
        await request('changes', { kind: 'menu', actor: data.actor, rev: dialog?.rev ?? rev, ...action },
          AbortSignal.timeout(20000))
        if (action.action === 'save' || action.action === 'reset') {
          reset()
          if (action.action === 'reset') fold([])
          else if (action.parent) {
            const parent = action.parent
            const entry = parentOf(parent)
            const path = entry ? [entry, ...ancestors(entry, items)] : []
            fold(keys => keys.filter(key => !path.some(row => row.key === key)))
            if (tab !== tabs[0]) select(entry ? rootOf(entry, items) : parent)
          }
        }
        open()
      } catch (e) {
        report(e instanceof Error && e.name === 'Error' ? e.message : '暂时无法连接服务器，请稍后重试')
      }
      await refresh()
    })
  }
  const changed = items.length !== defaultMenus.length || items.some((item, i) =>
    item.key !== defaultMenus[i]?.key || item.label || item.hidden || item.disabled)
  return <section className="menu-management">
    <div className="heading">
      {!embedded && <h1>{menuManagement}</h1>}
      <span className="grow" />
      <button className="btn" disabled={busy || !changed} onClick={() => open({ kind: 'reset', rev })}>
        <History size={16} />恢复默认</button>
      <button className="btn primary" disabled={busy || full} title={full ? '自定义菜单数量已达上限' : undefined}
        onClick={() => open({ kind: 'edit', rev, parent: tab === tabs[0] ? menuRoots[0] : tab })}>
        <Plus size={16} />新增菜单</button>
    </div>
    <SelectionGroup className="tabs menu-tabs" role="tablist" aria-label="导航区域">
      {tabs.map((name, i) => {
        const Icon = tabIcons[i]
        return <button key={name} role="tab" aria-selected={tab === name} className={tab === name ? 'active' : ''}
          onClick={() => select(name)}><Icon size={16} />{name}
          <span aria-hidden>{i ? items.filter(item => rootOf(item, items) === name).length : items.length}</span>
        </button>
      })}
    </SelectionGroup>
    <SearchForm className="menu-toolbar" label="菜单筛选" onReset={reset} onRefresh={refresh} disabled={busy}
      extra={<button className="btn menu-fold" disabled={filtering}
        onClick={() => fold(expanded ? groups.map(item => item.key) : [])}>
        {expanded || filtering ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}
        {expanded || filtering ? '收起全部' : '展开全部'}</button>}>
      <SearchInput className="menu-search" value={query} onChange={search} aria-label="搜索菜单" placeholder="搜索菜单名称或链接" />
      <select className="btn" value={state} aria-label="菜单状态" onChange={e => filter(e.target.value)}>
        <option value="">全部状态</option><option value="shown">已显示</option><option value="hidden">已隐藏</option>
        <option value="enabled">已启用</option><option value="disabled">已禁用</option>
      </select>
    </SearchForm>
    {!dialog && error && <div className="menu-error" role="alert">{error}</div>}
    <div className="menu-list">
      <table aria-label="菜单列表">
        <thead><tr>
          <th>菜单名称</th><th>类型</th><th>所属区域</th><th>可见范围</th><th>隐藏</th><th>禁用</th><th>排序</th><th>操作</th>
        </tr></thead>
        <tbody>{rows.map(item => {
          const { key, parent, url } = item
          const Icon = menuIcon(item)
          const title = menuTitle(item)
          const fixed = fixedMenus.includes(key)
          const branch = group(key)
          const child = !menuRoots.includes(parent)
          const collapsed = !filtering && folded.includes(key)
          const peers = siblings(parent)
          const index = peers.indexOf(item)
          const hint = url || (item.label && '原名：' + menuTitle({ key, parent }))
          const parents = ancestors(item, items)
          const parentHidden = parents.some(row => row.hidden)
          const parentDisabled = parents.some(row => row.disabled)
          return <tr key={key} data-child={child} data-depth={parents.length} data-hidden={parentHidden || !!item.hidden}>
            <td><div className="menu-tree">
              {branch && <IconButton name={(collapsed ? '展开 ' : '收起 ') + title}
                icon={collapsed ? ChevronRight : ChevronDown} disabled={filtering} aria-expanded={!collapsed}
                onClick={() => fold(collapsed ? folded.filter(id => id !== key) : [...folded, key])} />}
              <Icon className="menu-symbol" size={17} />
              <div className="menu-label">
                <span className="truncate" title={title}>{title}</span>
                {hint && <small className="truncate" title={hint}>{hint}</small>}
              </div>
            </div></td>
            <td><span className={'menu-type ' + (url ? 'external' : branch ? 'branch' : '')}>
              {url ? '外链' : branch ? '目录' : '菜单'}
            </span></td>
            <td>{rootOf(item, items)}</td>
            <td>{access(item)}</td>
            <td>
              <button role="switch" aria-label={'隐藏 ' + title} aria-checked={parentHidden || !!item.hidden}
                className="menu-switch" disabled={busy || parentHidden}
                title={parentHidden ? '上级菜单已隐藏' : item.hidden ? '显示菜单' : '隐藏菜单'}
                onClick={() => save({ action: 'visibility', key, hidden: !item.hidden })} />
            </td>
            <td>
              <button role="switch" aria-label={'禁用 ' + title} aria-checked={parentDisabled || !!item.disabled}
                className="menu-switch menu-disable" disabled={busy || parentDisabled}
                title={parentDisabled ? '上级菜单已禁用' : item.disabled ? '启用菜单' : '禁用菜单'}
                onClick={() => save({ action: 'disable', key, disabled: !item.disabled })} />
            </td>
            <td><div className="menu-order">
              <IconButton icon={ArrowUp} name={'上移 ' + title} disabled={busy || !index || filtering}
                onClick={() => save({ action: 'move', key, direction: -1 })} />
              <IconButton icon={ArrowDown} name={'下移 ' + title} disabled={busy || index === peers.length - 1 || filtering}
                onClick={() => save({ action: 'move', key, direction: 1 })} />
            </div></td>
            <td><div className="menu-actions">
              {fixed ? <LockKeyhole size={15} aria-label="固定菜单" /> :
                <IconButton icon={Pencil} name={'编辑 ' + title} disabled={busy}
                  onClick={() => open({ kind: 'edit', rev, item, parent })} />}
              {branch && <IconButton icon={Plus} name={'在' + title + '下新增菜单'} disabled={busy || full}
                onClick={() => open({ kind: 'edit', rev, parent: key })} />}
              {url && <IconButton icon={Trash2} name={'删除 ' + title} disabled={busy}
                onClick={() => open({ kind: 'delete', item, rev })} />}
            </div></td>
          </tr>
        })}</tbody>
      </table>
      {!rows.length && <div role="status" className="empty"><FileSearch />未找到匹配的菜单
        <button className="link" onClick={reset}>清空筛选</button>
      </div>}
    </div>
    {dialog && <MenuDialog dialog={dialog} items={items} busy={busy} error={error} stale={dialog.rev !== rev}
      save={save} close={() => open()} />}
  </section>
}
