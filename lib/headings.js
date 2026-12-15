/**
 * Markdown heading extraction for model replies.
 *
 * `marked` is used as a real CommonMark/GFM block parser, so headings inside
 * blockquotes and list items count, Setext headings count, and `#` lines in
 * fenced or indented code do not. The visible heading text is flattened from
 * the parser's inline tokens (links keep their text, images their alt text,
 * emphasis/code wrappers disappear); it never contains the raw Markdown
 * markup.
 *
 * @module lib/headings
 */
import { Marked } from 'marked'

/** Dedicated parser state, so no other consumer can mutate our options. */
const parser = new Marked({ gfm: true, breaks: false })

/**
 * Flatten inline Markdown tokens to the text a reader sees.
 * @param {readonly unknown[] | undefined} tokens - marked inline tokens.
 * @returns {string} the flattened inline text.
 */
function inlineText(tokens) {
  if (!Array.isArray(tokens)) return ''
  let text = ''
  for (const token of tokens) {
    if (token === null || typeof token !== 'object') continue
    if (Array.isArray(token.tokens) && token.tokens.length > 0) {
      text += inlineText(token.tokens)
      continue
    }
    switch (token.type) {
      case 'br':
        text += ' '
        break
      case 'image':
        // Alt text is the only text an image contributes to a heading.
        text += typeof token.text === 'string' ? inlineText(token.tokens) || token.text : ''
        break
      default:
        if (typeof token.text === 'string') text += token.text
    }
  }
  return text
}

/**
 * Recursively collect block-level heading tokens in document order.
 * @param {readonly unknown[]} tokens - a marked block token list.
 * @param {{ depth: number; text: string }[]} out - collected headings.
 * @returns {void}
 */
function visit(tokens, out) {
  for (const token of tokens) {
    if (token === null || typeof token !== 'object') continue
    if (token.type === 'heading') {
      const depth = token.depth
      if (typeof depth === 'number' && depth >= 1 && depth <= 6) {
        const text = inlineText(token.tokens).replace(/\s+/gu, ' ').trim()
        out.push({ depth, text })
      }
      continue
    }
    // Blockquote has block `tokens`; list items hold their block tokens under
    // `items[].tokens`. Inline containers (paragraph, strong, link…) have no
    // block headings beneath them, so scanning their tokens is harmless.
    if (Array.isArray(token.items)) {
      for (const item of token.items) {
        if (item !== null && typeof item === 'object' && Array.isArray(item.tokens)) visit(item.tokens, out)
      }
    }
    if (Array.isArray(token.tokens)) visit(token.tokens, out)
  }
}

/**
 * Extract every Markdown heading from one text block, in source order.
 *
 * An unparseable text block yields no headings rather than throwing: the
 * session projection folds committed events, and one malformed reply must not
 * stop the projection for the rest of the Session.
 *
 * @param {unknown} markdown - Markdown source text of one `text` content block.
 * @returns {{ depth: number; text: string }[]} headings in source order.
 */
export function extractHeadings(markdown) {
  if (typeof markdown !== 'string' || markdown === '') return []
  try {
    const tokens = parser.lexer(markdown)
    const out = []
    visit(tokens, out)
    return out
  } catch {
    return []
  }
}
