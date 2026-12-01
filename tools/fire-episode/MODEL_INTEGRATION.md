# 2026-11-18 应用补充：图像选点模式

主应用默认使用 `visual-prompt.txt` / `VisualGateway` / `fire-policy-visual-v1`。模型返回当前 RGB 地面点 `visualMove`，可单独提供疑似源像素；不再提供几何候选表或目标世界坐标。执行器仍使用模拟深度、相机位姿与已有导航地图。详见 [图像选点导航](VISUAL_NAVIGATION.md)。旧固定点与候选点网关保留为对照。以下原协议说明属于历史基线。

# 2026-11-30 异步本地任务与并行重规划

交互式应用现使用 `local-task-runtime.mjs` 为每个本地动作分配 task ID、最长 60 秒预算、进度和终态回执。普通动作运行约 1 秒后采集新三路观测并并行请求下一提议；本地技能不因网络等待而暂停，模型回包待当前技能结束后执行。动态候选模式另支持 `survey` 工具：模型可一次给出 1–2 个目标，本地执行器逐段重算观察候选、移动并保存同步三路图像，中途不调用模型，完成后把最近至多两组历史视角连同当前视角输入下一请求。历史帧保留原始 tick 和传感器信息，不能当作新鲜复核；survey 不含 suppression/report，处置或结论必须由后续模型决定。该功能不适用于默认图像像素选点模式，也不等于训练好的低层策略，调用节省尚未经过真实模型对照验证。请求期间的公开输入含 `busy`、当前技能、task ID 和 elapsed/max ticks。用户结束回合会取消正在运行的动作并记录可回放的 `task-cancelled` 事件。

