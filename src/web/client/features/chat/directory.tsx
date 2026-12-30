import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis, FolderPlus, Pencil, Trash2, UsersRound } from 'lucide-react'
import type { ContactGroup } from '../../../../shared/chat-types'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { ContactTree, useContacts } from './contact-tree'
import { useDirectoryQuery } from './chat-view'
import { Contacts, groupLimit, PeopleDialog, SearchField, type Picker } from './people'

type Edit = Extract<Picker, { kind: 'contacts' }>

export function Directory({ org, enabled, direct, create, refresh }: {
  org: boolean; enabled: number[]; direct?: (id: number) => Promise<void>
  create: (picker: Picker) => void; refresh: () => void
}) {
  const { members, user, toast } = useApp()
  const directory = useContacts(true)
  const [query, search] = useDirectoryQuery(org ? 'org' : 'contacts')
  const [editing, edit] = useState<Edit>()
  const [removing, remove] = useState<{ group: ContactGroup; rev: number }>()
  const [busy, wait] = useState(false)
  const active = new Set(enabled)
  const people = members.filter(member => member.id !== user.id && active.has(member.id))
  function open(group?: ContactGroup) {
    if (directory.data) edit({ kind: 'contacts', group, rev: directory.data.rev })
  }
  async function confirm() {
    if (!removing || busy) return
    wait(true)
    try {
      await directory.change(removing.rev, { kind: 'delete', id: removing.group.id })
    } catch (e) {
      toast((e as Error).message)
    } finally {
      wait(false)
      remove(undefined)
    }
  }
  function actions(list: Member[], name: string, group?: ContactGroup) {
    if (!direct || !directory.data) return
    const { rev } = directory.data
    const start = () => create({ kind: 'group', name: group || org ? name : '', members: list.map(m => m.id) })
    if (!group) return list.length > 0 && list.length < groupLimit &&
      <IconButton icon={UsersRound} name={'从' + name + '创建群聊'} onClick={start} />
    return <Popup name={name + '的分组设置'} tip="分组设置" className="icon-btn"
      trigger={<Ellipsis size={16} />} wide={148} align="right">
      {close => <>
        <MenuItem onClick={() => { close(); open(group) }}><Pencil size={16} />编辑分组</MenuItem>
        {list.length < groupLimit && <MenuItem onClick={() => { close(); start() }}>
          <UsersRound size={16} />创建群聊
        </MenuItem>}
        <MenuItem onClick={() => { close(); remove({ group, rev }) }}><Trash2 size={16} />删除分组</MenuItem>
      </>}
    </Popup>
  }
  return <>
    <SearchForm className="chat-filters compact" label="联系人筛选" onReset={() => search('')}
      onRefresh={() => { refresh(); directory.refresh() }}>
      <SearchField label={org ? '搜索部门或成员' : '搜索分组或成员'}
        placeholder={org ? '部门、姓名或账号' : '分组、姓名或账号'} value={query} change={search} />
    </SearchForm>
    <div className="chat-directory-title">
      <span>{org ? '项目成员' : '联系人分组'}</span>
      {org || !direct ? <small>{people.length} 人</small> :
        <button className="link" disabled={!directory.data} onClick={() => open()}><FolderPlus size={15} />新建分组</button>}
    </div>
    <div className="chat-inbox-list">
      <ContactTree directory={directory} org={org} people={people} term={query.trim().toLowerCase()}
        actions={actions} render={list => <Contacts people={list} direct={direct} />} />
    </div>
    {editing && direct && <PeopleDialog enabled={enabled} picker={editing} close={() => edit(undefined)}
      submit={async (ids, name = '') => {
        await directory.change(editing.rev, { kind: 'save', id: editing.group?.id, name, members: ids })
        search('')
      }} />}
    {removing && direct && createPortal(<Modal small title="删除联系人分组" close={() => !busy && remove(undefined)}
      footer={<>
        <button className="btn" disabled={busy} onClick={() => remove(undefined)}>取消</button>
        <button className="btn danger" disabled={busy} onClick={confirm}>确认删除</button>
      </>}>
      <p style={{ overflowWrap: 'anywhere' }}>删除“{removing.group.name}”？联系人和已有会话将保留。</p>
    </Modal>, document.body)}
  </>
}
