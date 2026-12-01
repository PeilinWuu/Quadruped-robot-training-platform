# 室内火情回合与研究工作台 (`tools/fire-episode/`)

> **目录文件分组速查**（为保证 `demo-plugin.mjs` 保存回合时的 37 个源码 SHA-256 校验与旧版评估兼容，核心 `.mjs` / `.txt` / `.json` 文件名保持原样不变）：
> - **当前主工作台（`5173` 默认入口）**：`demo.*`、`local-task-runtime.mjs`、`local-perception.mjs`、`local-vision-worker.py`、`perception-adapter.mjs`、`demo-model.json`
> - **动态候选与 `survey` 导航（当前规划实验主底座）**：`candidate-*`、`survey-executor.mjs`、`prepare_candidates.py`
> - **图像像素选点导航**：`visual-*`、`prepare_visual_geometry.py`、`verify_visual_runs.mjs`
> - **保留基线与离线审计（`8206` / `8207` / `8208`）**：`episode*.mjs`、`protocol*.mjs`、`model-gateway.mjs`、`model-prompt*`、`context*`、`task-ledger.mjs`、`observation-memory.mjs`、`thermal-lab*`、`suite*`、`evaluate-*`

2026-11-18 应用更新：主应用默认启用[图像选点导航](VISUAL_NAVIGATION.md)。模型选择当前 RGB 的地面像素，执行器使用模拟深度与已有完整导航地图转换为可达落脚点；疑似火源另行标注。旧候选点/固定点保留对照；脚本与规则在对照模式运行。新协议和日志独立，未训练导航模型。

2026-11-17 应用更新：主应用已默认启用[动态候选位置](CANDIDATE_NAVIGATION.md)，使用独立 `candidate-prompt.txt`、`candidate-gateway.mjs` 和回放格式。下文 V2 固定点协议与历史成绩仅适用于原有基线；应用中可选择“固定点位对照”。

已接入真实多模态模型的本地实验环境，复用 V04 公寓、V05 电视 Pyro、Go2 官方网格。固定 RGB、机载 RGB、机载合成热像在统一时刻采集；高层策略选择观察位置、抽象处置、等待或报告结论。原 React/Tauri 主程序仍使用 office_01。

## 运行

```powershell
npm run fire:episode
# 打开 http://127.0.0.1:8206/
npm run fire:episode:test
npm run fire:episode:build
node node_modules/vite/bin/vite.js preview --config tools/fire-episode/vite.config.mjs
# 浏览器完成 12 个开发回合后：
npm run fire:episode:evaluate
```

开发和生产预览二选一，均监听本机 8206。V2 日志/PNG 位于 `outputs/fire_episode_v2/runs/`；静态资产和构建目录继续复用 `outputs/fire_episode_v1/`。评测针对完整规则轨迹，手动保存的诊断日志不属于自动批次。V1 验证命令 `npm run fire:episode:verify` 和 [历史说明](README-v1.md) 保留。

## 实时观察台

2026-11-12 新增。打开页面即可同时观察固定摄像头 RGB、机器狗第一视角 RGB 与相对热像；点击各画面的“放大”查看快照。三路实时预览轮流刷新，各自显示仿真时刻；决策采集时预览短暂停留，遮罩分析画面不会显示给用户。热像缺帧时显示缺帧，不继续冒充有效视频。

右侧“模型输入与输出”与实时画面分开：

- 每轮保留模型实际输入的三路同步快照、采集/决策时间、机器人状态和最近 20 条公开动作历史。
- 可展开服务端核对的系统提示词、公开状态、请求参数、请求 SHA-256 和图片哈希。
- 显示服务实际返回的最终消息、用量和时延，再显示实际动作与执行回执。解析失败也保留原始最终消息；不显示或编造内部思考过程。
- 用轮次下拉框或前后按钮回看；取消“跟随最新”后，新动作不会覆盖正在查看的旧轮次。

