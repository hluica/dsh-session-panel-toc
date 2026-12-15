# 会话面板目录插件（dsh-session-panel-toc）

## 2026-12-15 新增会话面板「目录」与模型回复标题树

### 目的与范围

在会话面板（Session panel）中新增一节“目录”，汇总当前会话里模型输出中的 Markdown 标题行，并按树状展示：

- 顶层是模型回复的序号（`回复1`、`回复2`…），其下是这次回复中的标题。
- 标题按 Markdown 标题级别（`#` 到 `######`）嵌套成树；父节点是前面最近的、级别更小的标题。
- “模型输出”限定为已提交的 `assistant/message` 事件里 `message.content` 中 `type: 'text'` 的内容块。reasoning（思考）、tool-call、工具结果、用户消息与上下文注入都不计入；代码围栏中的 `#` 不算标题。
- “回复”的定义（默认方案）：按会话事件顺序，每个至少含一个非空 `text` 内容块的 `assistant/message` 计为一次模型回复；`回复N` 的 N 是这个序列的序号，包含全部模型回复，不因该回复有没有标题而改变。目录只显示至少含一个标题的回复，所以编号可以出现跳跃（例如只有第一条和第三条有标题时显示“回复1”“回复3”）。若希望只对显示的回复连续编号，可在实施前调整这一条。
- 目标优先级：P0 目录树；P1 点击目录项跳转到对应标题（含按需加载未加载的历史回复）；P2 随滚动自动高亮/定位到当前标题。P2 作为首版的加分项，不阻塞 P0/P1 交付。
- 只读展示：不修改会话日志、不新增会话事件；所有数据从已提交的会话数据派生。
- 插件目录与身份：目录 `dsh-session-panel-toc`；包名 `@local/dsh-session-panel-toc`（沿用本地插件 `@local/dsh-*` 命名）；`cordis.patch.yml` 的 `id` 与 Host 导出的 `ENTRY_ID` 都是 `dsh-session-panel-toc`。初始版本 `0.1.0`，`engines.dsh` 以运行版本为下界：`^0.3.0-rc.2`。

不在范围内：修改模型 Markdown 的渲染方式、修改其他插件、把目录导出为其他文件、持久化目录 UI 的折叠状态（首版可只用组件内状态；是否用 slot `store` 持久化可后续决定）。

### 可行性

运行中的 DSH 版本由 `cordis_inspect` 的 Host `Runtime.getVersion` 确认为 **0.3.0-rc.2**；以下依据来自该版本安装包内源码与实时 Client Slot 检查。

#### 1. 插入位置：会话面板已经预留自定义 section 槽位

`cordis_inspect` 的 Client `Slots.listSubTree` 结果（`root: "conversation.chat.aside"`）显示：该槽位的活跃占用者就是 `dsh-client-ui-session-panel`，其内部声明了列表槽位 `conversation.session.panel.section`：

- 用途为 “Custom sections of the Session panel …”，注册参数为 `id`（必填）、`order`（可选，升序）、`label`（`string | (() => string)`，必填）。
- owner props 为 `{ presentation: 'docked' | 'overlay'; dismissOverlay: () => void }`。
- 实时 `listSubTree`（`root: "conversation.session.panel.section"`）列出的标准 props 包括 `sessionId`、`useSession`、`useProjection`、`useChat`、`useConversation` 等。
- `dsh-client-ui-session-panel/src/client/SessionPanel.tsx` 用 `renderSlot('conversation.session.panel.section', owner, { only: section.id })` 渲染自定义 section；section 的组件渲染空内容时，面板样式表会连同标题一起隐藏该节（README 也明确 “renders nothing when empty, hiding its title too”）。因此目录为空时返回 `null` 即可自动隐藏。
- 面板已有内置 Environment（`order: 0`）与 forge 的 Change requests（`order: 100`）；本插件取 `order: 50`，位于两者之间。section 的 `label` 可传 thunk，随当前语言刷新。
- 面板的样式约定（`data-session-panel-row` 与 `data-row-part`）和主题 token（`--dsw-alias-*`、`--dsw-font-markdown-*`）可用；README 要求不要直接 `require` Harness Client 包当模块，因此组件只 `require('react')`，样式自写并使用 token。

#### 2. 数据来源：完整会话必须走 Host 会话投影

