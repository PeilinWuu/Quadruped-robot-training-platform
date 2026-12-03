# 室内火情四足机器人研究工作台

面向室内火情场景的**多模态主动感知、低频高层任务规划与本地复核执行**研究工作流（基于 PlayCanvas / React / Vite / Node 本地网关与 Go2 官方网格）。

- **当前主线入口**：[研究进展与实验状态](docs/CURRENT_RESEARCH_STATUS.md) · [项目交接说明](docs/ANTIGRAVITY_HANDOFF.md) · [文档总导航](docs/README.md)
- **第三阶段评测**：[Stage 3A 跨物体零样本](outputs/fire_app_demo/policy_training/gc_stage3a/cross-target-report.md) · [Stage 3B 语义指挥与本地执行](outputs/fire_app_demo/stage3b_ood/stage3b-report.md) · [Stage 3C 固定 RGB 事件哨兵](outputs/fire_app_demo/stage3c_qwen_sentinel/report.md)
- **Step 2A 训练与评测**：[D01–D12 开发集报告](outputs/fire_app_demo/comparisons/dev12-real-summary.md) · [H01–H06 留出评测记录及协议偏差](outputs/fire_app_demo/policy_training/holdout6-final-report.md) · [冻结候选权重](tools/fire-episode/policy-training/checkpoints/)
- **模型与训练文档**：[模型接入与协议合同](tools/fire-episode/MODEL_INTEGRATION.md) · [训练前本地感知与审核](tools/fire-episode/LOCAL_TRAINING_WORKFLOW.md)

---

## 1. 快速启动与常用命令

```powershell
# 启动默认火情研究工作台（仅启动 Vite + 同源本地火情 API，端口 5173）
npm run dev:fire
# 或同时启动旧版 Express 认证后端：
npm run dev
```

打开 `http://127.0.0.1:5173/` 即可**直接进入火情案例工作台**（`?view=fire-demo` 仍兼容；已归档的旧版 `office_01` GS 监控大屏可通过顶部按钮或 `?view=legacy-platform` 访问）。

工作台默认选择**动态候选导航和 C 组**，启用多目标调查、本地处置复核、核验就绪度及公开热像和固定 RGB 像素摘要。策略组下拉框可切换 B（闭环技能与核验就绪度）或 A（原子动作基线），切换后从回合初始时刻重新采样。也可切换到模型自主选点或固定点位模式。

「策略执行」可切换纯当前帧 MLP、单帧显式账本 MLP、像素 GRU、像素 + YOLO GRU 和 Hybrid。本地策略默认从仓库内带 SHA-256 的冻结候选权重加载，也可用 `FIRE_POLICY_DIR` 指定。四种纯本地模式无需云端凭据。Hybrid 使用验证集冻结阈值，每回合最多升级两次到 C 组。

选择「MLLM 指挥官 + GC-GRU（推荐演示）」并在场景菜单选 OOD01 或 OOD02，然后点击「运行模型闭环」。gpt-6.1-sol 负责语义分诊。发生处置交接后，Stage 3A 的冻结 GC-GRU 负责目标导航、处置与复核。正常指令由本地采样后复核。真实对照中耦合组通过 8/8，平均每局一次云端调用，浏览器平均等待 11.83 秒。

Stage 3C 增加 DashScope 模型预设与固定 RGB 事件哨兵。真实 `qwen3.7-plus` 串行对照在 OOD01/OOD02 和核心六关通过 8/8，误报与误用资源均为 0；异常条件在 6–8 秒唤醒指挥官，正常条件仍在 12 秒兜底唤醒。9 次请求平均网关延迟 1.51 秒，全部 Chromium 原子回放误差为 0。该批与 Stage 3B 使用不同模型和网络条件，延迟数据为观测性比较。

```powershell
node tools/fire-episode/compare-candidate-modes.mjs --mode stage3c --jobs 1 --model-preset qwen3.7-plus --groups MLLM_GC --cases all
node tools/fire-episode/summarize-stage3c.mjs
```

```powershell
node tools/fire-episode/compare-candidate-modes.mjs --mode stage3b --jobs 1 --cases all --groups L_gru,GC_all,C,MLLM_GC
# 使用上一命令输出的批次目录生成报告
node tools/fire-episode/summarize-stage3b.mjs <批次目录>
```

```powershell
# 运行火情工作台、候选/视觉导航、网关与上下文合同测试
npm run test:fire

# 常规工程校验（TypeScript / Lint / 全量单元与前端测试 / 生产构建）
npm run typecheck
npm run lint
npm test
npm run build
```

