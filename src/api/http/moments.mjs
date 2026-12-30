import express from 'express'
import { inspect } from '../attachments/attachment-validation.mjs'
import { check } from '../workspace/workspace-rules.mjs'

function id(value, max = Number.MAX_SAFE_INTEGER) {
  check(typeof value === 'number' || typeof value === 'string', '编号或分页参数无效')
  const n = Number(value)
  check((typeof value === 'number' || String(n) === value) &&
    Number.isSafeInteger(n) && n > 0 && n <= max, '编号或分页参数无效')
  return n
}

function page({ before, limit }, size) {
  return { before: before === undefined ? Number.MAX_SAFE_INTEGER : id(before),
    limit: limit === undefined ? size : id(limit, 50) }
}

function content(text, max) {
  check(typeof text === 'string' && text.length <= max && text.isWellFormed() &&
    !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text), '内容不正确，最多 ' + max + ' 个字符')
  return text.trim()
}

function audience({ visibility, friends = [], departments = [], groups = [], root }) {
  check(['default', 'custom', 'team', 'private'].includes(visibility), '请选择可见范围')
  const valid = ids => Array.isArray(ids) && ids.every(n => Number.isSafeInteger(n) && n > 0) &&
    ids.length === new Set(ids).size
  check(Array.isArray(groups) && groups.length <= 100 && groups.every(id => typeof id === 'string' && id.length === 36) &&
    groups.length === new Set(groups).size, '请选择有效的联系人分组，最多 100 个')
  check(valid(friends) && valid(departments) && departments.length <= 500 &&
    (visibility === 'custom') === (friends.length + departments.length + groups.length > 0), '请选择有效的好友、部门或分组')
  check(root === undefined || (visibility === 'default' && Number.isSafeInteger(root) && root >= 0), '默认部门无效')
  return { visibility, friends, departments, groups, root }
}

async function publish({ text = '', images = [], visibility = 'default', ...fields }) {
  const scope = audience({ visibility, ...fields })
  const value = content(text, 2000)
  check(Array.isArray(images) && images.length <= 9, '最多添加 9 张图片')
  check(value || images.length, '请填写动态或添加图片')
  const files = []
  for (const image of images) {
    check(typeof image === 'string' && image.length > 0 && image.length <= 1024 * 1024, '单张图片不得超过 768 KB')
    const data = Buffer.from(image, 'base64')
    check(data.toString('base64') === image, '图片编码不正确')
    const { width, height } = await inspect('moment.jpg', data)
    check(width <= 2048 && height <= 2048, '图片最长边不能超过 2048 像素')
    files.push(data)
  }
  return { text: value, ...scope, images: files }
}

export function mountMoments(router, moments, notify) {
  const base = '/api/moments'
  function handle(action, parse = () => ({})) {
    return async (req, res) => {
      const writing = req.method === 'POST' || req.method === 'DELETE'
      if ((action === 'audience' || action === 'photos') && req.headers['x-sib-actor'] !== undefined)
        check(req.headers['x-sib-actor'] === String(req.sibActor.id), '请确认当前账号', 409)
      if (writing) {
        if (req.method === 'POST') check(req.is('application/json') && req.body && !Array.isArray(req.body), '请求格式不正确')
        const actor = req.sibActor.id
        check((req.body?.actor === undefined || req.body.actor === actor) &&
          (req.headers['x-sib-actor'] === String(actor) || req.body?.actor === actor), '请确认当前账号', 409)
      }
      const post = req.params.id === undefined ? undefined : id(req.params.id)
      // Dispatch only after commit. A hint never includes account IDs or post content.
      const audience = writing ? new Set() : undefined
      const result = await moments({ action, writing, audience, id: post, ...await parse(req) }, req)
      if (audience?.size) notify?.(audience, action === 'create')
        .catch(() => console.warn('SibTrack: 朋友圈提示发送失败，将由客户端刷新'))
      if (action === 'image') {
        res.set({ 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox" })
        return res.send(result)
      }
      res.json(result)
    }
  }
  router.get(base, handle('feed', ({ query }) => {
    const { author, q = '', interacted } = query
    check(interacted === undefined || interacted === '1' || interacted === '0')
    return { ...page(query, 15), author: author === undefined ? 0 : id(author, 2147483647),
      q: content(q, 100), interacted: interacted === '1' }
  }))
  // Only this endpoint accepts image bodies, and only after the session check.
  router.post(base, express.json({ limit: '10mb', inflate: false }), handle('create', req => publish(req.body)))
  router.get(base + '/notifications', handle('notifications', req => page(req.query, 20)))
  router.post(base + '/notifications/read', handle('read', ({ body }) => {
    check((body.id === undefined) !== (body.through === undefined), '请选择单条通知或已读范围')
    return body.id === undefined ? { through: id(body.through) } : { notice: id(body.id) }
  }))
  router.get(base + '/audience', handle('audience'))
  router.get(base + '/photos', handle('photos', req => ({ author: id(req.query.author, 2147483647) })))
  router.get(base + '/history-limit', handle('historyLimit'))
  router.post(base + '/history-limit', handle('saveHistoryLimit', ({ body: { visibleDays } }) => {
    check([3, 30, 180, 0].includes(visibleDays), '请选择朋友圈可见时间')
    return { visibleDays }
  }))
  router.get(base + '/:id', handle('detail'))
  router.get(base + '/:id/images/:index', handle('image', ({ params }) => {
    check(/^[0-8]$/.test(params.index), '图片编号无效')
    return { index: Number(params.index) }
  }))
  router.post(base + '/:id/visibility', handle('visibility', req => audience(req.body)))
  router.post(base + '/:id/like', handle('like', ({ body }) => {
    check(typeof body.liked === 'boolean', '点赞状态无效')
    return { liked: body.liked }
  }))
  router.post(base + '/:id/comments', handle('comment', ({ body }) => {
    const text = content(body.text, 500)
    check(text, '请填写评论')
    return { text, replyTo: body.replyTo === undefined ? undefined : id(body.replyTo) }
  }))
  router.delete(base + '/:id/comments/:comment', handle('uncomment', req => ({ comment: id(req.params.comment) })))
  router.delete(base + '/:id', handle('delete'))
}
