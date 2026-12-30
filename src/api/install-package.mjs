import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { check } from './workspace/workspace-rules.mjs'

// The browser's local digest is only a preview. Authenticate the actual stream
// against the publisher's signed manifest before extracting or running anything.
export async function receiveInstaller(stream, path, archive) {
  check(Number(stream.headers['content-length']) === archive.size, '完整包大小不符，请重新选择文件。', 422)
  const file = await open(path, 'wx', 0o600)
  const hash = createHash('sha256')
  let size = 0
  try {
    for await (const chunk of stream) {
      size += chunk.length
      check(size <= archive.size, '完整包大小不符。', 422)
      hash.update(chunk)
      await file.writeFile(chunk)
    }
  } finally {
    await file.close()
  }
  check(size === archive.size && hash.digest('hex') === archive.sha256, '完整包校验失败，请重新获取发布包。', 422)
}
