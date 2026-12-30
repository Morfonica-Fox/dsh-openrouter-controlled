# dsh-openrouter

> 仓库：<https://github.com/Morfonica-Fox/dsh-openrouter-controlled> · 许可证：[MulanPubL-2.0](LICENSE) · 作者：Morfonica_Fox协作DeepSeek V4.1 Flash 1214

给 DeepSeek Harness 增加一个 **OpenRouter** 模型路由、配套的两个界面，以及 4 个子智能体工具（`subagent_spawn` / `subagent_inject` / `subagent_stop` / `subagent_progress`，见下文）：

- **设置 → OpenRouter**：填 API Key、改接口地址、看路由注册状态。
- **对话框 → 模型菜单 → OpenRouter**（`Routing & parameters` 一行）：打开 `OpenRouter Controlled` 控制面板。

模型选择器里只出现一个供应商 **OpenRouter Controlled**，下面只有一个模型 **Configured**。选中它，就表示「按面板里配置的模型与供应商路由」——真实模型只在面板里挑，选择器不会被四百多个模型刷屏。老会话里记录的 `provider/model` 仍然照旧解析。

OpenRouter 路由默认注册为 **`openrouter-routing`**：`openrouter` 这个名字在配了 OpenRouter 的 profile 里属于 `llm-pi-ai`，抢它会让那个插件激活失败。想让自己这份成为唯一路由，把 `provider` 改成 `openrouter` 并删掉 pi-ai 里的 openrouter 路由。

## 控制面板

一个可滚动的单页，从上到下三段：

**JSON Force Write**

一个 JSON 输入框，内容最后合并进请求体，因此优先级最高：可以覆盖 `model`、`provider`、采样参数，也可以加面板没有直接暴露的字段，例如：

```json
{ "provider": { "options": { "openai": { "max_tokens": 1000 } } } }
```

`provider.options` 是 OpenRouter 官方的按供应商透传字段；`debug.echo_upstream_body: true` 会让流开头回显真正发给上游的请求体。对象递归合并，数组整体替换。JSON 非法时 Save 直接禁用，避免把路由写坏。

**Sample Arguments**

按官方参数文档（`docs/api-reference/parameters`）提供的字段，每个左边一个勾选框，只有勾上的才进请求体：

| 参数 | 范围/取值 |
|---|---|
| `max_tokens` | 整数 ≥1（输出上限；勾选后覆盖 Harness 自己的预算，不再同时发 `max_completion_tokens`） |
| `temperature` | 0–2 |
| `top_p` / `min_p` / `top_a` | 0–1 |
| `top_k` | 整数 ≥0 |
| `frequency_penalty` / `presence_penalty` | -2–2 |
| `repetition_penalty` | 0–2 |
| `seed` | 整数 |
| `top_logprobs` | 0–20 |
| `verbosity` | low / medium / high / xhigh / max |

**采样参数（含推理等级与 verbosity）现在是每个模型卡片里独立配置的**：展开某个模型后，在它的供应商列表上方出现该模型自己的采样面板，改动只写进 `perModel[model].sampling / .reasoning`，不影响其它模型。输出去紧凑了三列布局。没有自己配置条目的模型（升级前保存的文档、或从没展开过的模型）继承旧的根级 `sampling / reasoning` 作为回退，所以旧行为不丢。

两行特殊控件的可选项**跟着该卡片的模型走**，读的是 OpenRouter 模型目录的声明而不是写死的列表：

- 推理等级的候选 = `off`（不发送 `reasoning`，走模型默认）+ 该模型 `reasoning.supported_efforts` 里声明的等级（按 none→minimal→low→medium→high→xhigh→max 排序）。例如 DeepSeek V4.1 Flash 只声明 `max/high/low/none`，就不会出现 medium/xhigh/minimal；Gemini 才有多档。模型没声明任何等级时只给 `off` 并提示。
- verbosity 仅当模型的 `supported_parameters` 里有 `verbosity` 才出现可选胶囊（low/medium/high/xhigh/max 是 OpenRouter 文档的枚举）；没有该参数的模型（DeepSeek 就没有）直接显示「不支持」。
- 切换主模型/刷新目录后，如果当前存的等级新模型不支持，会自动回退到该模型的 `default_effort`（没有就 `off`）；新模型不支持 verbosity 时自动把它关掉。保存时把校正后的值写进 state。
- 发送前 `buildRequestBody` 还会按模型目录再校验一次（adapter 通过 `modelInfoFor` 传入）：不支持的等级会换成模型默认等级或丢弃，不支持的 verbosity 直接不发——所以手动改 state 也不会把模型不支持的档位发出去。

