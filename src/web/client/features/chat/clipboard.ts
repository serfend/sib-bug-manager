export async function copyChatText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  // Intranet HTTP deployments do not have access to the Clipboard API.
  const field = document.createElement('textarea')
  field.style.cssText = 'position:fixed;inset:0;opacity:0;pointer-events:none'
  field.value = text
  field.readOnly = true
  document.body.append(field)
  try {
    field.select()
    if (!document.execCommand('copy')) throw Error()
  } finally {
    field.remove()
  }
}