执行门槛：视觉点绑定原 observationId/camera pose，最多接纳 20 秒帧龄；由模拟静态几何重新投影并从当前机器人位置规划路线。处置提议最多 30 秒帧龄，但运行前检查当前范围、视线和资源；报告提议超过 2 秒则丢弃并复观。这里的导航、风险及处置依赖模拟地图/几何，未实现在线火险小模型或真实控制。实跑证据见 [当前研究状态](../../docs/CURRENT_RESEARCH_STATUS.md#llm本地执行分层与网络延迟2026-11-30) 与 `outputs/fire_app_demo/runs/2026-11-30T10-15-04-798Z-12d981af/episode.json`。


# 多模态模型接入交接

2026-11-17 应用更新：主应用已默认启用[动态候选位置](CANDIDATE_NAVIGATION.md)，使用独立 `candidate-prompt.txt`、`candidate-gateway.mjs` 和回放格式。下文 V2 固定点协议与历史成绩仅适用于原有基线；应用中可选择“固定点位对照”。

状态（2026-11-12）：用户已提供服务信息，真实三图请求、首个模型闭环及完整 12 条开发批次已完成。当前使用用户指定网关及 `gpt-6-luna`，不是训练过的专用策略。开发结果为 8 个完成目标、4 个未确认、0 个误报完成，123 次请求均成功；完整证据以 `outputs/fire_episode_v2/model-evaluation.json` 为准。尚未启动训练或运行保留组合。

## 已实现的接入

观察台补充（2026-11-12）：`POST /api/model-inspect` 只在本地重建与实际调用相同的请求，返回系统提示词、公开状态文本、参数与图片/请求哈希，不读取凭据或发出模型请求。`model-decide` 的返回增加 `inspection` 和脱敏 `outputText`，前者来自实际发送的请求，后者只包含服务的最终消息字段。两者仅用于用户观察，不再送入模型。页面保存回合时不重复保存图片 base64 或在调用收据中重复保存 inspection；原始 trace 与回合图像仍是审计依据。

- `model-gateway.mjs` 在本地 Vite 服务端调用兼容 Chat Completions 的 `/v1/chat/completions`。实测接受三张 960×540 PNG 的 data URL、JSON object 响应和 low reasoning；请求包含 store=false，该字段不构成第三方数据保留承诺。
- `model-config.json` 只存 base URL、模型名、超时和预算；`model-prompt.txt` 是冻结提示词。服务返回模型名已记录，不能据此独立证明网关底层实际使用的模型身份。
- 密钥以当前 Windows 用户的 DPAPI 加密保存在 `%LOCALAPPDATA%/QuadrupedFireResearch/model-key.dpapi`，不在仓库。服务端通过子进程读取，前端不持有 key。用 `powershell.exe -NoProfile -File tools/fire-episode/model-credential.ps1 -Mode Status` 检查是否配置；Get 模式仅供服务端，不用于打印诊断。
- 页面新增“运行模型闭环”和“运行模型 12 个开发回合”。模型只收到白名单公开状态/历史和当前三路有效图像，不收到规则 cues、条件标签、配置、seed、评分或参考动作。无效图像为 null。
- 每次最多 1024 completion tokens、60 秒超时；每回合最多 36 次调用、单服务进程最多 450 次。没有自动重试或偷偷切换模型。解析/网络失败保留记录，由本地调度器以 unresolved 结束；来源明确记为 supervisor，不冒充模型结论。批次遇到调用失败停止。
- **历史 V2 固定基线：** 网络等待期间仿真暂停；套件中固定的仿真延迟先推进，再调用模型。V2 基线成绩只适用于该同步时间协议。当前交互式应用已采用上文的异步运行与并行请求协议，两个版本必须分组报告。
- 模型轨迹存 `outputs/fire_episode_v2/model_runs/`，请求/脱敏响应与图像哈希存 `model_calls/`。规则轨迹仍存 `runs/`，待审核规则候选不会被模型结果覆盖。

```powershell
npm run fire:episode
npm run fire:episode:test
# 完成全部模型开发回合后，检查重放、图像、实际请求与执行动作的一致性：
npm run fire:episode:evaluate-model
# 只审查目前已有的完整回合：
node tools/fire-episode/evaluate-model-runs.mjs --partial
```

评测重建实际发送的请求并核对 SHA-256，核对 provider 响应中的 JSON 动作与执行日志逐条一致。连接探针、额外冒烟回合和完整批次分别统计，不能只报告选中回合消耗。新增适配器的 6 项离线测试覆盖图片/标签隔离、非法动作/截断、错误留档、重定向拒绝与调用预算；连同原核心共 33 项通过。

协议参考：官方 [Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create) 和 [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna)。第三方服务的实际行为由连通测试和回合日志确认，未套用官方价格计算费用。

## 接入流程与后续工作

1. 根据 base URL 和模型名称确认供应商协议、图片输入限制、结构化输出能力及超时规则。不要假设所有服务都兼容某一个 OpenAI 路径。
2. 凭据仅进入本地服务端环境或本地凭据机制；不写进前端、Git、回合日志或数据集。前端不能直接携带 key 调远端。
3. 服务端从白名单后的 input 组包，用 assets.json 在本地解析 asset:SHA256 为 PNG 内容。图像路径、caseId、seed、配置、评分、未审核标签均不发送。
4. 先执行一个开发条件的图片/JSON 冒烟调用。保存脱敏请求参数、响应原文、解析动作、模型名称、时延及 token 用量（若服务返回）；按 validateAction 拒绝非法动作。解析失败不会转换成成功处置或安全结论。
5. 确定模拟时间与实际调用时延的映射，记录 capture tick、decision tick 和观测年龄。现有 D08 仅模拟固定 2 s，不能冒充模型时延测量。
6. 相同图像、地图先验、资源和时间预算下运行 12 个开发条件；保留调用失败、未确认和错误结论。冻结提示词/配置后才启用保留组合，不用保留结果调提示词。
7. 审核示范后再确定高层策略训练方法。包含失败的规则轨迹是候选资料，不直接作为行为克隆的正确答案。模型接入也不等于完成策略训练。

## 输入与输出约定

模型只收 `policyInput()` 的返回对象，包含 protocol、map、proprioception、packets、history。history 是最近 20 个公开动作和执行回执；当前接口不自动附带历史图片。若研究时序记忆，应新增有预算的图像历史或显式状态记忆，并记录同等资源消耗。

packets 的有效性与年龄不能忽略；未见和缺帧均不是安全证据。热图表示几何表面相对热状态，不是温度。任务目标是选择下一动作，信息不足时允许 wait、换位或 report unresolved。

响应为单个严格 JSON 动作（不额外附带说明字段）。可选格式：

```json
{"type":"moveTo","viewpoint":"inspect"}
```

```json
{"type":"suppress","target":"tv","duration":5}
```

```json
{"type":"report","conclusion":"unresolved"}
```

完整枚举和时长边界以 protocol.mjs 为准。示例仅说明语法，不是对 sample-request.json 图像的答案。

## 证据位置

- `outputs/fire_episode_v2/evaluation.json`：本地开发结果、选中日志、历史日志、来源校验。
- `outputs/fire_episode_v2/candidates/sample-request.json`：离线请求样本。
- `outputs/fire_episode_v2/candidates/review.json`：独立审核资料，不是模型输入。
- `tools/fire-episode/suite-manifest.json`：开发/保留分组冻结清单。

独立房间与独立火场过程、真实 RGB/热像标定和真实机器人验证仍待后续建设；参数保留组合的成绩不能替代这些证据。

## 下一版实现合同

**状态：2026-11-30，在线分层运行原型已接入，研究组件仍分阶段。** 既有 `task-ledger.mjs`、`observation-memory.mjs` 和 `protocol-v3.mjs` 继续用于离线账本与上下文审核；交互式应用另以 `local-task-runtime.mjs` 管理动作生命周期，并在动作中途并行请求下一提议。动态候选模式已加入有界两目标 `survey` 计划和历史图像回传；仍未实现任意多步任务计划、持续火险监控、训练好的低层策略或真实 Go2 执行。调查计划是否减少总模型调用/token 尚未实测。研究理由、消融和优先级见 [当前规划第 4 节](../../docs/CURRENT_RESEARCH_STATUS.md#4-参考-supernav-后的研究规划与实现路线)。冻结 V2 基准代码、成绩和时间协议未改。

离线命令为 `npm run fire:context:audit`、`npm run fire:context:test`、`npm run fire:context:review`（8207）。`npm run fire:context:diagnose` 单独检查现有世界的状态转移，不渲染图像。V3 产物在 `outputs/fire_episode_v3/`，改动前的 V2 快照在其 `source_snapshots/pre-context-2026-11-16/`。

连续热状态实验原型独立位于 `episode-v3-thermal.mjs`，日志 schema 为 `fire-episode-v3-thermal-prototype`，不能交给 V2 回放器或当作 V2 基准。其 `fields()` 输出仍是相对热状态；`proprioception()` 不暴露新增热时间常数或隐藏状态。`npm run fire:thermal:diagnose` 只运行状态脚本与重放，尚无图像请求。后续接入必须显式记录环境版本，并分开比较“记忆改动”与“环境改动”。

当前离线输入由 `buildContext()` 从已登记图像及执行账本重新构造；`buildContextRequest()` 同样内部重建输入，不接受客户端整段上下文作为权威数据。图片引用由回合标识、采集元数据和内容哈希生成，复建稳定；只在当前索引中解析，不能指定路径、远端图片或其他回合引用。账本接收完成的执行事实，调用者必须按执行顺序流式追加；不能先载入未来动作再回查过去的同一 tick。

`contexts.jsonl` 为无评分的拟议输入；`review.json` 含事后真值和实际动作，仅供审核。候选均未获人工批准；页面中的动作来自旧回合，未曾使用新增上下文。请求预览使用原 V2 提示词作离线组包校验，尚未冻结或验证正式 V3 实验提示词。组件不得被描述为已改善模型决策或已训练。

### 模块边界

借鉴 SuperNav 的 runtime/methods/backends/evaluation 职责划分，在现有入口逐步抽离，不引入整套外部运行栈。

| 当前实现 | 拟议改动 | 边界 |
| --- | --- | --- |
| `viewer.mjs` 的 `modelBaseline()` | 抽出 `agent-loop.mjs`，接受 observe/act/save 适配器 | 调度与页面解耦；图像仍来自真实渲染 |
| `protocol.mjs` 的 `policyInput()` | 独立 `protocol-v3.mjs`，定义上下文及工具合同 | 保留 V2；服务端重新构造白名单，不信任前端整对象 |
| 最近 20 条动作历史 | `task-ledger.mjs` 从公开回执重建持久事件摘要 | 不接收 Episode 实例、原始完整日志或评分器 |
| 只上传当前图像 | `observation-memory.mjs` 索引已公开观测 | 索引限本回合，图像 ID 与哈希绑定；模型不能指定任意文件路径 |
| 一次调用直接出动作 | 先保留此方式；学习阶段另设 `perception-adapter.mjs` | 结构化感知与动作分离是新的实验组，不暗中替换旧基线 |
| `episode-v2.mjs` / Navigation | 通过 `tool-executor.mjs` 返回规范回执 | 不能返回源活动、隐藏效率、余热真值或成功评分 |
| `model-gateway.mjs` | 版本化请求组装、验证与上下文哈希 | 保留凭据隔离、预算、不重试和原始响应证据 |
| `evaluate-model-runs.mjs` | 新版本评测器读取显式实验组和来源快照 | 模型提议、实际执行和独立评分分别保存 |

实施代码改动前，保存 V2 所依赖源码、prompt/config 和 schema 的内容快照及哈希；旧轨迹应能由对应版本检查。不能用新请求构造器重算旧请求，再把差异解释成旧实验失败。下一版使用独立输出目录，历史结果保持原样。

### 任务账本与历史观测

账本首先只记录执行事实：已访问位置、失败移动、实际处置目标/时长/消耗、最后执行时刻、待复核事项。第一次处置结束后写入 `verificationPending`，不写入 `controlled` 或 `suppressed`。同一失败位置在地图/起点变化后可以重新考虑，不能永久拉黑。

视觉解释后续单独存为 `evidenceClaims`：包含目标引用、观测结论或 unknown、支持与冲突图像 ID、生成方法版本。解释可以被修正；结构化格式并不能消除模型的视觉误判。校验器检查字段、引用与时间，语义正确性另由人工或评测验证。

图像引用至少保存 `observationId, sensorId, captureTick, pose, sha256, valid`。服务端在本回合可信索引中解析引用；不能只验证前端传入的字符串就认为图片有效。首次建设索引时要建立服务器侧回合登记，绑定采集图像与请求，不能把包含隐藏状态的完整 Episode 日志当索引输入。

首个记忆实验使用自动选取的有限历史时刻，不新增模型工具轮次；之后才单独比较 `recall_observation(observationId)`。选择规则依据公开动作/时间，不按事后评分优选帧。必须覆盖：

- 当前三路有效图和历史图明确标注传感器与时刻；历史图不能计作新的复核采样。
- 缺帧保持缺帧；旧图可以帮助解释趋势，但不能填成当前有效图。
- 换位、相机姿态变化时不直接做逐像素温差；没有配准时仅做带不确定性的语义对比。
- 复核的两次观测必须是不同采集时刻，遵循冻结的时间间隔、年龄和目标可见性规则。
- 检索、摘要、感知和决策请求都计入总预算，记录实际图片数、token 与延迟。

### 工具合同与完成判定

第一阶段沿用当前五种执行动作。新增的内部工具能力按顺序实现：

1. `query_navigation()`：从已声明的几何地图和公开位姿返回命名候选的可达性、路径代价、地图版本及诊断。几何信息是共同先验；不提供火情真值、最佳处置点标签或未观测的热风险。
2. `recall_observation()`：按本回合 ID 返回原始公开观测；不推进世界、不算一次新观测，独立限制检索次数。
3. `navigate_to_image_point(observationId, sensorId, u, v)`：后续可选。坐标归一化到 [0,1]，绑定对应相机/位姿/深度，先检查引用与投影，再规划到可达观察点。返回实际投影/目标、到达或失败原因以及新观测引用；没有有效深度时返回失败，不伪造三维位置。

导航、观测和抽象处置的回执应有 `ok, reason, startedTick, endedTick, used, observationIds`，可附公开的路径/位姿诊断。动作确实结束后再给回执；`skill-executed` 只表示动作已执行。复核指导不应自动执行额外处置，策略须根据新的证据选择动作。

任务指导可以版本化为观察、处置后复核、导航受阻恢复三个文本模块。它们是给模型的操作指导；`suppress` 是改变仿真状态的抽象技能，两者分别记录。增加指导也须单独消融，不能称为完成训练。

报告流程保存 `proposedAction` 与 `executedAction`。若约束层因引用无效、证据过期或预算不足拒绝提议，记录原因与来源；不静默改成成功。终止声明的语义正确性由独立评分器核对。执行层不能读评分器来决定是否允许结论。

### 开发验证与实验开关

新增实验配置至少记录 `protocolVersion, policyKind, perceptionVersion, memoryMode, guidanceVersion, navigationMode, clockMode` 以及全部预算。每次运行保存实际解析后的配置和源码哈希；不能仅依靠文件名辨认实验组。

首批验证是离线合同测试：账本按公开事件重建；未来帧/跨回合/任意路径拒绝；缺帧不能变为当前有效低热；评分字段不能经摘要或工具返回泄漏；重复读取不满足两次采样；失败移动有恢复机会；模型提议与实际动作可追溯。然后再做浏览器集成与 E1 真模型对照。

既有轨迹能检查事实重建、取图和输入隔离，但不能替代改变策略后的闭环评测。新的历史图片输入是否改善 D09、减少多余处置，以及是否损害 D02/D04，都要由新回合证明。新工具、分角色感知和连续时间模式分别启用，避免一次改动混入多个变量。


## 已接通的实验回合登记（2026-11-16）

8208 独立渲染实验通过 `ContextSession` 按顺序接收 initial capture → completed execution → next capture。回合由服务器分配不含条件语义的 UUID；地图版本绑定，回执须连续，资源和位姿与后续采集一致。`ObservationMemory` 持有原始 PNG，`TaskLedger` 仅接收公开执行事实。完整 Episode 只在保存时进入独立回放/审计路径，不传给上下文构造器。

三路图像来自实际 PlayCanvas 采集。五组成对实验已保存 90 份上下文及精确请求哈希，并用磁盘 PNG 和账本全部重建。历史仍使用原事件锚点选择；当前阶段未修改 `protocol-v3.mjs` 或既有离线数据。新 `model-prompt-v3-preview.txt` 增补当前/历史、引用和待核验语义，仅是本地预览草稿，未冻结为正式实验提示词。

此服务器没有 `/api/model-decide`、不加载 DPAPI 密钥、不发起 provider 请求；因此没有模型输出。协议名称仍为 `fire-policy-v3-offline`。8206 实际模型循环和原提示词完全未改。服务器信任本机仿真传感器，不是硬件证据认证服务。

[成对图像证据](../../outputs/fire_episode_v3/thermal-render/2026-11-16T03-36-31-645Z-22992b3b/README.md) 显示，固定处置前/首次处置后图像会遗漏最近低点。须先在共同图像预算下对照选图方案，再接入带总调用/token 上限与独立来源快照的实验传输。不能从 90 份请求预览宣称记忆提升了策略。


## 主应用案例工作区（2026-11-17）

`demo-viewer.mjs` 通过主应用同源 `/fire-demo-api/model-info`、`model-inspect`、`model-decide` 调用相同的 ModelGateway。Vite 开发端口 5173 与生产预览端口 4173 均挂载这些接口；主应用合成案例可从登录页进入，不开放用户监控数据。API 仅接受指定 localhost/127.0.0.1 Host 和匹配的 Origin。

单回合沿用 36 次上限，应用服务进程最多 90 次；网络等待冻结仿真。自由展示相机不属于传感器枚举，服务端仍强制校验三个有序包，缺帧显式标记，最多 20 条公开动作回执。连续热环境不会自动启用历史图输入，提示词沿用 V2。

新调用审计与回合输出分别位于 `outputs/fire_app_demo/model_calls/`、`outputs/fire_app_demo/runs/`，与原基线分开。PNG 校验、完整状态回放比较、来源快照随保存记录。没有模型服务的静态安装环境可运行脚本、下载日志，但真实模型入口禁用；Windows 安装包尚未接入独立模型服务。
