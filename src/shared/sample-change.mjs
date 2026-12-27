// @ts-check
/** @import { SampleChange } from './workspace-types.js' */

export const sampleContentLimit = 2000
/** @satisfies {Record<NonNullable<SampleChange['verification']>, string>} */
export const verificationLabels = { inVivo: '体内', inVitro: '体外', both: '体内和体外' }

/** @param {SampleChange | undefined} sample */
export function sampleChangeValues(sample) {
  return {
    changed: sample?.changed === undefined ? '未注明' : sample.changed ? '是' : '否',
    content: sample?.changed ? sample.content : '',
    verification: sample?.verification ? verificationLabels[sample.verification] : '未注明',
  }
}

/** @param {SampleChange | undefined} a @param {SampleChange | undefined} b */
export function sameSampleChange(a, b) {
  return a?.changed === b?.changed && a?.content === b?.content && a?.verification === b?.verification
}
