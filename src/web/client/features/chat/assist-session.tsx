import { useEffect, useRef, useState } from 'react'
import {
  Expand, LoaderCircle, MonitorPlay, MonitorUp, PanelTopClose, PanelTopOpen, Pause, PhoneOff, Play, ScreenShare, Shrink,
} from 'lucide-react'
import { IconButton, useLayer } from '../../ui/controls'
import { useAssistLink, type LinkProps } from './assist-link'
import { AssistQuality } from './assist-quality'
import { AssistStage } from './assist-stage'

function Elapsed({ start }: { start: number }) {
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.floor((now - start) / 1000))
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  return <time>{parts.map(n => String(n).padStart(2, '0')).join(':')}</time>
}

export function AssistSession(props: LinkProps) {
  const root = useRef<HTMLElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [expanded, expand] = useState(false)
  const [collapsed, collapse] = useState(false)
  useLayer(root, expanded, () => expand(false))
  const { controls, phase, started, paused, switching, peer, channel, revision } = useAssistLink(props, video)
  const sharing = !!props.stream
  const live = phase === 'live'
  const status = phase === 'reconnecting' ? '正在重新连接' : phase === 'waiting' ? '等待对方共享画面' :
    !live ? '正在连接对方' : paused ? '共享已暂停' : sharing ? '正在共享画面' : '正在查看共享画面'
  const Status = sharing ? MonitorUp : MonitorPlay
  const show = sharing || !!started
  return <section ref={root} className="assist-session" aria-label="实时远程协助" data-expanded={expanded}>
    <div className="assist-bar" data-active={live && !paused}>
      {live ? <Status size={18} /> : <LoaderCircle size={16} className="thread-spinner" />}
      <strong className="truncate" role="status">{status}</strong>
      {!!started && <Elapsed start={started} />}
      <span className="grow" />
      {!!started && peer && <AssistQuality peer={peer} sharing={sharing} revision={revision} paused={paused} />}
      {sharing && <>
        <IconButton name={paused ? '继续共享' : '暂停共享'} icon={paused ? Play : Pause}
          disabled={switching} onClick={() => controls.current?.pause()} />
        <IconButton name="切换共享画面" icon={ScreenShare} disabled={switching || !live}
          onClick={() => void controls.current?.replace()} />
      </>}
      {show && !expanded && <IconButton name={collapsed ? '展开共享画面' : '收起共享画面'}
        icon={collapsed ? PanelTopOpen : PanelTopClose} onClick={() => collapse(!collapsed)} />}
      {show && !collapsed && <IconButton name={expanded ? '缩小画面' : '放大画面'} icon={expanded ? Shrink : Expand}
        onClick={() => expand(!expanded)} />}
      <button className="assist-stop" aria-label="结束协助" title="结束协助" onClick={() => controls.current?.end()}>
        <PhoneOff size={15} /><span>结束协助</span>
      </button>
    </div>
    <AssistStage video={video} sharing={sharing} channel={channel} hidden={!show || collapsed}
      paused={paused} live={live} revision={revision} />
  </section>
}
