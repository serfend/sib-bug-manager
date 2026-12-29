export function localOrigin(host, port) {
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return
  if (host === '::1' || host === '::') return 'http://[::1]:' + port
  if (host === 'localhost') return 'http://localhost:' + port
  if (host === '127.0.0.1' || host === '0.0.0.0') return 'http://127.0.0.1:' + port
}

export async function runningVersion(origin) {
  if (!origin) return
  const options = { signal: AbortSignal.timeout(2000), redirect: 'error' }
  async function get(path) {
    const response = await fetch(origin + path, options)
    if (response.ok) return response.json()
  }
  // An unused port, an unrelated service or a slow response is not a release failure.
  const health = await get('/api/health').catch(() => null)
  if (health?.service !== 'SibTrack' || health.protocol !== 1 || !health.teamOnly || !health.frontend) return
  const current = await get('/version.json').catch(() => null)
  const version = current?.baseVersion ?? current?.version
  if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) return version
}
