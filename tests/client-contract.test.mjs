import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * Load the browser-side module in Node by capturing its module-loader
 * registration and applying it to a stubbed Client context. This verifies the
 * plugin object, its service requirements, and the Session-panel slot entry
 * without a browser or a second React installation.
 */
test('the Client half registers the session-panel section and its locale dictionaries', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition
      },
    },
  }
  const appended = []
  globalThis.document = {
    createElement() {
      return { setAttribute() {}, textContent: '', remove() {} }
    },
    head: { appendChild(element) { appended.push(element) } },
  }

  await import('../client.js')
  assert.equal(loaded?.id, '@local/dsh-session-panel-toc')
  assert.equal(typeof loaded.factory, 'function')

  const React = {
    createElement: (...args) => args,
    Fragment: Symbol('Fragment'),
    useMemo: factory => factory(),
    useRef: value => ({ current: value }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
  }
  const plugin = loaded.factory(name => {
    assert.equal(name, 'react')
    return React
  })
  assert.deepEqual(plugin.inject, ['slots', 'locale', 'sessions'])

  const dictionaries = []
  const slots = []
  const effects = []
  let registeredSlot
  const ctx = {
    locale: {
      bind() {
        return (key, params = {}) => {
          const dictionary = dictionaries.at(-1)?.zh ?? {}
          return String(dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
        }
      },
      register(namespace, dictionaries_) {
        dictionaries.push({ namespace, ...dictionaries_ })
        return () => {}
      },
    },
    effect(callback, label) {
      const cleanup = callback()
      effects.push({ label, cleanup })
      return cleanup
    },
    slots: {
      inject(slotName, callback) {
        assert.equal(slotName, 'conversation.session.panel.section')
        return callback()
      },
      register(options, component) {
        registeredSlot = { options, component }
        slots.push(registeredSlot)
        return () => {}
      },
    },
  }
  plugin.apply(ctx)

  assert.equal(dictionaries[0].namespace, 'dsh-session-panel-toc')
  assert.equal(typeof dictionaries[0].zh.title, 'string')
  assert.equal(typeof dictionaries[0].en.title, 'string')
  assert.deepEqual(Object.keys(dictionaries[0].zh).sort(), Object.keys(dictionaries[0].en).sort())
  assert.equal(appended.length, 1)
  assert.equal(slots.length, 1)
  assert.deepEqual(
    { name: registeredSlot.options.name, id: registeredSlot.options.id, order: registeredSlot.options.order, locale: registeredSlot.options.locale },
    { name: 'conversation.session.panel.section', id: 'session-panel-toc', order: 50, locale: 'dsh-session-panel-toc' },
  )
  assert.equal(registeredSlot.options.label(), '目录')
  assert.equal(typeof registeredSlot.component, 'function')
  for (const effect of effects) assert.equal(typeof effect.cleanup, 'function')

  delete globalThis.window
  delete globalThis.document
})