“查看当前输入”只调用本地核对接口，不加载密钥、不请求模型、不消耗模型调用预算。页面初次载入和切换场景时也会自动生成一次这种输入预览。

点击“运行模型闭环”开始真实调用。“每步后暂停”在当前请求/动作完成后暂停；“执行下一步”只推进一个决策轮次，再次暂停；“继续连续运行”恢复自动循环。“结束本回合”等待当前请求和动作结束，以明确标为 supervisor 的 unresolved 保存退出，并停止后续批次；不会把用户中止伪装成模型结论。等待网络和人工暂停均不推进仿真时间。

输入输出回看保留在本页当前回合内，刷新或重置会清空面板；完整请求证据、回合动作和 PNG 仍按原有路径保存。此改动不增加模型的历史图像输入、不修改提示词或决策策略，也不是 SuperNav 视觉点导航的实现。

观察台改动前的源码已保存至 `outputs/fire_episode_v2/source_snapshots/pre-observer-2026-11-12/`，含逐文件哈希。原 12 条开发评测和验证报告保留原样；新源码的单回合 UI 验收不能冒充重跑全部开发条件。旧评测器按当前源码哈希筛选运行，因此不能直接用观察台源码重生成旧版本的完整 12 条评测；复核旧批次时需使用其对应的来源快照。

观察台验收：35 项测试、生产构建与前端 TypeScript 检查通过；浏览器验证了并排画面、输入预览、真实输出、暂停/单步/结束、历史轮次和图片放大。3 次真实调用用于单步及用户中止检查；另一个完整 D01 回合通过，17 次调用、51.30 s 仿真时间、资源 15。合计 20 次调用、服务报告 90,761 tokens。两条轨迹均通过请求/图片哈希、响应动作和世界重放核对；完整回合源码匹配最终实现。此结果是界面集成验收，不替代原开发基准。详见 [observer-validation.json](../../outputs/fire_episode_v2/observer-validation.json) 和 [页面截图](../../outputs/fire_episode_v2/observer_console_preview.jpg)。

## 当前验证（2026-11-12）

2026-11-16 新增离线证据复盘入口，不改变下述 V2 基线：

```powershell
npm run fire:context:audit
npm run fire:context:test
npm run fire:context:review
# http://127.0.0.1:8207/
npm run fire:context:diagnose
```

复盘页关联原始 24 个回合、275 个决策点，可按追加处置/不可达/热像缺帧筛选，查看当前、处置前和处置后的原始三图、执行账本与回执。新增上下文尚未用于在线决策；历史动作不能当成它的实验结果。人工审核保存在当前浏览器，导出文件绑定来源产物哈希，默认不批准进入训练。刷新审计会重新核对来源；若来源或审计内容改变，旧审核不会自动套用到新版本。

详见 [离线审计](../../outputs/fire_episode_v3/context-audit/README.md) 和 [转移模型诊断](../../outputs/fire_episode_v3/transition-diagnostic/README.md)。当前全套核心/网关测试加新合同及审核导出测试共 48 项通过；没有新增付费调用或训练结果。

另有独立的[连续相对热响应原型](../../outputs/fire_episode_v3/thermal-prototype/README.md)：`npm run fire:thermal:test` 运行 6 项测试，`npm run fire:thermal:diagnose` 对比 V2 与原型的 5 组脚本。它消除了复燃时将热状态直接设回 1 的跳变；尚未连接渲染器、模型或正式评测，不改变 8206 的 V2 行为。现有全部相关测试合计 54 项。

原 27 个核心/协议测试加上 6 个模型适配器测试，共 33 项通过，生产构建和前端 TypeScript 检查通过。规则基线在实际浏览器执行 12 个开发条件，8 个完成目标、4 个未确认、0 个误报完成。保存 451 张 PNG 和 5 条热像缺帧记录。6 个预先保留的参数组合未执行。

