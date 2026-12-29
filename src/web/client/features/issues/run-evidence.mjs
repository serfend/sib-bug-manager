// @ts-check
/** @import { Draft, Project, TestLink } from '../../../../shared/workspace-types.js' */
import { caseHistory, caseResults, defectLimit, linkedTest } from '../../../../shared/defect-fields.mjs'

/** @param {number} result */
export const isProblemResult = (result) => result === 3 || result === 4

/** @param {string} text @param {number} limit */
function clip(text, limit) {
  if (text.length <= limit) return text
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…'
}

// Share the remaining space between long entries, so even a late failure survives a long setup.
/** @param {string[]} lines @param {number} limit */
function fitLines(lines, limit) {
  const lengths = lines.map((line) => line.length).sort((a, b) => a - b)
  let space = limit - (lines.length - 1)
  for (const [i, length] of lengths.entries()) {
    const cap = Math.floor(space / (lines.length - i))
    if (length > cap) return lines.map((line) => clip(line, cap)).join('\n')
    space -= length
  }
  return lines.join('\n')
}

/** @param {Project} project @param {TestLink} [link] */
export function runEvidence(project, link) {
  if (!link?.caseId || !link.run || !Number.isSafeInteger(link.run) || link.run < 1) return
  const { plan, item } = linkedTest(project.testPlans ?? [], link)
  if (!plan || !item) return
  const run = caseHistory(item)[link.run - 1]
  if (!run || !isProblemResult(run.result)) return

  const { version, stepResults, result, executed, executor, legacy } = run
  // Actuals belong to the run. Only a matching, aligned snapshot can supply instructions and expectations.
  const source = !legacy && version != null && item.source?.version === version &&
    (!stepResults || item.source.steps.length === stepResults.length) ? item.source : undefined
  const steps = []
  const description = []
  if (source?.precondition) steps.push('前置条件：' + source.precondition)
  if (stepResults) {
    const last = stepResults.reduce((n, step, i) => isProblemResult(step.result) ? i : n, -1)
    for (const [i, step] of stepResults.entries()) {
      const planned = source?.steps[i]
      const problem = isProblemResult(step.result)
      const label = '步骤 ' + (i + 1)
      if (planned && i <= last && (problem || step.result === 1)) steps.push(label + '：' + planned.description)
      if (!problem) continue
      description.push(label + ' · ' + caseResults[step.result])
      if (planned?.expected) description.push('预期结果：' + planned.expected)
      if (step.actual.trim()) description.push('实际结果：' + step.actual.trim())
    }
  } else if (source) {
    // The plan specifies the path, not which steps were performed in an overall execution.
    steps.push('计划步骤：')
    for (const [i, step] of source.steps.entries()) {
      steps.push((i + 1) + '. ' + step.description)
      if (step.expected) steps.push('计划预期 ' + (i + 1) + '：' + step.expected)
    }
  }
  if (!description.length) description.push((legacy ? '旧版摘要：' : '执行结果：') + caseResults[result])
  const note = run.note?.trim()
  if (note && !stepResults?.some((s) => isProblemResult(s.result) && s.actual.trim() === note))
    description.push('执行备注：' + note)

  const title = ('【' + caseResults[result] + '】' + item.code + ' ' + item.title).replace(/\s+/gu, ' ').trim()
  return {
    link: { planId: plan.id, caseId: item.id, run: link.run },
    planName: plan.name, code: item.code, result, version, executed, executor, legacy,
    fields: {
      title: clip(title, project.defectProfile === 'gsx' ? 255 : 120),
      description: fitLines(description, 5000),
      ...(steps.length && { steps: fitLines(steps, defectLimit('steps')) }),
    },
  }
}

/** @param {Draft} draft @param {NonNullable<ReturnType<typeof runEvidence>>['fields']} fields */
export function evidenceAction(draft, fields) {
  /** @type {Partial<Draft>} */
  const clear = {}
  /** @type {Partial<Draft>} */
  const restore = {}
  for (const key of /** @type {const} */ (['title', 'description', 'steps'])) {
    if (!fields[key]) continue
    if (draft[key] === fields[key]) clear[key] = ''
    else if (!draft[key]) restore[key] = fields[key]
  }
  if (Object.keys(clear).length) return { clear: true, patch: clear }
  if (Object.keys(restore).length) return { clear: false, patch: restore }
}
