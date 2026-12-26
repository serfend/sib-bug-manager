/// <reference types="vite/client" />
import { httpOrigin } from '../../../shared/http.mjs'

declare global {
  interface Window {
    SIB_CONFIG?: { apiHost?: string }
  }
}

function configuredOrigin(): string {
  try {
    const host = window.SIB_CONFIG?.apiHost?.trim() || import.meta.env.VITE_API_HOST?.trim()
    return host ? httpOrigin(host) : location.origin
  } catch (error) {
    document.getElementById('root')!.textContent = '后端地址无效，请检查 config.js 或 VITE_API_HOST。'
    throw error
  }
}

const origin = configuredOrigin()
export const apiPath = (path: string) => origin + '/team/api/' + path
export const apiFetch = (path: string, options?: RequestInit) =>
  fetch(apiPath(path), { ...options, credentials: 'include' })

// Keep existing preferences for same-origin installations.
export const storageKey = (key: string) => (origin === location.origin ? key : origin + ':' + key)
