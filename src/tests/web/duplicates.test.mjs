import test from 'node:test'
import assert from 'node:assert/strict'
import {
  duplicateCandidates, duplicateMatches, profileSimilarity, titleProfile,
} from '../../web/client/features/issues/duplicates.mjs'

const score = (a, b) => profileSimilarity(titleProfile(a), titleProfile(b))

test('short candidates cannot hide an exact title behind a longer substring match', () => {
  const issues = ['!!!', '出', '导出失败后未提示', '导出失败'].map((title, id) => ({ id: id + 1, title }))
  const matches = duplicateMatches(titleProfile('导出失败'), duplicateCandidates(issues))
  assert.deepEqual(matches, [issues[3], issues[2]])
  assert.equal(score('导出失败', '导出失败后未提示'), 0.6)
})

test('both titles need three characters after removing whitespace and punctuation', () => {
  for (const short of ['', '   ', '！！。', '出', '导 出！', '𠮷字']) {
    assert.equal(score(short, short), 0)
    assert.equal(score(short, '导出失败'), 0)
    assert.equal(score('导出失败', short), 0)
  }
})

test('repeated bigrams only contribute their shared count in either direction', () => {
  assert.equal(score('aaaaaaa', 'baa'), 0.25)
  assert.equal(score('baa', 'aaaaaaa'), 0.25)
  assert.equal(score('aaaaaaa', 'aaaaaaa'), 1)
  const candidates = duplicateCandidates([{ id: 1, title: 'baa' }])
  assert.deepEqual(duplicateMatches(titleProfile('aaaaaaa'), candidates), [])
})

test('normalized equality outranks other titles with the same bigram counts', () => {
  const exact = { id: 1, title: 'AB-A CA！' }
  const reordered = { id: 2, title: 'acaba' }
  const candidates = duplicateCandidates([reordered, exact])
  assert.deepEqual(duplicateMatches(titleProfile('abaca'), candidates), [exact, reordered])
  assert.deepEqual(duplicateMatches(titleProfile('acaba'), candidates), [reordered, exact])
})

test('rank all qualifying titles by score then descending ID before taking three', () => {
  const issues = [
    { id: 9, title: '导出失败后未提示' },
    { id: 2, title: '导出失败了' },
    { id: 3, title: '导出失败后' },
    { id: 1, title: '导出失败' },
  ]
  for (const rows of [issues, issues.toReversed()]) {
    const matches = duplicateMatches(titleProfile('导出失败'), duplicateCandidates(rows))
    assert.deepEqual(matches.map((issue) => issue.id), [1, 3, 2])
  }
})