模型 API 凭据通过当前 Windows 用户的 DPAPI 加密存储在仓库外的 `%LOCALAPPDATA%\QuadrupedFireResearch\model-key.dpapi`（禁止写入仓库或打印到日志）：

```powershell
# 检查本机当前用户是否已配置凭据（不输出密钥内容）
powershell.exe -NoProfile -File tools/fire-episode/model-credential.ps1 -Mode Status
# 按提示输入 API Key 写入当前用户 DPAPI
powershell.exe -NoProfile -File tools/fire-episode/model-credential.ps1 -Mode Set
```

---

## 2. 研究边界与当前能力（实事求是口径）

| 模块 | 当前已实现能力 | 明确边界（不可越界表述） |
| --- | --- | --- |
| 传感器输入 | 同步采集**固定 RGB、机载 RGB、机载相对表面热像**（`960x540`） | 自由 3D 展示相机只供页面观察，严禁进入推理；热像为几何表面相对热代理，非标定真实温度 |
| 导航与地图 | 动态候选导航（支持两目标 `survey` 与延迟重绑定）及图像像素选点导航 | 仍依赖预建导航栅格、模拟深度与已知相机外参，**不是**在线自主建图 / SLAM |
| 异步与复核 | `LocalTaskRuntime` 限时任务句柄。默认 C 组在技能期间完成本地采样后才请求下一步，并在报告到达后核查当前公开证据 | 模型响应作为提议；处置与热像运行在仿真中 |
| 本地感知 | 显式触发本机持久 YOLO11n-seg worker 对同步双路 RGB 推理，并支持人工质量/证据审核记录 | 现有感知权重来自办公室数据。Step 2A 高层策略在独立随机仿真回合训练并通过开发集评测 |

---

## 3. 收敛后的三阶段开发路线

1. **阶段 1：统一工作台入口与冻结对照基线**
   - 主应用默认直达火情研究工作台，旧版 `office_01` Mock 面板退居 `?view=legacy-platform`，历史阶段文档与一次性网格探测脚本分别收拢至 `docs/archive/` 与 `scripts/archive/`。
   - 动态候选模式通过 `survey` 和 `suppressAndVerify` 执行有界调查、处置与复核，并用 `replayCandidates` 验证原子动作回放。
   - 冻结开发集 D01–D12 的真实单路对照中，B/C 分别通过 **7/12、9/12**。排除处置无效的 D03 后，分别为 **7/11、9/11**。两组误报完成和资源误用均为 0。汇总脚本读取原始批次并核对策略哈希、调用时序和回放。 [完整成绩与复跑入口](docs/CURRENT_RESEARCH_STATUS.md)
2. **阶段 2：分析调度、观测与处置决策的剩余瓶颈**
   - 以冻结的开发集对照和原始调用记录为依据，区分报告截止、证据缺失与处置未生效。评测沿用 120 秒仿真上限与独立评分器。
3. **阶段 3（当前）：完成冻结候选评估并修复评测归档流程**
   - Step 2A 完成 252 个独立随机过程采集、公开证据审计、四种策略训练及 D01–D12 开发集评测。Pre-Holdout Freeze Commit 为 aeb6d0e105c293de0dd50f0e7e6bb3ab09e813c1。H01–H06 已执行，但 Cloud-C 的 H01 归档失败，且 H02-C 有三条中断尝试轨迹；报告披露协议偏差，本次结果不能称为完整的单次终极留出评测。

---

## 4. 仓库目录地图

```text
tools/fire-episode/        核心主线：工作台(demo-*)、异步任务运行时、模型网关、候选/视觉导航与本地感知
outputs/                   运行时硬依赖与实验记录（gitignored）：
                           - home_flat_model_v04/  当前公寓 GLB（主工作台硬依赖）
                           - home_flat_model_v05/  电视烟火 Houdini 原始缓存
                           - fire_episode_v1/      导航栅格与 61 帧体积数据（硬依赖）
                           - fire_app_demo/        几何缓存、调用 trace 与真实运行日志
                           - fire_episode_v2,v3/   冻结基线评测与离线审计数据
src/ & server/             React 主壳（默认直达 fire-demo；?view=legacy-platform 进入旧版 GS/认证平台）
src-tauri/ & native/       桌面端 Tauri 壳与独立 MuJoCo + Convex MPC 原生模块
scripts/                   当前有效构建/校验/资产脚本（一次性 GS 探测脚本已归档至 scripts/archive/gs-mesh-probes/）
docs/                      核心文档与最新研究状态（历史阶段文档已归档至 docs/archive/）
research/                  后端求解器恢复与研究输入打包入口
```