模型在选择器里只提供 `Configured` 一个选项，它代表这里选定的值；选 `off` 就不发 `reasoning` 字段。

**Model Select**

- 顶部搜索框按 id / 名称过滤，勾选框把模型加入或移出**候选列表**。
- 已勾选的模型排在前面，可拖动排序，顺序会保存；未勾选的模型不可拖动。
- 点开任一模型看它的供应商表（列：勾选、供应商与属性、Input / Mtok、Output / Mtok、Cache Read / Mtok、Audio Cache / Mtok、延迟、吞吐、可用率）。价格是按端点 `discount` 折算后的每百万 token 美元价；延迟（端点返回的是毫秒，界面 <1000 显示 ms，否则显示秒）与吞吐取端点统计的 `p50`；可用率取 `uptime_last_30m`。
- 供应商仍然是**按端点**开关：每个端点（含 `Standard/Priority/Flex/Ultrafast` 变体）一个勾选框，默认全开；勾选结果就是发给 OpenRouter 的 `provider.only` 列表，所以「只允许 Priority 端点」这种细粒度是可以表达的（`google-vertex/global/priority` 会原样发出）。全开时不发 `provider.only`。
- **选中的供应商总是排在未选中的之上**（两组各自保留拖动后的相对顺序）；拖到另一组边上也只会在本组内换位。
- 供应商之间可拖动排序：**选中供应商的排列顺序会作为请求体的 `provider.order` 发送**（provider slug，去重后按首次出现排序，只含选中的供应商），所以拖动调整的就是 OpenRouter 实际优先尝试的供应商顺序；未选中的供应商不会进入 `provider.order`。全部勾选（没有允许列表）时，拖动过的整份顺序仍作为 `provider.order` 发出；没拖过且全部勾选时没有 `provider` 字段。
- 属性标签：tier 文字标签 `[Standard]` / `[Flex]` / `[Priority]` / `[Ultrafast]`（Standard 保持纯文字），政策标签带图标，读自 OpenRouter 模型页的数据（公开 REST 接口不提供政策字段，插件用一次 `RSC: 1` 请求取模型页里的端点数据，缓存 10 分钟）：`[无数据保留]`（`data_policy.retainsPrompts=false` 且 `safetyRetention=false`，或 tag 带 `zdr`）、`[保留不训练]`（`retainsPrompts=true`）、`[用于训练]`（`training`/`trainingOpenRouter`）、`[合规审查]`（`requiresUserIDs`）、`[临时供应商]`（`is_provisional`）、`[仅限 BYOK]`（`is_byok_only`）、`[不可用]`（`status≠0` 或 `is_disabled`）。字段没给时显示为未知，不瞎猜。
- 图标直接取自 OpenRouter 网页使用的 Lucide 字形（shield-check / shield-half / search / flask-conical / file-clock / lock / circle-question-mark / zap），24×24、stroke 2，跟随文字颜色。
- 筛选条在**每个模型卡片内部**（供应商表格上方，不是模型列表上方）：区域单选（不限 / EU / US）+ 保留 / 训练 / BYOK / 临时 四组勾选，按模型独立保存为 `perModel[model].filters`。它们既是视图过滤，也会**收窄该模型的允许列表**：例如全选后只留 EU，则发出去的 `provider.only` 就是该模型所有 EU 端点；未知政策的端点不会被隐藏。
   - 区域单选同时决定**区域主机**：请求用主模型（路由的第一项）卡片里选定的区域（`eu.` / `us.`），主模型没选区域时回退旧的根级 `region`。
   - 采样参数、推理等级、筛选状态都随模型条目一起保存（`perModel[model]`），在 `lib/state.js` 里 `normalizeState/mergeState` 负责校验与合并。

**请求体预览**（面板最底部）

只读、可选中/复制的输入框，实时（防抖 350ms）显示当前参数下合成的请求体：`model`、`models` 兜底、`provider.only`/`order`、`reasoning`、`max_tokens`/采样参数、`verbosity`，以及最后合并的强制 JSON。它由 Host 用同一条 `buildRequestBody` 生成（`POST /openrouter/preview`），所以和真正发出的请求体完全一致；预览用一条示例用户消息，不含 Harness 自己的 token 预算与真实对话。

