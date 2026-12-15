/**
 * Client half of dsh-session-panel-toc.
 *
 * Registers one custom section in the Session panel (the
 * `conversation.session.panel.section` slot) that renders the heading tree
 * published by the Host `sessionPanelToc` Session projection.
 *
 * Clicking a heading finds its `assistant-step` Chat node by the reply's
 * durable event seq, pages in older history with the public
 * `ISession.loadThrough(seq)` when necessary, expands a folded "work process"
 * if it hides the target, and scrolls the matching response heading into view.
 * Headings carry no DOM ids, so the match is by ordinal inside the reply's
 * response Markdown; reasoning Markdown (`[data-variant="think"]`) is excluded.
 * Scrolling the transcript highlights the heading at the current reading
 * position in the table of contents.
 *
 * No Harness Client package is imported as a module: only `react` comes from
 * the module table, and all other code is local to this file.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-session-panel-toc',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { Fragment } = React
    const { useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-session-panel-toc'
    const SECTION_ID = 'session-panel-toc'
    const SECTION_ORDER = 50
    const PROJECTION_KEY = 'sessionPanelToc'
    const LOAD_TIMEOUT_MS = 12000
    const RENDER_TIMEOUT_MS = 4000
    const FLASH_MS = 1400
    const LOAD_POLL_MS = 80
    const RENDER_POLL_MS = 60
    // A clicked heading is scrolled to the middle of the viewport; the reading
    // line must sit below that point so the clicked heading becomes current.
    const SCROLL_THRESHOLD = 0.55
    const EMPTY_REPLIES = []

    const ZH = {
      'title': '目录',
      'reply': '回复{n}',
      'replyToggle': '回复{n}：展开或收起标题',
      'replyCount': '{count} 个标题',
      'level': 'H{depth}',
      'untitled': '（无标题）',
      'jump.unavailable': '无法定位该回复：当前会话不可用。',
      'jump.timeout': '加载历史回复超时，请稍后重试。',
      'jump.missing': '当前会话窗口中找不到该标题。',
      'jump.hidden': '该标题仍处于折叠状态，请展开对应的工作过程后重试。',
      'jump.failed': '跳转失败，请重试。',
    }

    const EN = {
      'title': 'Contents',
      'reply': 'Reply {n}',
      'replyToggle': 'Reply {n}: show or hide headings',
      'replyCount': '{count} headings',
      'level': 'H{depth}',
      'untitled': '(untitled)',
      'jump.unavailable': 'Cannot locate that reply: the current Session is unavailable.',
      'jump.timeout': 'Loading the older reply timed out. Please try again.',
      'jump.missing': 'That heading is not in the loaded Session window.',
      'jump.hidden': 'That heading is still folded. Expand its work process and try again.',
      'jump.failed': 'Could not jump to that heading. Please try again.',
    }

    const CSS_TEXT = `
.dsp-toc { display: flex; flex-direction: column; min-width: 0; }
.dsp-toc-reply { min-width: 0; }
.dsp-toc-reply + .dsp-toc-reply { margin-top: 2px; }
.dsp-toc-reply-head .dsp-toc-button { font-weight: 600; }
.dsp-toc-button[data-row-part='body'] { padding-inline-start: calc(var(--dsp-toc-depth, 0) * 12px); }
.dsp-toc-chevron svg { transition: transform 120ms ease; }
.dsp-toc-row[data-dsp-toc-active] { background: var(--dsw-alias-interactive-bg-hover); box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary); }
.dsp-toc-row[data-dsp-toc-active] .dsp-toc-button { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsp-toc-level, .dsp-toc-count { flex: none; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.dsp-toc-level { font-size: 10px; letter-spacing: 0.02em; }
.dsp-toc-count { font-size: 12px; }
.dsp-toc-note { margin: 2px 6px 4px; padding: 4px 6px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 17px; }
.dsp-toc-flash { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 3px; border-radius: 3px; animation: dsp-toc-flash 1.4s ease-out; }
@keyframes dsp-toc-flash { 0%, 30% { outline-color: var(--dsw-alias-brand-primary); } 100% { outline-color: transparent; } }
@media (prefers-reduced-motion: reduce) {
  .dsp-toc-chevron svg { transition: none; }
  .dsp-toc-flash { animation: none; }
}
`

    function installStyle() {
      const element = document.createElement('style')
      element.setAttribute('data-dsh-session-panel-toc-style', '')
      element.textContent = CSS_TEXT
      document.head.appendChild(element)
      return () => { element.remove() }
    }

    function chevron(open) {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false',
        style: { transition: 'transform 120ms ease', transform: open ? 'none' : 'rotate(-90deg)' },
      }, h('path', {
        d: 'M4 6l4 4 4-4', stroke: 'currentColor', strokeWidth: 1.5,
        strokeLinecap: 'round', strokeLinejoin: 'round',
      }))
    }

    class JumpFailure extends Error {
      constructor(kind, cause) {
        super(kind)
        this.kind = kind
        this.cause = cause
      }
    }

    function wait(ms) {
      return new Promise(resolve => { setTimeout(resolve, ms) })
    }

    function nextFrame() {
      return new Promise(resolve => { requestAnimationFrame(() => resolve()) })
    }

    async function settleLayout() {
      await wait(40)
      await nextFrame()
      await nextFrame()
    }

    function prefersReducedMotion() {
      return typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
    }

    /** Nearest ancestor that also contains the Chat transcript for this Chat View. */
    function findChatScope(root) {
      let element = root
      while (element !== null && element !== document.body) {
        if (typeof element.querySelector === 'function' && element.querySelector('[data-chat-flow]') !== null) return element
        element = element.parentElement
      }
      return null
    }

    /**
     * Response Markdown headings of one Chat node in source order.
     *
     * Reasoning is rendered as Markdown too, but only inside a
     * `data-variant="think"` disclosure; its headings are not part of the
     * projection's `text` blocks and are skipped here.
     */
    function responseHeadingElements(scope, nodeKey) {
      const out = []
      if (scope === null) return out
      const wrappers = scope.querySelectorAll('[data-chat-node-key]')
      for (const wrapper of wrappers) {
        if (wrapper.getAttribute('data-chat-node-key') !== nodeKey) continue
        const headings = wrapper.querySelectorAll('h1,h2,h3,h4,h5,h6')
        for (const heading of headings) {
          if (heading.closest('[data-variant="think"]') !== null) continue
          out.push(heading)
        }
      }
      return out
    }

    function findAssistantKey(order, nodes, seq) {
      for (const key of order) {
        const node = nodes.get(key)
        if (node === undefined || node === null || node.kind !== 'assistant-step') continue
        const final = node.data && node.data.finalNode
        if (final !== undefined && final !== null && final.seq === seq) return key
      }
      return undefined
    }

    function isRendered(element) {
      return element !== null && element !== undefined && element.getClientRects().length > 0
    }

    function expandTurnProcess(scope, turn) {
      const wanted = String(turn)
      for (const button of scope.querySelectorAll('button[data-turn-process]')) {
        if (button.getAttribute('data-turn-process') !== wanted) continue
        if (button.disabled === true) return false
        if (button.getAttribute('aria-expanded') !== 'false') return false
        button.click()
        return true
      }
      return false
    }

    function expandGroupAncestors(target, scope) {
      let changed = false
      let element = target.parentElement
      while (element !== null && element !== scope) {
        if (typeof element.hasAttribute === 'function' && element.hasAttribute('data-chat-group-key')) {
          const button = element.querySelector(':scope > div > button[aria-expanded="false"]')
          if (button !== null && button.disabled !== true) {
            button.click()
            changed = true
          }
        }
        element = element.parentElement
      }
      return changed
    }

    /** Turn one reply's flat heading list into a depth-ordered forest. */
    function buildForest(headings) {
      const roots = []
      const stack = []
      for (let index = 0; index < headings.length; index += 1) {
        const heading = headings[index]
        const node = { heading, index, children: [] }
        while (stack.length > 0 && stack[stack.length - 1].heading.depth >= heading.depth) stack.pop()
        if (stack.length > 0) stack[stack.length - 1].children.push(node)
        else roots.push(node)
        stack.push(node)
      }
      return roots
    }

    function TocSection(props) {
      const { ctx, sessionId, useProjection, useChat, t } = props
      const projection = useProjection(PROJECTION_KEY)
      const chatNodes = useChat(snapshot => snapshot.nodes)
      const chatOrder = useChat(snapshot => snapshot.order)

      const replies = useMemo(() => {
        if (projection === undefined || projection === null || !Array.isArray(projection.replies)) return EMPTY_REPLIES
        return projection.replies
      }, [projection])
      const forests = useMemo(
        () => replies.map(reply => ({ reply, roots: buildForest(reply.headings) })),
        [replies],
      )

      const rootRef = useRef(null)
      const [collapsed, setCollapsed] = useState(() => new Set())
      const [pendingId, setPendingId] = useState(null)
      const [message, setMessage] = useState('')
      const [activeId, setActiveId] = useState(null)
      const liveRef = useRef({ chatNodes, chatOrder })
      liveRef.current = { chatNodes, chatOrder }
      const busyRef = useRef(false)
      const mountedRef = useRef(true)
      const flashTimers = useRef(new Set())

      useEffect(() => {
        mountedRef.current = true
        const timers = flashTimers.current
        return () => {
          mountedRef.current = false
          for (const timer of timers) clearTimeout(timer)
          timers.clear()
        }
      }, [])

      const jumpTo = async (reply, headingIndex, itemId) => {
        if (busyRef.current) return
        busyRef.current = true
        if (mountedRef.current) {
          setPendingId(itemId)
          setMessage('')
        }
        try {
          let key = findAssistantKey(liveRef.current.chatOrder, liveRef.current.chatNodes, reply.seq)
          let loadedHistory = false
          if (key === undefined) {
            const binding = ctx.sessions !== undefined && typeof ctx.sessions.binding === 'function'
              ? ctx.sessions.binding(sessionId)
              : undefined
            const session = binding === undefined ? undefined : binding.session
            if (session === undefined || session === null || typeof session.loadThrough !== 'function') {
              throw new JumpFailure('unavailable')
            }
            try {
              await session.loadThrough(reply.seq)
              loadedHistory = true
              // Let ChatView commit the enlarged history window and finish its
              // own post-history layout before scrolling. Otherwise its
              // follow-tail landing can run after our scroll and pull the
              // reader back to the position they had before the jump.
              await settleLayout()
            } catch (error) {
              throw new JumpFailure('failed', error)
            }
            const deadline = Date.now() + LOAD_TIMEOUT_MS
            while (key === undefined) {
              if (!mountedRef.current) return
              key = findAssistantKey(liveRef.current.chatOrder, liveRef.current.chatNodes, reply.seq)
              if (key !== undefined) break
              if (Date.now() >= deadline) throw new JumpFailure('timeout')
              await wait(LOAD_POLL_MS)
            }
          }
          if (loadedHistory) await settleLayout()
          const root = rootRef.current
          const scope = root === null ? null : findChatScope(root)
          if (scope === null) throw new JumpFailure('missing')

          const renderDeadline = Date.now() + RENDER_TIMEOUT_MS
          let heading = null
          for (;;) {
            if (!mountedRef.current) return
            const headings = responseHeadingElements(scope, key)
            heading = headings[headingIndex] || null
            if (heading !== null) break
            if (Date.now() >= renderDeadline) throw new JumpFailure('missing')
            await wait(RENDER_POLL_MS)
          }

          if (!isRendered(heading)) {
            let revealed = expandTurnProcess(scope, reply.turn)
            if (revealed) await settleLayout()
            let headings = responseHeadingElements(scope, key)
            heading = headings[headingIndex] || heading
            if (heading !== null && !isRendered(heading)) {
              revealed = expandGroupAncestors(heading, scope) || revealed
              if (revealed) await settleLayout()
              headings = responseHeadingElements(scope, key)
              heading = headings[headingIndex] || heading
            }
          }
          if (heading === null || !isRendered(heading)) throw new JumpFailure('hidden')

          heading.scrollIntoView({
            block: 'center',
            inline: 'nearest',
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          })
          heading.classList.add('dsp-toc-flash')
          const timer = setTimeout(() => {
            heading.classList.remove('dsp-toc-flash')
            flashTimers.current.delete(timer)
          }, FLASH_MS + 200)
          flashTimers.current.add(timer)
        } catch (error) {
          if (mountedRef.current) {
            const kind = error instanceof JumpFailure ? error.kind : 'failed'
            setMessage(t('jump.' + kind))
          }
        } finally {
          busyRef.current = false
          if (mountedRef.current) setPendingId(null)
        }
      }

      // Track which loaded heading is at the current reading position.
      useEffect(() => {
        const root = rootRef.current
        if (root === null || replies.length === 0) return undefined
        const scope = findChatScope(root)
        if (scope === null) return undefined
        const flow = scope.querySelector('[data-chat-flow]')
        let items = []
        let raf = 0
        let disposed = false

        const collect = () => {
          items = []
          const bySeq = new Map()
          for (const reply of replies) bySeq.set(reply.seq, reply)
          for (const key of chatOrder) {
            const node = chatNodes.get(key)
            if (node === undefined || node === null || node.kind !== 'assistant-step') continue
            const final = node.data && node.data.finalNode
            if (final === undefined || final === null) continue
            const reply = bySeq.get(final.seq)
            if (reply === undefined) continue
            const headings = responseHeadingElements(scope, key)
            const count = Math.min(headings.length, reply.headings.length)
            for (let index = 0; index < count; index += 1) {
              items.push({ id: final.seq + ':' + index, el: headings[index] })
            }
          }
        }

        const compute = () => {
          raf = 0
          if (disposed) return
          const threshold = Math.max(72, window.innerHeight * SCROLL_THRESHOLD)
          let active = null
          let best = -Infinity
          let below = null
          for (const item of items) {
            const rect = item.el.getBoundingClientRect()
            if (rect.width === 0 && rect.height === 0) continue
            if (rect.top <= threshold) {
              if (rect.top > best) {
                best = rect.top
                active = item.id
              }
            } else if (below === null || rect.top < below.top) {
              below = { id: item.id, top: rect.top }
            }
          }
          if (active === null && below !== null) active = below.id
          setActiveId(previous => (previous === active ? previous : active))
        }

        const schedule = () => {
          if (raf === 0) raf = requestAnimationFrame(compute)
        }
        const onScroll = () => schedule()
        const onResize = () => schedule()

        collect()
        schedule()
        document.addEventListener('scroll', onScroll, true)
        window.addEventListener('resize', onResize)
        let observer = null
        if (flow !== null) {
          observer = new MutationObserver(() => {
            collect()
            schedule()
          })
          observer.observe(flow, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['hidden', 'data-turn-process-hidden', 'data-chat-node-key', 'data-chat-group-key'],
          })
        }
        return () => {
          disposed = true
          if (raf !== 0) cancelAnimationFrame(raf)
          document.removeEventListener('scroll', onScroll, true)
          window.removeEventListener('resize', onResize)
          if (observer !== null) observer.disconnect()
        }
      }, [replies, chatOrder, chatNodes])

      // Keep the highlighted table-of-contents row inside the scrollable panel.
      //
      // The panel is rendered inside the shared conversation scrollport (the
      // ChatView frame is a child of `[data-conversation-scroll]`), so
      // `row.scrollIntoView()` would also scroll the transcript and could
      // interrupt a smooth jump to a heading. Move only the panel's own
      // scrollTop instead.
      useEffect(() => {
        if (activeId === null) return
        const root = rootRef.current
        if (root === null) return
        const panel = root.closest('[data-session-panel]')
        if (panel === null) return
        for (const row of root.querySelectorAll('[data-dsp-toc-id]')) {
          if (row.getAttribute('data-dsp-toc-id') !== activeId) continue
          // A collapsed panel section or a hidden row has no boxes; leave the
          // panel scroll alone in that case.
          if (row.getClientRects().length === 0) break
          const rowRect = row.getBoundingClientRect()
          const panelRect = panel.getBoundingClientRect()
          const inset = 6
          if (rowRect.top < panelRect.top + inset) panel.scrollTop += rowRect.top - panelRect.top - inset
          else if (rowRect.bottom > panelRect.bottom - inset) panel.scrollTop += rowRect.bottom - panelRect.bottom + inset
          break
        }
      }, [activeId])

      if (replies.length === 0) return null

      const renderNodes = (nodes, depth, reply) => nodes.map(node => {
        const id = reply.seq + ':' + node.index
        const text = node.heading.text === '' ? t('untitled') : node.heading.text
        return h(Fragment, { key: node.index },
          h('div', {
            className: 'dsp-toc-row',
            'data-session-panel-row': '',
            'data-dsp-toc-id': id,
            'data-dsp-toc-active': activeId === id ? '' : undefined,
            style: { '--dsp-toc-depth': String(depth) },
          }, h('button', {
            type: 'button',
            'data-row-part': 'body',
            className: 'dsp-toc-button',
            title: text,
            'aria-current': activeId === id ? 'location' : undefined,
            'aria-busy': pendingId === id ? 'true' : undefined,
            onClick: () => { void jumpTo(reply, node.index, id) },
          },
          h('span', { 'data-row-part': 'content' }, text),
          h('span', { 'data-row-part': 'trailing', className: 'dsp-toc-level', 'aria-hidden': 'true' },
            t('level', { depth: node.heading.depth })))),
          node.children.length > 0 ? renderNodes(node.children, depth + 1, reply) : null)
      })

      const groups = forests.map(({ reply, roots }) => {
        const open = !collapsed.has(reply.reply)
        const toggle = () => setCollapsed(previous => {
          const next = new Set(previous)
          if (next.has(reply.reply)) next.delete(reply.reply)
          else next.add(reply.reply)
          return next
        })
        return h('div', { className: 'dsp-toc-reply', key: reply.reply },
          h('div', { className: 'dsp-toc-row dsp-toc-reply-head', 'data-session-panel-row': '' },
            h('button', {
              type: 'button',
              'data-row-part': 'body',
              className: 'dsp-toc-button',
              'aria-expanded': open,
              'aria-label': t('replyToggle', { n: reply.reply }),
              onClick: toggle,
            },
            h('span', { 'data-row-part': 'icon', 'aria-hidden': 'true', className: 'dsp-toc-chevron' }, chevron(open)),
            h('span', { 'data-row-part': 'content' }, t('reply', { n: reply.reply })),
            h('span', { 'data-row-part': 'trailing', className: 'dsp-toc-count', 'aria-hidden': 'true' },
              t('replyCount', { count: reply.headings.length })))),
          open ? renderNodes(roots, 0, reply) : null)
      })

      return h('div', { ref: rootRef, className: 'dsp-toc', 'data-dsh-session-panel-toc-root': '' },
        message === '' ? null : h('div', { className: 'dsp-toc-note', role: 'status' }, message),
        groups)
    }

    return {
      inject: ['slots', 'locale', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-session-panel-toc: dictionaries')
        ctx.effect(() => installStyle(), 'dsh-session-panel-toc: styles')
        ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
          name: 'conversation.session.panel.section',
          id: SECTION_ID,
          order: SECTION_ORDER,
          label: () => t('title'),
          locale: NS,
        }, props => h(TocSection, { ...props, ctx })))
      },
    }
  },
})