- Client 的 `useChat` 给出 `ChatSnapshot`：`order`、`nodes.get(key)`、`timeline` 等。`assistant-step` 节点的 `data.blocks` 有 `kind: 'text'` 的文本块，可据此提取标题。
- 但 `ChatSnapshot` 只反映**当前已加载的会话事件窗口**。`dsh-api-session-controller/src/client/sessions/session.ts` 中初始窗口为 `HISTORY_PAGE_OPTIONS = { maxMessages: 500, turnWindow: { minMessages: PAGE_MESSAGES(50), minTurns: 2 } }`；`bufferOlder()` 还会在视图切换时只保留最后一页、把更早内容放进缓冲。因此只读 `useChat` 不能保证“会话中所有模型输出”，长会话会缺目录项。
- Host 的 `ctx.sessionProjections`（`listService` 已确认方法签名）可对**完整已提交日志**做同步纯函数折叠：`register({ key, stateVersion, stateSchema, init, apply, wire })`。`apply(state, event)` 在每个提交事件上运行，未被关心的事件必须返回同一个状态引用；`wire.view(state)` 的值经 `viewSchema.parse` 校验后由会话控制器作为客户端投影值（基线 + 增量）送达；`wire.summary: false` 可避免把整份目录塞进每个会话列表摘要。
- `assistant/message` 事件（`SessionEventMap`）携带 `turn`、`step`、`message`（`AssistantMessage`，`content: readonly ContentBlock[]`）与 `seq`；`dsh-client-ui-chat/src/client/conversation-nodes/assistant.ts` 构造 Chat 节点时明确 `finalNode.seq = event.seq`，并把 `message.content` 经 `toAssistantBlock` 映成 `AssistantBlock`（`text` → `{ kind: 'text', text }`）。投影可以读同一份事件数据，因此与 Chat 显示内容一致。
- Client 标准 prop `useProjection(key)` 读取该键的完整载荷（`dsh-api-session-controller/src/client/sessions/projection-store.ts` 的 `UseProjection`；缺能力或尚未到达时返回 `undefined`）。实时 `listSubTree` 已确认 section 槽位收到它，所以无需 `inject` 额外的私有服务即可展示。
- 投影 schema 只需要运行时 `.parse(value)`：`dsh-session-projection/src/index.ts` 的擦除类型只依赖 `viewSchema.parse`；本工作区已有 `dsh-chat-mode/preset.js` 用朴素 `{ parse }` 对象作为 `stateSchema`/`wireSchema` 并成功通过构建/加载，可沿用，保持零外部依赖。若要求完整的 Zod 类型契约，备选是由 BUILD-SYSTEM 显式钉入 `zod` 依赖，但首版无必要。
- 投影 key 拟定 `sessionPanelToc`。已在当前安装的 `@deepseek-ai` 包源码/构建产物中检查，无同名 key；实施后再以运行时注册结果确认。

#### 3. 点击跳转：公开 API 可定位当前窗口与按需加载历史

- Chat 节点 DOM 锚点：`ChatNodeSeat.tsx` 在外层 `div` 上写 `data-chat-node-key`、`data-chat-flow-kind`、`data-chat-turn`、`data-turn-process-hidden`，并写出 `.data-chat-node-key`；`AssistantChatData.finalNode.seq` 可用于把投影条目的 `seq` 对应到 `useChat` 的 `assistant-step` 节点 key。
- Markdown 标题没有 id：`dsh-client-ui-primitives/src/client/markdown/render.tsx` 的 `heading` 分支只是 `createElement('h' + depth, { key }, ...)`。因此需以“回复内的标题序号”定位：`AssistantMarkdown` 按块顺序把 `text` 块依次渲染为 `MarkdownText`，响应区标题在 DOM 中的先后顺序与从 `text` 块提取的标题顺序一致。
- 思考区的 Markdown 由 `ReasoningRow` 在 `data-variant="think"` 容器中渲染，且其 body 只在展开时挂载。定位响应标题时应排除 `[data-variant="think"]` 祖先内外的标题，避免把 reasoning 中的标题混入序号。
- 折叠在“工作过程”里的 assistant 节点仍在 DOM 中（`useFlowHidden` 设 `hidden` 属性），但不可见、不可滚动。`TurnProcessNodeView.tsx` 提供带 `data-turn-process={turn}` 的真实按钮；跳转时可先对目标 turn 的该按钮触发一次 `click()` 展开（前提是它存在且可用），再滚动。
- 未加载的历史回复：Client 会话服务 `ctx.sessions` 的 `ISession` 公开面包含 `loadThrough(seq: SessionSeq): Promise<void>`（“Page history backwards until the window covers seq”）；`ctx.sessions.binding(sessionId)?.session` 在 Chat View 已保留当前会话时可用（`ISessions.binding`）。点击未加载的目录项时 `await session.loadThrough(entry.seq)`，随后等待 `useChat` 快照出现对应的 `assistant-step` 节点与 DOM，再按上述方式滚动。这不依赖 Chat 内部未公开的 `ChatNavigation`。
- 滚动用 `element.scrollIntoView({ block: 'center', behavior })`；遵从 `prefers-reduced-motion`（可经 section 标准 prop `useMediaQuery` 或 `window.matchMedia`），并对异步加载/渲染设置超时与失败提示。