**底部按钮**：`Save`（写入状态文件）、`Export`（导出 JSON）、`Import`（导入 JSON，覆盖整份配置）、`Open Configure Dir`（打开状态文件所在目录）、`Exit`。有未保存修改时退出会先询问。

## 请求怎么发

1. 模型选择器选中的 `Configured` 代表「按面板配置」。面板候选列表的第一项是主模型，其余按顺序作为 `models` 兜底；列表为空时请求直接以 `INVALID_CONFIG` 失败并提示去面板勾选模型（不会把 `configured` 这个字符串发给 OpenRouter）。
2. 发给 OpenRouter 的供应商控制是两个字段：
   - `provider.only`：面板里「允许」的端点列表（端点 tag 原样保留，如 `google-vertex/global/priority`，不是只有 base slug）。全部允许时不发送 `provider.only`；一个都不允许时请求以 `INVALID_CONFIG` 失败并在面板里提示。
   - `provider.order`：按面板中**选中的供应商的当前排列顺序**换算成 base provider slug 并去重（`google-vertex/global/priority` → `google-vertex`）。有允许列表时它只含被允许的供应商：先按拖动顺序，其余被允许但还没排到的按允许列表顺序接在后面；没有允许列表时按拖过的整份顺序发出。没拖过且没有允许列表时不发 `provider.order`。
   - **不再发送** `provider.ignore`、`provider.sort`、`allow_fallbacks`、`data_collection`、`require_parameters`：账号级隐私设置已经在筛选供应商池，请求级 deny 列表叠加它会产生 `All providers have been ignored`（HTTP 404）。
   - 区域/保留/训练/BYOK/临时 既过滤视图，也把该模型的允许列表收窄到"符合条件的端点"；拖动顺序现在决定 `provider.order`。区域单选另外决定请求发往官方主机还是 `eu.` / `us.` 区域主机。
3. 采样参数按勾选写入请求体，最后合并强制 JSON。

> 注意：OpenRouter 的 `provider` 是请求级设置。候选列表跨多个模型时，主模型的允许列表会作用到兜底模型上；需要严格按模型限制时，把候选列表收敛成一个模型。

## 子智能体工具（Tool calls）

插件还向主 Agent 注册 4 个工具，用来指挥它自己的子智能体树。它们全部经由 Harness 原生的 `subagents` 服务执行，不另起一套调度：

| 工具 | 作用 | 参数 |
|---|---|---|
| `subagent_spawn` | 开一个子智能体（后台跑，马上返回名字；结束时原生运行时会照常发完成通知） | 必填 `prompt`、`description`；可选 `name`（短名，唯一）、`mode`：`spawn`（默认，全新上下文）或 `fork`（继承父会话已完成的轮次） |
| `subagent_inject` | 直接给子智能体注入提示词：在跑的会在下一步收到，空闲的会被唤起新的一轮；只返回 `messageId`，不等回复 | `agent`（`subagent_progress` 里的名字，如 `reviewer` 或 `reviewer/checker`）、`message` |
| `subagent_stop` | 立刻让子智能体停下当前工作：中断请求被接受即返回，不等它安静下来。本地（spawn/fork）子智能体保留会话，可再用 `subagent_inject` 唤醒；它自己开的子智能体不受影响；外部子智能体则永久停止 | `agent` |
| `subagent_progress` | 读目前进度：不带 `agent` 时列出整棵子智能体树每个成员的 `running` / `inactive` 状态、描述和共享容量 `running/limit`；带 `agent` 时再附上它最近一条助手输出（过长会截断）与计时（当前回合已运行多久、之前回合耗时等，来自 `subagentTiming` 投影） | `agent`（可选） |

约束仍然归 Harness 原生设置管：

- 这些工具只在 `tools` / `subagents` / `agents` 服务都在线时注册；子智能体服务没挂就没有这些工具。
- `subagent_spawn` 遵守 Host 的 **子智能体 → 运行限制 → 最大递归深度**（`subagent.maxDepth`）：设为 0（「禁用子智能体」）时直接拒绝；调用者自己的委派深度已到上限时也拒绝。`subagent_inject` / `subagent_stop` 只能作用于调用者自己的后代（`resolveName` 查树，`interrupt` 做祖先鉴权）。
- 并发上限仍是原生的 **子智能体并行数量上限**（`subagent.maxActiveSubagents`，默认 8）：`startActivation` 在共享池满时拒绝新的启动；本插件不另设计数器，也不绕过它。
- `subagent_stop` 是请求式中断：返回 `accepted: true` 只说明中断信号被接受；`inactive` 只说明没有回合在跑，不代表成功或失败。

