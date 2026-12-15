import { test } from 'node:test'
import assert from 'node:assert/strict'

import { extractHeadings } from '../lib/headings.js'

test('extracts ATX headings in source order with their levels', () => {
  const headings = extractHeadings('# One\n\n## Two\n\n### Three\n\n###### Six\n')
  assert.deepEqual(headings, [
    { depth: 1, text: 'One' },
    { depth: 2, text: 'Two' },
    { depth: 3, text: 'Three' },
    { depth: 6, text: 'Six' },
  ])
})

test('ignores # lines in fenced and indented code', () => {
  const markdown = [
    '# Real',
    '',
    '```md',
    '# fenced backticks',
    '```',
    '',
    '~~~',
    '## fenced tildes',
    '~~~',
    '',
    '    # indented code',
    '',
    '## Also real',
  ].join('\n')
  assert.deepEqual(extractHeadings(markdown), [
    { depth: 1, text: 'Real' },
    { depth: 2, text: 'Also real' },
  ])
})

test('a longer closing fence closes, a shorter one does not', () => {
  const markdown = '````\n# inside\n```\n# still inside\n````\n# outside\n'
  assert.deepEqual(extractHeadings(markdown), [{ depth: 1, text: 'outside' }])
})

test('flattens inline Markdown in heading text', () => {
  const headings = extractHeadings('## **Bold** and *em* with `code`, [a link](https://example.test) and ![alt text](x.png)\n')
  assert.deepEqual(headings, [{ depth: 2, text: 'Bold and em with code, a link and alt text' }])
})

test('honours closing hashes, escapes and literal hashes', () => {
  const markdown = [
    '## Closed ##',
    '',
    '# A \\# B',
    '',
    '### C#',
  ].join('\n')
  assert.deepEqual(extractHeadings(markdown), [
    { depth: 2, text: 'Closed' },
    { depth: 1, text: 'A # B' },
    { depth: 3, text: 'C#' },
  ])
})

test('does not treat hashtags, seven hashes or missing space as headings', () => {
  assert.deepEqual(extractHeadings('#hashtag\n\n####### seven\n\n#missingspace\n'), [])
})

test('supports Setext headings', () => {
  const headings = extractHeadings('Title\n=====\n\nSubtitle\n--------\n\nText\n---\n')
  assert.deepEqual(headings, [
    { depth: 1, text: 'Title' },
    { depth: 2, text: 'Subtitle' },
    { depth: 2, text: 'Text' },
  ])
})

test('counts headings inside blockquotes and list items', () => {
  const markdown = '> ## Quoted\n\n- ### In a list\n  - #### Nested\n'
  assert.deepEqual(extractHeadings(markdown), [
    { depth: 2, text: 'Quoted' },
    { depth: 3, text: 'In a list' },
    { depth: 4, text: 'Nested' },
  ])
})

test('keeps an empty heading so the reply still owns the slot', () => {
  assert.deepEqual(extractHeadings('#\n'), [{ depth: 1, text: '' }])
})

test('normalizes whitespace and CRLF line endings', () => {
  const headings = extractHeadings('#   Many    spaces\t\r\n\r\n## Next\r\n')
  assert.deepEqual(headings, [
    { depth: 1, text: 'Many spaces' },
    { depth: 2, text: 'Next' },
  ])
})

test('non-string or empty input yields no headings', () => {
  assert.deepEqual(extractHeadings(''), [])
  assert.deepEqual(extractHeadings(undefined), [])
  assert.deepEqual(extractHeadings(42), [])
})