#### 4. 构建与安装可行性

- 按 `BUILD-SYSTEM.md`：从工作区 `build-system/sync.mjs` 同步 5 个共享脚本，补全 `scripts/host-contract.mjs`，`package.json` 配置 `build`/`rebuild`/`verify`/`clean` 与 `test`（`node --test`）。本插件不声明 `dependencies`，不创建 `node_modules/`。
- Host 端零外部导入（只使用 Node 内置模块，不 import `@deepseek-ai/*` 运行时包）；Client 端只使用模块加载器提供的 `react`，样式与 locale 自己注册。
- 安装路径：代码完成后运行构建/检查，再通过 `plugin_manager` 的 `install_bundle` 装入当前 profile（需批准）；之后按 AGENTS §4.2 提示用户重启 DSH，再在下一轮做 GUI 运行时验证。

### 核心进路

#### 选定方案

1. **Host 投影（`index.js`）**
   - `export const ENTRY_ID = 'dsh-session-panel-toc'`、`export const name = ...`、`export const inject = ['sessionProjections']`；`export async function apply(ctx)` 里 `await ctx.sessionProjections.register(...)`。
   - 投影 key：`sessionPanelToc`；`stateVersion: 1`。
   - 状态（纯 JSON）：`{ replyCount: number, replies: TocReply[] }`，其中
     `TocReply = { reply: number, seq: number, turn: number, step: number, headings: TocHeading[] }`，
     `TocHeading = { depth: 1..6, text: string }`。
     `reply` 是包含无标题回复在内的回复序号；只保存有标题的回复以减小状态。
   - `init` 返回 `{ replyCount: 0, replies: [] }`。`apply` 仅处理 `event.type === 'assistant/message'`：取 `message.content` 中 `type === 'text'` 且 `text.trim() !== ''` 的块；没有可见文本块就返回原 state；有则 `replyCount + 1`，扫描这些文本块中的标题；若没有标题，只更新计数（返回新 state，因为计数变了）；有标题则把 `{ reply, seq: event.seq, turn, step, headings }` 追加进 `replies`。其他事件一律返回原 state 引用。
   - `wire`: `view(state) => ({ replies: state.replies })`，`viewSchema.parse` 对形状做运行时校验（失败抛错，保证契约），`summary: false`。
   - 标题扫描器为纯函数（单独模块 `lib/headings.js`，可单测）：统一换行；跟踪围栏代码块（``` 或 ~~~，闭合长度不小于开头、仅空白跟随）；识别 ATX 标题（最多 3 空格缩进、1–6 个 `#`、其后空白或行尾、可选闭合 `#` 串）与 Setext 标题（`=`/`-` 下划线）；去掉行内 Markdown 修饰得到纯文本（链接取文本、图片取 alt、代码 span 去反引号、去强调标记与反斜杠转义、去 HTML 标签）。标题内部的 `#`（如 `C#`）不受影响。已知边界写入 README（例如不支持块级 HTML 内的标题、懒解析容器规则等；若后续需要完全对齐 mdast，可引入 parser 依赖替换此模块）。
   - 不在 apply 里做重计算；同一事件最多扫描一次文本块。

