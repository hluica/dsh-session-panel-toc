/**
 * Host half of dsh-session-panel-toc.
 *
 * Registers the `sessionPanelToc` Session projection: a pure fold over the
 * complete committed Session log that extracts Markdown headings from each
 * append-origin assistant reply and publishes them to the Client through
 * `wire.view`. The Client half renders them inside the Session panel.
 *
 * @module @local/dsh-session-panel-toc
 */
import { extractHeadings } from './lib/headings.js'
import {
  TOC_PROJECTION_KEY,
  TOC_STATE_VERSION,
  applyTocEvent,
  initialTocState,
  parseTocState,
  parseTocView,
  tocView,
} from './lib/toc-projection.js'

/** Stable Loader identity; equals the bundle patch id and the entry id. */
export const ENTRY_ID = 'dsh-session-panel-toc'

/** Cordis plugin name used in diagnostics. */
export const name = 'dsh-session-panel-toc'

/** Services required before the plugin body runs. */
export const inject = ['sessionProjections']

/**
 * Register the table-of-contents projection on the current plugin fiber.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @returns {Promise<void>} resolves once registration has finished.
 */
export async function apply(ctx) {
  await ctx.sessionProjections.register({
    key: TOC_PROJECTION_KEY,
    stateVersion: TOC_STATE_VERSION,
    stateSchema: { parse: parseTocState },
    init: () => initialTocState(),
    apply: (state, event) => applyTocEvent(state, event, extractHeadings),
    wire: {
      viewSchema: { parse: parseTocView },
      view: tocView,
      // The full table of contents belongs to the open Session only, not to
      // every row of the Session list summary.
      summary: false,
    },
  })
}
