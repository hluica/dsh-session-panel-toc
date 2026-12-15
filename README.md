# 会话目录（dsh-session-panel-toc）

最后实质性修改于Harness版本：0.3.0-rc.2

在会话面板中新增一节“目录”：把会话里模型回复的 Markdown 标题按树状整理，顶层是“回复N”，支持点击跳转与当前阅读位置高亮。

## 使用与效果

- 打开 Chat 视图并展开会话面板，在 Environment 与 Change requests 之间出现“目录”一节。
- 每个含标题的模型回复是一个顶层分组（`回复1`、`回复2`…），点击分组标题可以折叠或展开；分组右侧显示该回复的标题数。
- 分组内的标题按 Markdown 级别嵌套：`#` 是顶层，后面级别更大的标题成为其子节点；级别变小或相同则回到上一个合适的父级。每行末尾标出原始级别（`H2` 等）。没有标题的回复不显示，但编号不重排。
- 点击一个标题行：
  1. 在已加载的 Chat 窗口中定位对应回复；若该回复尚未加载，先用公开的 `ISession.loadThrough(seq)` 按需拉取历史；
  2. 若目标被折叠在“工作过程”或步骤分组里，先通过该行的展开按钮打开它；
  3. 把它滚动到视口中间，并短暂描边提示。
- 滚动聊天时，目录会高亮当前阅读位置对应的标题，并让该行在可滚动的会话面板内保持可见（不滚动聊天）。
- 目录只统计**模型输出**：已提交的 `assistant/message` 事件（`surfaceOp: 'append'`）中 `message.content` 的 `type: 'text'` 内容块。reasoning、工具调用、用户消息、上下文注入、代码围栏里的 `#` 都不计入。每个含可见文本的步骤回复占一个编号（即使没有标题）；同一步后续追加的 assistant 消息会替换该步内容，不改变编号。

## 工作原理

- **Host（`index.js`）**：注册 `sessionProjections` 键 `sessionPanelToc`（`stateVersion: 1`，`summary: false`）。`apply` 纯函数按提交事件折叠；`wire.view` 只返回至少含一个标题的回复。完整日志折叠保证长会话（Chat 只加载窗口）的目录仍是全量的。状态是普通 JSON，可被会话投影缓存 checkpoint。
- **标题解析（`lib/headings.js`）**：使用随插件自带的 `marked`（CommonMark/GFM）解析每个 `text` 块，遍历块级 token 收集 `heading`，包括 blockquote、列表项和 Setext 标题；行内强调、代码、链接包装被压平成可见文本。解析异常只让该文本块返回空标题，不会拖垮整个投影。
- **Client（`client.js`）**：在 `conversation.session.panel.section` 注册 `id: 'session-panel-toc'`、`order: 50`、`label: () => t('title')` 的 section；用 `useProjection('sessionPanelToc')` 读完整目录、用 `useChat` 取 `assistant-step` 节点，将回复的 `seq` 对应到节点的 `finalNode.seq` 与 `data-chat-node-key`。标题没有 DOM id，因此按“回复内响应标题的序号”定位，并排除 `[data-variant="think"]` 中的 reasoning 标题。自动定位用文档级滚动监听（捕获阶段）加 `requestAnimationFrame` 计算阈值上方最近的标题；DOM 变化用 `MutationObserver` 重新收集。
- **样式与文案**：`<style>` 与 locale 字典都通过 `ctx.effect` 注册、卸载时清理；颜色只用 `--dsw-alias-*` 等主题 token，不直接导入其他 Harness Client 包。

## 依赖与构建

- 唯一运行时依赖：`marked@18.4.2`，由 `deps.lock.json` 钉住并物化到 `node_modules/`（`node scripts/build.mjs --pin marked@18.4.2` 生成）。它只被 Host 端 `lib/headings.js` 导入。
- 本插件沿用工作区 `build-system/`：`scripts/` 中 4 个共享文件由 `node build-system/sync.mjs dsh-session-panel-toc` 同步，按逐字节校验；`scripts/host-contract.mjs` 是本插件自己的探针。
- 常用命令：

```bash
npm run build    # 物化依赖并自动运行 verify
npm run rebuild  # 强制重新物化
npm run verify   # 不变量检查 + npm test + Host 探针
npm test         # node --test tests/*.test.mjs
```

- 安装：用 DSH Plugins 的“添加插件”选择本目录，或在获准时调用 `plugin_manager` 的 `install_bundle`。Host 端新增投影，**需要重启 DSH** 后才会激活与加载到新客户端代码。
- 构建系统参考副本位于 `../build-system/`。不要手改已同步的共享脚本；若插件侧才是改进，应先迁回参考副本再同步。

## 适用范围与边界

- 仅统计 `assistant/message` 的 append 事件；重放/替换副本（`surfaceOp` 为 `replace`）不显示，与 Chat 的人类转录规则一致。每次追加消息以 `turn:step` 归属一个回复。
- “回复N”按全部含可见文本的模型步骤回复计数；没有标题的回复不显示但占用编号，因此目录里可能出现编号跳跃。
- 标题识别以 `marked` 的 CommonMark/GFM 语法为准，与 DSH 渲染器的少量自定义扩展（如数学块、CJK 友好强调）可能有差异：例如 `$$` 数学块内形如 `# x` 的行可能被本插件当作标题，而 DSH 渲染为数学；未闭合的 HTML 块内同理。要完全对齐需要引入 DSH 渲染器同款 mdast 语法依赖，本插件首版未引入。
- 点击要定位的标题必须有真实 DOM。若目标在既未展开又无法用该行按钮展开的容器里（例如该分组已禁用展开），会提示失败而不强改页面结构。
- 跳转未加载的回复会调用会话控制器的历史分页并改变已加载窗口；这是 Chat 自己的公开分页行为，不修改会话数据。加载超时（默认约 12 秒）或失败会在目录顶部显示简短状态。
- 目录只读，不提供编辑重命名、不导出文件；折叠状态只保存在本次挂载的组件内，关闭面板后重置。

## 故障排查

| 现象 | 排查 / 处理 |
|---|---|
| 看不到“目录”一节 | 确认面板已打开、视图是 Chat、并且会话里至少有一个带标题的回复且已提交（流式内容要等 `assistant/message` 落盘）；空目录会按面板规则整节隐藏。 |
| 安装/重载后不生效 | Host 端新增了投影，需要重启 DSH；重启后打开一个有标题的会话，并检查 `npm run verify` 是否通过。 |
| 标题列表缺内容 | 标题必须能被 `marked` 识别为 CommonMark/GFM heading（ATX 或 Setext）；代码围栏内不算。见上方已知差异。 |
| 点击后提示找不到/超时 | 确认对应回复仍在会话里且 Chat 能加载它；若标题被折叠，先展开对应的工作过程再试；`loadThrough` 失败时通常稍后重试即可。 |
| 点击后提示仍折叠 | 展开该 turn 的“工作过程”或步骤分组；目录会重新计算当前高亮。 |

## 版本与命名

- 插件目录：`dsh-session-panel-toc`；包名：`@local/dsh-session-panel-toc`；Loader entry id / `cordis.patch.yml` id：`dsh-session-panel-toc`；会话投影 key：`sessionPanelToc`。
- 插件版本：`0.1.0`。行为、接口或契约变化时按 SemVer 提升版本号；`engines.dsh` 与 `peerDependencies["@deepseek-ai/dsh"]` 均以运行版本 `0.3.0-rc.2` 为下界（`^0.3.0-rc.2`）。

---

## 许可证

MIT License，详见 [LICENSE](./LICENSE)。
