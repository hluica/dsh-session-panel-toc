/**
 * Pure fold and runtime schemas for the `sessionPanelToc` Session projection.
 *
 * The fold mirrors what Chat shows: only append-origin `assistant/message`
 * events count, one reply slot per step, and a later append message in the same
 * step replaces that step's content without changing its reply number. The
 * wire view drops replies that contain no heading.
 *
 * The schemas are the runtime `{ parse(value) }` shape the projection registry
 * calls: the state schema validates cached state before it seeds a fold, and
 * the view schema validates every payload sent to the Client.
 *
 * @module lib/toc-projection
 */

/** DSH Session projection key carrying the table of contents. */
export const TOC_PROJECTION_KEY = 'sessionPanelToc'

/** Bump when the persisted state shape or fold meaning changes. */
export const TOC_STATE_VERSION = 1

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Validate one heading array.
 * @param {unknown} value - candidate headings.
 * @param {string} where - error prefix.
 * @returns {{ depth: number; text: string }[]} the validated array.
 */
function checkHeadings(value, where) {
  if (!Array.isArray(value)) throw new Error(`${where}: headings must be an array`)
  for (const heading of value) {
    if (!isRecord(heading)) throw new Error(`${where}: heading must be an object`)
    const { depth, text } = heading
    if (!Number.isInteger(depth) || depth < 1 || depth > 6) {
      throw new Error(`${where}: heading depth must be an integer from 1 to 6`)
    }
    if (typeof text !== 'string') throw new Error(`${where}: heading text must be a string`)
  }
  return value
}

/**
 * @param {unknown} value - candidate reply.
 * @param {string} where - error prefix.
 * @param {{ requireNonEmpty?: boolean }} [options]
 * @returns {Record<string, unknown>} the validated reply.
 */
function checkReply(value, where, options = {}) {
  if (!isRecord(value)) throw new Error(`${where}: reply must be an object`)
  const { reply, seq, turn, step, headings } = value
  if (!Number.isInteger(reply) || reply < 1) throw new Error(`${where}: reply must be a positive integer`)
  if (!Number.isInteger(seq) || seq < 0) throw new Error(`${where}: seq must be a non-negative integer`)
  if (!Number.isInteger(turn) || turn < 0) throw new Error(`${where}: turn must be a non-negative integer`)
  if (!Number.isInteger(step) || step < 0) throw new Error(`${where}: step must be a non-negative integer`)
  const checked = checkHeadings(headings, where)
  if (options.requireNonEmpty === true && checked.length === 0) {
    throw new Error(`${where}: a published reply must contain at least one heading`)
  }
  return value
}

/**
 * Validate a persisted fold state.
 * @param {unknown} value - decoded state.
 * @returns {{ replies: unknown[] }} the same state when valid.
 */
export function parseTocState(value) {
  if (!isRecord(value) || !Array.isArray(value.replies)) {
    throw new Error('dsh-session-panel-toc: state must be an object with a replies array')
  }
  for (const [index, reply] of value.replies.entries()) {
    const checked = checkReply(reply, `dsh-session-panel-toc: state.replies[${index}]`)
    if (checked.reply !== index + 1) {
      throw new Error('dsh-session-panel-toc: state.replies must carry contiguous reply numbers')
    }
  }
  return value
}

/**
 * Validate one client-visible payload.
 * @param {unknown} value - decoded view.
 * @returns {{ replies: unknown[] }} the same view when valid.
 */
export function parseTocView(value) {
  if (!isRecord(value) || !Array.isArray(value.replies)) {
    throw new Error('dsh-session-panel-toc: view must be an object with a replies array')
  }
  let previous = 0
  for (const [index, reply] of value.replies.entries()) {
    const checked = checkReply(reply, `dsh-session-panel-toc: view.replies[${index}]`, { requireNonEmpty: true })
    if (checked.reply <= previous) {
      throw new Error('dsh-session-panel-toc: view reply numbers must be strictly increasing')
    }
    previous = checked.reply
  }
  return value
}

/**
 * State for an empty Session log.
 * @returns {{ replies: [] }} the initial state.
 */
export function initialTocState() {
  return { replies: [] }
}

/**
 * Whether two heading lists carry the same displayed values.
 * @param {readonly { depth: number; text: string }[]} a
 * @param {readonly { depth: number; text: string }[]} b
 * @returns {boolean}
 */
function sameHeadings(a, b) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index].depth !== b[index].depth || a[index].text !== b[index].text) return false
  }
  return true
}

/**
 * Fold one committed Session event into the state.
 *
 * Unrelated events return the same state reference. Only append-origin
 * `assistant/message` events participate: replacement copies are model-only
 * history and never enter the human transcript.
 *
 * @param {{ replies: { reply: number; seq: number; turn: number; step: number; headings: { depth: number; text: string }[] }[] }} state
 * @param {unknown} event - committed Session event.
 * @param {(markdown: string) => { depth: number; text: string }[]} extractHeadings - Markdown heading extractor.
 * @returns {typeof state} the next state, or the same reference for an ignored event.
 */
export function applyTocEvent(state, event, extractHeadings) {
  if (!isRecord(event) || event.type !== 'assistant/message' || event.surfaceOp !== 'append') return state
  const data = event.data
  if (!isRecord(data) || !isRecord(data.message) || !Array.isArray(data.message.content)) return state
  const { turn, step } = data
  if (!Number.isInteger(turn) || turn < 0 || !Number.isInteger(step) || step < 0) return state
  if (!Number.isInteger(event.seq) || event.seq < 0) return state

  const texts = []
  for (const block of data.message.content) {
    if (isRecord(block) && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
      texts.push(block.text)
    }
  }

  const index = state.replies.findIndex(reply => reply.turn === turn && reply.step === step)
  const previous = index === -1 ? undefined : state.replies[index]

  if (texts.length === 0) {
    // The step's latest append message shows no text (for example a reasoning-
    // only replacement). Its reply number stays reserved, but its headings go.
    if (previous === undefined || previous.headings.length === 0) return state
    const replies = state.replies.slice()
    replies[index] = { reply: previous.reply, seq: event.seq, turn, step, headings: [] }
    return { replies }
  }

  const headings = []
  for (const text of texts) {
    for (const heading of extractHeadings(text)) headings.push({ depth: heading.depth, text: heading.text })
  }

  if (previous !== undefined && previous.seq === event.seq && sameHeadings(previous.headings, headings)) return state

  const entry = {
    reply: previous === undefined ? state.replies.length + 1 : previous.reply,
    seq: event.seq,
    turn,
    step,
    headings,
  }
  const replies = state.replies.slice()
  if (previous === undefined) replies.push(entry)
  else replies[index] = entry
  return { replies }
}

/**
 * Build the client-visible payload: only replies with at least one heading.
 * Reply numbers stay the Session-wide ordinals assigned while folding.
 * @param {{ replies: { reply: number; seq: number; turn: number; step: number; headings: { depth: number; text: string }[] }[] }} state
 * @returns {{ replies: { reply: number; seq: number; turn: number; step: number; headings: { depth: number; text: string }[] }[] }}
 */
export function tocView(state) {
  return { replies: state.replies.filter(reply => reply.headings.length > 0) }
}
