import { readMeasurement } from './measurement-data.mjs'

self.onmessage = async ({ data }: MessageEvent<File>) => {
  try {
    const table = await readMeasurement(data)
    self.postMessage({ table }, { transfer: table.columns.map((col) => col.values.buffer) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : '文件解析失败，请检查数据格式' })
  }
}
