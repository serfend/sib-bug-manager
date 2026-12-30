export function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((row) => row.map((value) => {
    const cell = String(value)
    return '"' + (/^[\s=+@-]/.test(cell) ? "'" : '') + cell.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