用户提供服务信息后，已接通 `gpt-6-luna` 的真实图片/JSON 接口及闭环。页面可单独运行规则或模型；模型开发结果见 [model-evaluation.md](../../outputs/fire_episode_v2/model-evaluation.md)，不把首次连通或单回合通过当成稳定性能。尚未训练。

完整表见 [评测报告](../../outputs/fire_episode_v2/evaluation.md)，机器可读结果见 [evaluation.json](../../outputs/fire_episode_v2/evaluation.json)。选中回合逐一检查源文件/资产/PNG 哈希、时间同步、决策历史和重放。跨 Chromium/Node 的连续渲染字段允许 1e-12 的 Math.exp 浮点误差；离散时间、资源和评分严格一致。重放不是跨 GPU 逐像素重渲染证明。

未确认原因均保留：

- D03 技能效率为零，三次尝试后保留未确认。
- D06 遮挡移除后，固定 RGB 初始背景差分将新露出的暖色背景持续算作活动。目标可见像素从 0 变为 8827；热状态已下降，规则仍无法确认。遮挡扰动确实进入图像，但这个条件没有验证成功。
- D11/D12 同一灶台出现异常扩展后分别执行一次/两次处置，源已被抑制；0.50 m 机载热相机的炉头视线被台面挡住，不能完成热复核。没有抬高相机或移除台面。

这些是同场景开发检查，不是统计泛化性能。暖色灶台扩展是新增的程序化三维任务扰动，不是新 Pyro 过程或物理火灾数据。

## 模块与协议

|文件|作用|
|---|---|
|`episode-v2.mjs`|固定 0.05 s 时间、资源/剂量转移、评分、延迟和重放|
|`protocol.mjs`|策略输入白名单、图像年龄和严格动作校验|
|`suite.mjs` / `suite-manifest.json`|冻结的 12 开发 + 6 保留条件及 seed|
|`policy-v2.mjs`|只读图像统计和公开机器人状态的手写基线|
|`viewer.mjs` / `stove-anomaly.mjs`|真实图像采集、三维显示、批次和记录|
|`observer.mjs` / `observer.css` / `index.html`|三路实时预览、逐轮模型输入输出、单步控制与图像放大|
|`evaluate-suite.mjs`|回放/资产验证、开发评测和待审核示范导出|
|`model-gateway.mjs` / `model-config.json` / `model-prompt.txt`|服务端图片调用、冻结配置/提示词、预算与脱敏留档|
|`evaluate-model-runs.mjs`|模型响应与执行动作对照、实际请求重建、回合评测与用量汇总|

`policyInput(proprioception, packets, history)` 默认不含手写视觉统计。无效包保留时间和缺帧标记，image 为 null；有效图像保留尺寸、位姿、投影/视图矩阵和相对热像类型。输入不含 caseId、配置、seed、世界状态、评分或日志路径。仅规则基线显式打开 includeCues；它使用已知几何区域掩码和颜色变化统计，不是学习模型。

动作只有 `moveTo(viewpoint)`、`wait(duration)`、`suppress(target,duration)`、`report(conclusion)`、`stop()`。严格拒绝额外字段、未知动作和非有限时长。处置回执只说明技能执行完毕，不向策略透露隐藏效率或成功。策略须观察之后的图像。

三路传感器在同一暂停 tick 顺序采集。D08 在决策前推进 2 s，旧观测时间戳保持不变；这是配置的仿真延迟，不是真实 API 延迟测量。正常结论至少等待公共 12 s 观察窗口；当前缺帧/遮挡不能被旧低热观测替代。controlled 需可见低热间隔复核及独立真值条件。

## 待审核数据与模型边界

导出目录 `outputs/fire_episode_v2/candidates/`：

