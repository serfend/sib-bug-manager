const port = process.env.SIB_TEST_API_PORT ?? '18424'
if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw Error('Invalid SIB_TEST_API_PORT')
export const apiHost = 'http://127.0.0.1:' + port
export const webHost = 'http://127.0.0.1:18427'
