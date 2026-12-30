import { compileFunction } from 'node:vm'
import express from 'express'
import nodemailer from 'nodemailer'
import { routeDependencies } from './hot-package.mjs'

// Only publisher-signed server code reaches this loader. This is not a sandbox.
// Resolve host dependencies in memory, never relative to a writable upload directory.
function dependency(name) {
  if (name === 'express') return express
  if (name === 'nodemailer') return nodemailer
  if (routeDependencies.has(name)) return process.getBuiltinModule(name)
  throw Error('接口模块依赖不受支持')
}

export function loadRoutes(source, context) {
  const mod = { exports: {} }
  compileFunction(source, ['module', 'exports', 'require'], { filename: 'sibtrack-routes.cjs' })(mod, mod.exports, dependency)
  const router = express.Router()
  if (mod.exports.mountRoutes(router, context) !== undefined) throw Error('接口注册失败')
  for (const [method, path] of [['get', '/api/workspace'], ['get', '/api/sync'], ['post', '/api/changes']]) {
    if (!router.stack.some(({ route }) => route?.path === path && route.methods[method]))
      throw Error('缺少必要的业务接口')
  }
  return router
}
