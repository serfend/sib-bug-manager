import { readDataFile, type defaultUnits } from './data-cleaner.mjs'
import { convertData } from './data-conversion.mjs'

type Request = { source: File | string; units: typeof defaultUnits }
export type Conversion = { data?: ReturnType<typeof convertData>; error?: string }

self.onmessage = async ({ data: { source, units } }: MessageEvent<Request>) => {
  try {
    const text = typeof source === 'string' ? source : await readDataFile(source)
    self.postMessage({ data: convertData(text, units) })
  } catch (err) {
    self.postMessage({
      error: err instanceof Error && !(err instanceof DOMException) ? err.message : '读取失败，请重新选择文件',
    })
  }
}