2. **Client 目录（`client.js`）**
   - `window.__ModuleLoader__.load({ id: '@local/dsh-session-panel-toc', factory(require) { ... } })`；`require('react')`；返回 `{ inject: ['slots', 'locale', 'sessions'], apply(ctx) { ... } }`。
   - 用 `ctx.locale.register(NS, { zh, en, ... })` 注册本插件文案；section 注册为
     `ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({ name: 'conversation.session.panel.section', id: 'session-panel-toc', order: 50, label: () => t('title'), locale: NS }, TocSection))`。
   - 组件从 props 取 `useProjection`、`useChat`、`useMediaQuery`、`t` 与 `sessionId`；用 `useProjection('sessionPanelToc')` 读完整目录。空数据（投影尚未到达或没有任何标题）返回 `null`。
   - 渲染成树：每个回复一个顶层分组（显示 `回复N`，可折叠，默认展开），其下按标题 `depth` 用栈建父子关系；子级向右缩进，同级按源顺序。长标题用省略号（`title` 提供全文）。行优先复用面板的 `data-session-panel-row`/`data-row-part` 风格；额外 CSS 通过 `ctx.effect` 注入 `<style>` 并在卸载时移除（类名以 `dsp-toc-` 为前缀，只用 `--dsw-alias-*` 等 token）。
   - 目录行是 `<button type="button">`，`aria-label` 以可见文字开头（如需要）；跳转中 `aria-busy`，失败时在 section 内显示简短状态。点击调用上面的“按 seq 找节点 → `loadThrough`（仅未加载时）→ 展开隐藏过程 → 取响应标题第 k 个 → scrollIntoView”。
   - 跳转实现放在闭包 `jumpTo(seq, headingIndex)` 中；为了在 `loadThrough` 之后读取最新 `useChat` 快照，使用 `useRef` 保存最新快照（或订阅 props 的 `useChat` 源），用 `requestAnimationFrame`/短间隔等待（上限约 8–10 秒），失败恢复按钮状态。避免在滚动后强制抢焦点；标题滚动后可选加一个短暂高亮类。
   - P2 自动定位（视首版实现复杂度决定是否加入）：用 `IntersectionObserver`/滚动采样监听已加载回复的标题元素，把视口中最靠上的可见标题映射回目录项并高亮；不自动滚动聊天。若首版来不及，README 与 FEASIBILITY 记录为未实施的后续项。

3. **包与构建产物**
   - `package.json`：`name: @local/dsh-session-panel-toc`、`version: 0.1.0`、`private: true`、`type: module`、`license: MIT`、`icon: ./icon.svg`、`exports`（`.`、`./client`、`./package.json`、`./locale/*.json`）、`dsh.bundle.patch: ./cordis.patch.yml`、`dsh.client: { platform: 'web', immediately: true, inject: ['@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-ui-session-panel', '@deepseek-ai/dsh-client-ui-chat', '@deepseek-ai/dsh-client-ui-conversation', '@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-client-locale'] }`、`files` 包含 entry/图标/语言文件/README、`engines.dsh: ^0.3.0-rc.2`、`scripts` 加 `test`。
   - `cordis.patch.yml`：`- insert: [{ id: dsh-session-panel-toc, name: '@local/dsh-session-panel-toc' }]`。
   - `locale/*.json`：插件详情用的多语言名称/说明（沿用 sibling 的结构）；运行期 UI 的字典在 `client.js` 内注册，可另建 `lib/messages.js` 共用。
   - `icon.svg`：自绘 64×64 目录/列表图标；`LICENSE` 从插件开发根目录复制（MIT）。
   - 测试：`tests/headings.test.mjs`（纯扫描器）、`tests/projection.test.mjs`（带假 ctx 调用 Host 导出，或导出纯 reducer 单测折叠和回复编号）、可另加 client 纯 helper（`buildTocTree`）测试；`host-contract.mjs` 更新为验证 `ENTRY_ID` 与导出的 `inject`/`apply`、注册的投影定义形状（不用真实服务），`npm test` 被 `verify` 调用。

#### 备选对比

| 方案 | 结论 | 原因 |
|---|---|---|
| 直接读 `useChat` 的 `ChatSnapshot` | 不选 | 只能看到已加载窗口（长会话缺内容），不满足“所有模型输出”。 |
| 从已渲染 DOM 抓 `h1..h6` | 不选 | 只覆盖已加载且在工作过程里展开的回复，也拿不到 reasoning 之外的可靠归属。 |
| Host 全量投影 + Client 只渲染 | **选** | `sessionProjections` 本来就是从完整事件日志派生的可缓存读模型；无外部依赖，折叠成本低且可 checkpoint。 |
| 在 Client 重新读取所有 session events | 不选 | Client 只持有已加载事件窗口，且需要自己处理同步/分页，违背“框架驱动、插件计算”的实践。 |
| 点击时走 Chat 内部 `ChatNavigation` | 不选 | 该类未作为服务导出；可公开使用的 `ISession.loadThrough(seq)` 已足够。 |
| 依赖 `zod` 做 schema | 首版不选 | 运行时只调用 `parse`；同工作区 `dsh-chat-mode` 已有朴素 `{ parse }` schema 的先例，可保持零依赖。若上游未来要求完整 Zod 接口，再按 BUILD-SYSTEM 钉入 `zod` 并替换 schema 对象。 |