## 配置

```yaml
- id: openrouter
  name: dsh-openrouter-controlled
  config:
    enabled: true                       # false 时不注册路由，界面仍可用
    provider: openrouter-routing        # 首选路由名（不抢 llm-pi-ai 的 openrouter）
    fallbackProvider: openrouter        # 首选名被别人占用时改用它（并被状态栏写明）
    apiKeyEnv: OPENROUTER_API_KEY       # 凭据名；设置页写入这里，环境变量是兜底
    catalogNetwork: true                # false 时一律不联网，只用磁盘缓存/内置列表
    appName: DeepSeek Harness           # 可选：x-title 归因头
    appUrl: https://github.com/deepseek-ai/deepseek-harness   # 可选：http-referer
    # stateFile: ~/.dsh/storages/openrouter-state.json
```

## 数据放在哪里

| 数据 | 位置 |
|---|---|
| API Key | 凭据服务，名为 `OPENROUTER_API_KEY`，页面只显示「已保存」和掩码，永远拿不到明文 |
| 路由 / 采样 / JSON / 区域设置 | `$DSH_HOME/storages/openrouter-state.json` |
| 模型目录缓存 | `$DSH_HOME/storages/openrouter-catalog.json` |

界面与本插件通信只用它自己的 HTTP 路由 `/openrouter/*`；写请求只接受本机、且来自本页面（同源）的请求。

## 行为与限制

- 没有保存 Key 时，路由不会向 `openrouter.ai` 拉模型目录：选择器里显示内置的少量模型，保存 Key 后自动变成实时目录。打开面板只读缓存；点「刷新目录」才联网重新拉取。
- 对外请求走 Node 的 `fetch`，因此跟随 Harness 的 `HTTPS_PROXY` / `ALL_PROXY` 环境变量；`127.0.0.1` 等回环地址始终直连。
- 推理内容（`delta.reasoning`）进入 reasoning 块；工具调用参数按原始 JSON 字符串透传，参数不是合法 JSON 时请求以 `MALFORMED_RESPONSE` 失败。
- 图片按 OpenAI 兼容的 `image_url`（base64 data URL）发送，最长边 2048、单图 4 MiB 目标；附件服务不可用时退化成一行文本说明，不会让请求失败。
- 请求失败按状态码映射为稳定的错误码（`AUTH` / `QUOTA` / `RATE_LIMIT` / `INVALID_REQUEST` / `SERVER` / `CONTEXT_WINDOW_EXCEEDED`），`RATE_LIMIT` 等可被 Harness 的重试策略重试。
- 插件图标由作者提供（`icon.png`，1024×1024 PNG）；策略标签只反映目录实际给出的字段。
- 本插件不收集遥测，除上述接口地址外不向任何第三方发送数据。

## 隐私与凭据

- **API Key 不随插件发布**：插件目录、仓库、以及运行时的 `openrouter-state.json` / `openrouter-catalog.json` / `openrouter-status.json` 里都没有 Key。设置页保存时插件只调用 Harness 的 `credentials` 服务（本机落在 `~/.dsh/.credentials.yaml`，由 Harness 管理），读不到时才回退到环境变量 `OPENROUTER_API_KEY`。所以 Key 永远在插件根目录之外。
- **运行时状态不进仓库**：状态、模型目录缓存、路由状态文件默认写到 `$DSH_HOME/storages/`（默认 `~/.dsh/storages/`）。`.gitignore` 排除了 `node_modules`、`*.json` 状态文件、`.env`、凭据文件和 `.dsh/` 目录。
- **源码里没有写死的本机环境**：没有用户名、绝对路径、机器名、代理地址、token 或邮箱；默认路径都从 `os.homedir()` / `DSH_HOME` 推导。

## 作者与许可

- 作者：**Morfonica_Fox协作DeepSeek V4.1 Flash 1214**
- 许可证：**MulanPubL-2.0**（木兰公共许可证，第2版，中英文双语，以中文版为准）——全文见 [LICENSE](LICENSE)，官方地址 <http://license.coscl.org.cn/MulanPubL-2.0>。
## 开发

```sh
node --test tests/wire.test.mjs tests/subagent-tools.test.mjs tests/provider-order.test.mjs   # 离线测试：状态合并、请求体、价格/分类、SSE 解析、错误码；子智能体工具的参数校验/策略门禁；供应商拖拽顺序与选中置顶
```

测试不访问网络（`fetch` 被替换）。
