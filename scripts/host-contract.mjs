/**
 * Host-half contract probe for dsh-session-panel-toc.
 *
 * Verifies what the Host half promises DSH: it identifies itself with the
 * bundle patch id, requires the sessionProjections service, and registers one
 * client-visible projection whose pure fold publishes the expected headings.
 * The real Session projection registry is exercised again by the runtime GUI
 * check after a DSH restart; this probe only checks the registration contract.
 *
 * @module scripts/host-contract
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { runProbe } from './lib/probe-runner.mjs';

/**
 * Assert the Host-half contract.
 * @param context - `{ root, patchId, check }`.
 * @returns `{ identity }` — the id the Host half declares.
 */
export async function probeHost({ root, patchId, check }) {
  const mod = await import(pathToFileURL(join(root, 'index.js')).href);

  check('exports apply()', typeof mod.apply === 'function');
  check('exports the entry id',
    typeof mod.ENTRY_ID === 'string' && mod.ENTRY_ID === patchId,
    `ENTRY_ID=${JSON.stringify(mod.ENTRY_ID)} patchId=${JSON.stringify(patchId)}`);
  check('requires the sessionProjections service',
    Array.isArray(mod.inject) && mod.inject.includes('sessionProjections'),
    JSON.stringify(mod.inject));

  const registrations = [];
  const ctx = {
    sessionProjections: {
      async register(definition) {
        registrations.push(definition);
        return {
          stateOf: () => undefined,
          readerFor: () => () => undefined,
          async dispose() {},
        };
      },
    },
  };
  await mod.apply(ctx);

  check('registers exactly one projection', registrations.length === 1, `registered ${registrations.length}`);
  const definition = registrations[0];
  check('registers the sessionPanelToc key', definition?.key === 'sessionPanelToc', JSON.stringify(definition?.key));
  check('declares stateVersion 1', definition?.stateVersion === 1, JSON.stringify(definition?.stateVersion));
  check('provides stateSchema, init and apply',
    typeof definition?.stateSchema?.parse === 'function'
      && typeof definition?.init === 'function'
      && typeof definition?.apply === 'function');
  check('provides a wire view with summary disabled',
    typeof definition?.wire?.view === 'function'
      && typeof definition?.wire?.viewSchema?.parse === 'function'
      && definition?.wire?.summary === false,
    JSON.stringify({ summary: definition?.wire?.summary }));

  const state = definition.apply(definition.init(), {
    type: 'assistant/message',
    seq: 11,
    time: 1,
    surfaceOp: 'append',
    data: {
      turn: 1,
      step: 1,
      stream: [],
      message: {
        role: 'assistant',
        id: 'm1',
        content: [{ type: 'text', text: '## Probe heading\n\n### Nested' }],
      },
    },
  });
  const view = definition.wire.view(state);
  check('the fold publishes the heading reply',
    view.replies.length === 1
      && view.replies[0].reply === 1
      && view.replies[0].seq === 11
      && view.replies[0].headings.length === 2
      && view.replies[0].headings[0].depth === 2
      && view.replies[0].headings[0].text === 'Probe heading'
      && view.replies[0].headings[1].depth === 3,
    JSON.stringify(view));

  let viewAccepted = false;
  try {
    definition.wire.viewSchema.parse(view);
    viewAccepted = true;
  } catch {}
  check('the wire view passes viewSchema.parse', viewAccepted);

  let stateAccepted = false;
  try {
    definition.stateSchema.parse(JSON.parse(JSON.stringify(state)));
    stateAccepted = true;
  } catch {}
  check('the projected state passes stateSchema.parse after a JSON round-trip', stateAccepted);

  return { identity: mod.ENTRY_ID };
}

runProbe(import.meta.url, probeHost);
