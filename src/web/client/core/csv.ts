export function csvText(rows: (string | number)[][]) {
  return rows.map((row) => row.map((value) => {
    const cell = String(value)
    return '"' + (/^[\s=+@-]/.test(cell) ? "'" : '') + cell.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
}

export function downloadFile(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  downloadFile(name + '.csv', new Blob(['\ufeff', csvText(rows)], { type: 'text/csv;charset=utf-8;' }))
}
