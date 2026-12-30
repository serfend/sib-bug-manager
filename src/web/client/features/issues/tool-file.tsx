import { FileArchive, FileCog, FileSpreadsheet, FileText, Link2 } from 'lucide-react'

export const bytes = (size: number) => size >= 1048576 ? +(size / 1048576).toFixed(1) + ' MB'
  : size >= 1024 ? +(size / 1024).toFixed(1) + ' KB' : size + ' B'

export const toolKinds = {
  link: ['外部链接', Link2],
  app: ['应用程序', FileCog],
  archive: ['压缩包', FileArchive],
  sheet: ['表格', FileSpreadsheet],
  document: ['文档与数据', FileText],
} as const

export const fileKind = (name: string) => !name ? 'link' : /\.(zip|7z|rar)$/i.test(name) ? 'archive' : /\.(exe|msi)$/i.test(name)
  ? 'app' : /\.(csv|xlsx)$/i.test(name) ? 'sheet' : 'document'

export function FileMark({ name }: { name: string }) {
  const kind = fileKind(name)
  const Icon = toolKinds[kind][1]
  return <span className={'tool-mark kind-' + kind}><Icon size={19} aria-hidden="true" /></span>
}
