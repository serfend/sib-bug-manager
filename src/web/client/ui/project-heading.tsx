import { useApp } from '../core/workspace'

export function ProjectHeading({ label }: { label: '项目总览' | '缺陷管理' }) {
  const { project } = useApp()
  const suffix = `· ${project.name}`
  return (
    <h1 className="project-heading truncate" title={`${label} ${suffix}`}>
      {label} <span>{suffix}</span>
    </h1>
  )
}
