// @ts-check
import cleanData, { dataCsv, exampleLog } from './data-cleaner.mjs'

/** @param {ReturnType<typeof cleanData>} result @param {string} name @param {'current' | 'voltage'} [kind] */
export function csvFile(result, name, kind) {
  const base = name.replace(/\.[^.]*$/, '') || '测量数据'
  const suffix = kind === 'current' ? '电流' : kind === 'voltage' ? '电压' : '清洗'
  return new File(['\ufeff', dataCsv(result, kind)], base + '-' + suffix + '.csv', { type: 'text/csv;charset=utf-8' })
}

const template = cleanData(exampleLog)
export const csvTemplate = dataCsv(template)
export const jsonlTemplate = template.rows.map(({ time, current, voltage }) =>
  JSON.stringify({ time_s: time, current_mA: current, voltage_V: voltage })).join('\r\n')

/** @param {string} cleanerSource The static data-cleaner.mjs source, never the user's input. */
export function offlinePage(cleanerSource) {
  return `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SibTrack · 离线数据清洗</title>
<style>
  * { box-sizing: border-box }
  body { margin: 36px auto; max-width: 700px; padding: 0 16px; color: #192233; font: 14px/1.6 system-ui, sans-serif }
  h1 { font-size: 20px }
  p { color: #52627a }
  textarea { width: 100%; border: 1px solid #b9c4d5; border-radius: 6px; padding: 12px; margin: 14px 0; resize: vertical }
  div { display: flex; flex-wrap: wrap; gap: 10px; align-items: center }
  input { max-width: 100% }
  button, a { border: 1px solid #dce2eb; border-radius: 6px; background: white; color: #2d61ed; padding: 7px 12px; cursor: pointer; text-decoration: none }
  button:disabled { opacity: .5 }
  #convert { background: #2d61ed; color: white }
</style>
<main>
  <h1>SibTrack · 离线数据清洗</h1>
  <p>LOG / TXT / JSON / JSONL · UTF-8 · 5 MB 以内 · 未标注单位时按秒、mA、V 处理</p>
  <div>
    <input id="file" type="file" aria-label="原始数据文件" accept=".log,.txt,.json,.jsonl,.ndjson">
    <button id="example">载入示例</button>
  </div>
  <textarea id="source" rows="10" aria-label="原始数据" placeholder="t=0ms current=25mA voltage=3.31V" spellcheck="false"></textarea>
  <div>
    <button id="convert">清洗数据</button>
    <a id="save" hidden download="测量数据.csv">下载 CSV</a>
  </div>
  <p id="status" role="status"></p>
</main>
<script type="module">
${cleanerSource}
const byId = id => document.getElementById(id)
const file = byId('file'), source = byId('source'), save = byId('save'), status = byId('status')
function reset() {
  if (save.href) URL.revokeObjectURL(save.href)
  save.removeAttribute('href')
  save.hidden = true
  status.textContent = ''
}
function convert() {
  reset()
  try {
    const result = cleanData(source.value)
    save.href = URL.createObjectURL(new Blob(['\\ufeff', dataCsv(result)], { type: 'text/csv;charset=utf-8' }))
    save.hidden = false
    status.textContent = result.format + ' · 有效 ' + result.rows.length + ' 条 · 跳过 ' + result.skipped +
      ' 条 · 无效字段 ' + result.invalid + ' 个 · ' + (result.timed ? '时间 (s)' : '采样序号')
  } catch (error) {
    status.textContent = error.message
  }
}
source.oninput = () => { reset(); file.value = '' }
byId('convert').onclick = convert
byId('example').onclick = () => { file.value = ''; source.value = exampleLog; convert() }
file.onchange = async () => {
  const input = file.files[0]
  if (!input) return
  reset()
  const controls = [file, source, byId('example'), byId('convert')]
  controls.forEach(control => control.disabled = true)
  source.value = ''
  try {
    source.value = await readDataFile(input)
    convert()
  } catch (error) {
    status.textContent = error.message
  } finally {
    controls.forEach(control => control.disabled = false)
  }
}
</script>
</html>`
}
