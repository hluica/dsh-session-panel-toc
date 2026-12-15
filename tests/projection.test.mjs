import { test } from 'node:test'
import assert from 'node:assert/strict'

import { extractHeadings } from '../lib/headings.js'
import {
  TOC_PROJECTION_KEY,
  TOC_STATE_VERSION,
  applyTocEvent,
  initialTocState,
  parseTocState,
  parseTocView,
  tocView,
} from '../lib/toc-projection.js'

function assistantMessage({ seq = 1, turn = 1, step = 1, content = [], surfaceOp = 'append' } = {}) {
  return {
    type: 'assistant/message',
    seq,
    time: seq,
    surfaceOp,
    data: {
      turn,
      step,
      stream: [],
      message: { role: 'assistant', id: `m${seq}`, content },
    },
  }
}

function textEvent(seq, turn, step, text, options = {}) {
  return assistantMessage({
    seq, turn, step, surfaceOp: options.surfaceOp,
    content: [{ type: 'text', text }],
  })
}

const fold = (events) => events.reduce(
  (state, event) => applyTocEvent(state, event, extractHeadings),
  initialTocState(),
)

test('the projection identity is stable and unique', () => {
  assert.equal(TOC_PROJECTION_KEY, 'sessionPanelToc')
  assert.equal(TOC_STATE_VERSION, 1)
})

test('unrelated and replacement events return the same state reference', () => {
  const state = initialTocState()
  assert.equal(applyTocEvent(state, { type: 'turn/start', seq: 1, data: { turn: 1 } }, extractHeadings), state)
  const replacement = textEvent(2, 1, 1, '# Replacement', { surfaceOp: { op: 'replace', startSeq: 1, endSeq: 1 } })
  assert.equal(applyTocEvent(state, replacement, extractHeadings), state)
})

test('a reply collects headings from all of its non-empty text blocks', () => {
  const event = assistantMessage({
    seq: 7, turn: 2, step: 3,
    content: [
      { type: 'reasoning', text: '# reasoning only' },
      { type: 'text', text: '# One\n\n## Two' },
      { type: 'tool-call', id: 'c', name: 'tool', arguments: '{}' },
      { type: 'text', text: '   ' },
      { type: 'text', text: '## Three' },
    ],
  })
  const state = fold([event])
  const view = tocView(state)
  assert.deepEqual(view, {
    replies: [{
      reply: 1, seq: 7, turn: 2, step: 3,
      headings: [
        { depth: 1, text: 'One' },
        { depth: 2, text: 'Two' },
        { depth: 2, text: 'Three' },
      ],
    }],
  })
})

test('a text-bearing reply without headings still consumes its reply number', () => {
  const state = fold([
    textEvent(1, 1, 1, 'Plain answer without any headings'),
    textEvent(2, 1, 2, '## Only the second step has a heading'),
    textEvent(3, 2, 1, '### And the next turn'),
  ])
  assert.deepEqual(tocView(state).replies.map(reply => reply.reply), [2, 3])
  assert.deepEqual(state.replies.map(reply => reply.reply), [1, 2, 3])
  assert.equal(state.replies[0].headings.length, 0)
})

test('reasoning-only or tool-call-only messages do not consume a reply number', () => {
  const state = fold([
    assistantMessage({ seq: 1, content: [{ type: 'reasoning', text: 'thinking' }] }),
    assistantMessage({ seq: 2, content: [{ type: 'tool-call', id: 'c', name: 'tool', arguments: '{}' }] }),
    assistantMessage({ seq: 3, content: [{ type: 'text', text: '   \n\t ' }] }),
    textEvent(4, 1, 1, '# Real reply'),
  ])
  assert.deepEqual(tocView(state).replies.map(reply => reply.reply), [1])
  assert.equal(tocView(state).replies[0].seq, 4)
})

test('a later append message in the same step replaces its content but keeps the reply number', () => {
  const state = fold([
    textEvent(1, 1, 1, '# First version'),
    textEvent(2, 1, 2, '## Another step'),
    textEvent(3, 1, 1, '# Replaced version\n\n## New subsection'),
  ])
  const view = tocView(state)
  assert.deepEqual(view.replies.map(reply => reply.reply), [1, 2])
  assert.equal(view.replies[0].seq, 3)
  assert.deepEqual(view.replies[0].headings, [
    { depth: 1, text: 'Replaced version' },
    { depth: 2, text: 'New subsection' },
  ])
})

test('a replacement without text clears the visible headings of that step without renumbering', () => {
  const state = fold([
    textEvent(1, 1, 1, '# Gone'),
    textEvent(2, 1, 2, '## Stays'),
    assistantMessage({ seq: 3, turn: 1, step: 1, content: [{ type: 'reasoning', text: 'no text' }] }),
    textEvent(4, 1, 3, '### Third'),
  ])
  const view = tocView(state)
  assert.deepEqual(view.replies.map(reply => reply.reply), [2, 3])
  assert.equal(state.replies.length, 3)
  assert.deepEqual(state.replies[0].headings, [])
})

test('re-applying the same message returns the same state reference', () => {
  const event = textEvent(5, 1, 1, '# Same')
  const state = applyTocEvent(initialTocState(), event, extractHeadings)
  assert.equal(applyTocEvent(state, event, extractHeadings), state)
})

test('the state and view survive JSON serialization and their schemas', () => {
  const state = JSON.parse(JSON.stringify(fold([
    textEvent(1, 1, 1, '# A'),
    textEvent(2, 1, 2, '## B'),
  ])))
  assert.equal(parseTocState(state), state)
  const view = JSON.parse(JSON.stringify(tocView(state)))
  assert.equal(parseTocView(view), view)
})

test('state and view schemas reject malformed payloads', () => {
  assert.throws(() => parseTocState(null), /state must be an object/)
  assert.throws(() => parseTocState({ replies: [{ reply: 2, seq: 1, turn: 1, step: 1, headings: [] }] }), /contiguous/)
  assert.throws(() => parseTocState({
    replies: [{ reply: 1, seq: 1, turn: 1, step: 1, headings: [{ depth: 7, text: 'x' }] }],
  }), /depth/)
  assert.throws(() => parseTocView({ replies: [{ reply: 1, seq: 1, turn: 1, step: 1, headings: [] }] }), /at least one heading/)
  assert.deepEqual(parseTocView({ replies: [] }), { replies: [] })
})