- `steps.jsonl`：152 条未审核候选，仅 `input` 是未来模型输入；`output` 是规则动作候选，不能自动认定正确。
- `review.json`：逐条审核队列与回合结果，全部 eligibleForTraining=false，包含失败轨迹。
- `assets.json`：SHA-256 对应本地 PNG 路径；只供本地解析，不能把整表当模型输入。
- `sample-request.json`：无厂商依赖的离线请求示例。asset 引用尚不是供应商支持的图片格式。

具体接入、凭据存储和日志核验见 [MODEL_INTEGRATION.md](MODEL_INTEGRATION.md)。已完成真实 API 接入，训练尚未启动。密钥仅保存在仓库外的当前用户 DPAPI 加密文件；前端和实验日志不含密钥。

## 研究边界

- 当前 18 条是同一公寓、同一缓存上的参数条件；保留组合不等于独立布局/独立火场过程。以后数据按完整过程划分，不能相邻帧随机拆分。
- 处置是作业位置/剂量/效率驱动的抽象技能；余热/烟按任务时间常数衰减，不是喷射灭火物理。热像为表面 0–1 相对热代理，无摄氏温度或相机标定。
- 导航使用真实 GLB 的 4 cm 膨胀地图、0.34 m 机器人半径，采用平地运动学；客厅与厨房在此图中不连通。相机自动朝向已知家具；未验证云台、动力学或实机安装外参。
- 当前基线没有训练。之后先跑零样本模型，审核示范，再训练高层策略并做相同预算的消融。规则使用几何掩码统计，VLM 使用图像；这首先是完整系统比较。研究策略学习的独立贡献时，必须固定相同感知输出再比较策略，避免混淆感知与决策收益。

底层导航/Pyro 派生资产的重建命令及 V1 历史证据见 [README-v1.md](README-v1.md)。


## 连续热响应的独立图像实验（2026-11-16）

`npm run fire:thermal:lab` 启动 8208 端口。页面并排比较 V2 / continuous 的三路图像，提供条件选择、时间轴、历史图、账本、提示词和请求附件预览；刷新会打开最近保存。它运行固定动作脚本，无模型调用。原 8206 在线入口保持原样。

已采集五组成对过程、270 张 PNG、90 份可精确重建的公开上下文；60 项测试通过。`npm run fire:thermal:verify` 核验最近完整批次，需要 Python 的 Pillow / NumPy；`npm run fire:thermal:build` 检查独立前端构建（构建产物本身不附带采集 API）。[详细证据与限制](../../outputs/fire_episode_v3/thermal-render/2026-11-16T03-36-31-645Z-22992b3b/README.md)。

发现固定处置前/后锚点会遗漏最近的降温低点。下轮先对照历史选择方式，再测模型收益；未开始新训练，也没有独立火场过程或实机结论。


## 主应用中的实时展示

`npm run dev` → `http://127.0.0.1:5173/?view=fire-demo`。登录页及主界面也有“火情案例”入口。生产预览使用 `npm run build`，再运行 `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort`，打开 `http://127.0.0.1:4173/?view=fire-demo`。

上方 3D 展示画面：左键拖动旋转、右键/Shift 拖动平移、滚轮缩放。恢复视角和定位机器狗按钮可重新取景。它使用独立相机，三路传感器的位姿和模型附件不受影响。下方是固定 RGB、机载 RGB、机载相对热像；右侧可回看实际提示词、输入快照、模型输出和执行回执。

“运行案例演示”执行固定展示脚本，不调用模型；“运行模型闭环”才调用已配置服务。默认连续热响应，也可切换 V2。暂停仿真不影响取景；结束操作在当前请求/动作结束后保存。无本地模型服务时禁用模型按钮，可导出本地演示日志。此功能的本轮验收面向主应用 Web 开发版与生产预览，不代表 Windows 安装包模型服务已接入。

新实现位于 `demo-*`，输出在 `outputs/fire_app_demo/`，不替换 V2 基线。`npm run fire:demo:test` 检查相机状态隔离、同源接口、三路输入约束和保存回放一致性。
