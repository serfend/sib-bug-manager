import { lazy, Suspense } from 'react'
import { CalendarCog, CalendarDays, FilePenLine, Headset, Network, Route, SlidersHorizontal } from 'lucide-react'
import {
  Activity, Aperture, BookOpen, BookOpenText, Bot, BriefcaseBusiness, Bug, Building2, ChartNoAxesCombined, ChartPie, ClipboardCheck,
  Database, ExternalLink, FolderCog, FolderTree, GitPullRequest, Layers, LayoutDashboard, ListChecks, ListTodo, Map as ProjectMap,
  Mailbox, MessagesSquare, PackageOpen, PanelsTopLeft, ScrollText, Settings, ShieldCheck, Timer, UserRoundCog,
  UsersRound, Workflow, Wrench, ServerCog, type LucideIcon,
} from 'lucide-react'
import type { MenuEntry } from '../../../../shared/workspace-types'
import { toolLinkError } from '../../../../shared/team-tools.mjs'
import type { Workspace } from '../../core/workspace'
import { ChunkSkeleton } from '../../ui/chunk-skeleton'

const icons: Record<string, LucideIcon> = {
  我的工作台: ListTodo, 日历: CalendarDays, 项目架构: ProjectMap, 朋友圈: Aperture, 团队工具: Wrench, 业务管理: BriefcaseBusiness, 项目关系: FolderTree,
  用户管理: UserRoundCog, 部门管理: Building2, 权限管理: ShieldCheck, 业务配置: Database, 系统管理: Settings, 菜单管理: PanelsTopLeft,
  工具管理: Wrench, 系统邮箱: Mailbox, 系统更新: PackageOpen, 运维管理: Activity, 系统日志: ScrollText,
  系统配置: SlidersHorizontal, 日历配置: CalendarCog, 模型设置: Bot, 知识库: BookOpenText, 远程中继: ServerCog,
  项目概览: LayoutDashboard, 即时沟通: MessagesSquare, 缺陷跟踪: Workflow, 缺陷管理: Bug, 转接预设: Route,
  缺陷来源: Network, 设计变更管理: FilePenLine, 客诉管理: Headset,
  测试验证: ClipboardCheck, 测试计划: ScrollText, 测试评审: ListChecks, 用例库: BookOpen, 基线评审: GitPullRequest,
  质量分析: ChartNoAxesCombined, 版本管理: Layers, 统计分析: ChartPie, 响应效率: Timer,
  项目管理: FolderCog, 团队成员: UsersRound, 项目设置: Settings,
}
export const menuIcon = (item: MenuEntry) => icons[item.key] ?? ExternalLink

const TurnPage = lazy(() => import('./turn-settings').catch(() => ({
  default: () => <div className="empty" role="alert">远程中继加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function TurnSettings(props: { actor: number; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="远程中继" embedded={props.embedded} />}>
    <TurnPage {...props} />
  </Suspense>
}

const ModelPage = lazy(() => import('../knowledge/model-settings').catch(() => ({
  default: () => <div className="empty" role="alert">模型设置加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function ModelSettings(props: { actor: number; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="模型设置" embedded={props.embedded} />}>
    <ModelPage {...props} />
  </Suspense>
}

const HolidayPage = lazy(() => import('../calendar/settings').catch(() => ({
  default: () => <div className="empty" role="alert">日历配置加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function CalendarSettings(props: { actor: number; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="日历配置" embedded={props.embedded} />}>
    <HolidayPage {...props} />
  </Suspense>
}
export function openMenuLink(url: string) {
  if (!toolLinkError(url)) window.open(url, 'sib-team-tool', 'noopener,noreferrer')
}

const MenuPage = lazy(() => import('./menu-management').catch(() => ({
  default: () => <div className="empty" role="alert">
    菜单管理加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function MenuManagement(props: { data: Workspace; refresh: () => Promise<void>; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="菜单管理" embedded={props.embedded} />}>
    <MenuPage {...props} />
  </Suspense>
}

const Monitor = lazy(() => import('./operations').catch(() => ({
  default: () => <div className="empty" role="alert">
    运维管理加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function Operations({ actor, embedded }: { actor: number; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="运维管理" layout="report" embedded={embedded} />}>
    <Monitor actor={actor} embedded={embedded} />
  </Suspense>
}

const LogPage = lazy(() => import('./system-logs').catch(() => ({
  default: () => <div className="empty" role="alert">
    系统日志加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function SystemLogs({ data, embedded }: { data: Workspace; embedded?: boolean }) {
  return <Suspense fallback={<ChunkSkeleton label="系统日志" embedded={embedded} />}>
    <LogPage data={data} embedded={embedded} />
  </Suspense>
}
