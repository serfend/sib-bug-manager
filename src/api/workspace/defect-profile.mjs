// @ts-check
/** @import { DefectKey, Issue } from '../../shared/workspace-types.js' */
import {
  dateError, defectKeys, defectLimit, defectOptionsFor, gsxError, gsxFields, isDateField, validDate,
} from '../../shared/defect-fields.mjs'
import { environmentsFor } from '../../shared/workspace.mjs'
import { validTransferDepartment } from '../../shared/transfer-presets.mjs'

/**
 * @param {DefectKey | 'department' | 'affiliation'} field
 * @param {unknown} value
 * @param {Issue['defectProfile']} profile
 * @returns {value is string}
 */
export function validDefectText(field, value, profile) {
  if (typeof value !== 'string' || value.length > defectLimit(field)) return false
  if (field === 'department' || field === 'affiliation') {
    return profile === 'gsx' && !/[\r\n\u0085\u2028\u2029]/u.test(value)
  }
  const text = value.trim()
  const choices = defectOptionsFor(profile)[field]
  return !text || ((!choices || choices.includes(text)) && (!isDateField(field) || validDate(text)))
}

// Historical assignees can have left the project. Never reassign them during import.
/** @param {Issue} issue @param {Issue['defectProfile']} profile */
export function validStoredProfile(issue, profile) {
  if (issue.defectProfile !== profile) return false
  if (issue.transferDepartment !== undefined &&
      (profile || !issue.owner || !validTransferDepartment(issue.transferDepartment))) return false
  if (profile === undefined) return !Object.keys(gsxFields).some((key) => Object.hasOwn(issue, key))
  if (profile !== 'gsx' || gsxError(issue) || issue.title.length > 255 || issue.description.length > 5000 ||
      !Number.isInteger(issue.environment) || !environmentsFor(profile)[issue.environment]) return false
  for (const key of /** @type {const} */ ([...defectKeys, 'department', 'affiliation'])) {
    if (issue[key] !== undefined && !validDefectText(key, issue[key], profile)) return false
  }
  return !dateError(issue)
}