### 问题与解决办法

| 预判风险 / 问题 | 依据 | 拟定修法 |
|---|---|---|
| 目录内容不完整（长会话） | 初始窗口 max 500 条 / min 50 条 / min 2 turns，且会被 bufferOlder 裁剪 | 不使用 ChatSnapshot 作为目录数据源；用 Host `sessionProjections` 折叠完整日志。 |
| 投影数据未到达 / 插件刚重载 | `useProjection` 可能返回 `undefined` | 目录组件返回 `null`（面板会隐藏空 section）；投影到达后由 hook 触发重渲染。 |
| 标题定位与 DOM 顺序不一致 | 标题没有 id，`MarkdownText` 只渲染 `h1..h6`；reasoning 也用 MarkdownText 且可展开 | 按回复的 `seq` 找 `assistant-step` 节点，再只在响应区域按**序号**取 `h1..h6`（排除 `[data-variant="think"]` 后代）；不要按文本匹配（会有重复标题）。 |
| 回复在未加载的历史里 | Chat 只加载部分事件窗口 | 用 `ctx.sessions.binding(sessionId)?.session.loadThrough(seq)` 按需加载，之后等待快照与 DOM 出现；等待有上限，UI 给出失败提示。 |
| 回复折叠在工作过程里 | 隐藏节点仍在 DOM 但 `hidden`；`TurnProcessNodeView` 有真实 `data-turn-process={turn}` 按钮 | 检测 `data-turn-process-hidden` 时先找到并点击该 turn 的展开按钮，等一帧再滚动；若按钮不可用则退化为提示或仅滚动到节点可见位置。 |
| 重复标题 / 带有修饰符的标题 | 同一回复可能有多个同名标题；Markdown 标题文本可能含 `**`、反引号、链接 | 用结构化的“回复+标题序号”而非文本作为身份；扫描器输出纯文本（去 Markdown 修饰）用于显示。 |
| 投影状态让 Session 摘要膨胀 | Session summary 默认包含所有客户端可见投影 | `wire.summary: false`，并把 key 做成 `SessionProjectionSummaryExcluded` 语义；仅在打开的会话读取全量目录。 |
| 插件卸载 / 重载后投影残留 | `sessionProjections.register` 的异步注册挂在 `ctx.effect` 上，释放会移除单元 | 在 `apply` 中 `await register`（Cordis 的 async apply，sibling `dsh-chat-mode/preset.js` 已有先例）；不要手动缓存跨请求状态。 |
| 运行时读取 `ctx.sessions.binding` 拿不到 | 面板只在 Chat View 出现，Chat View 持有会话；但单元测试或切换瞬间可能无 binding | 先判断 `binding?.session?.loadThrough`，缺失时只对已加载节点尝试跳转；不要自动 `retain`（会改变引用计数）。 |
| `loadThrough` 触发窗口变化造成滚动跳动 | 它会分页并发布，Chat 自己的跳转也用它 | 加载期间避免用户重复点击；加载完成后由我们显式 `scrollIntoView` 目标；超时/失败显示提示且不改变其它 UI 状态。 |
| 标题扫描误判 | 代码围栏、缩进、`C#`、闭合 `#`、Setext 下划线 | 手写扫描器用状态机处理围栏、ATX/Setext 与行内修饰；单测覆盖 `#`/`##`、4 空格缩进、围栏内的 `#`、波浪号围栏、闭合 `#`、转义 `\#`、Setext、空标题等；把不支持的情形写进 README。 |
| 体积 / 性能 | 会话可能很长，每次 assistant/message 都要扫描 | 只扫描 `text` 块；对无标题回复不保存标题数组；无关事件返回原 state 引用，`Object.is` 抑制下游；`stateVersion` 标明折叠语义（v1）。 |
| DSH 运行时验证需要重启 | Host 端新增投影，加载需要 Host 进程激活 | 按 AGENTS §4.2：先完成构建/文档/本地提交，明确告知用户重启 DSH 后再验证 GUI/跳转；不自行重启或绕过。 |

### 待用户确认

1. 是否按本方案进入阶段二实施（Host 投影 + Client section + 点击跳转）。
2. “回复”编号默认按全部含文本输出的模型回复计数（目录只列有标题的回复，可能跳号）；若要“只对显示的回复连续编号”，请在确认时说明。
3. 自动定位（P2 滚动高亮）是否要在首版一并实现；默认首版优先确保目录树与点击跳转，P2 可随后补。
