# Antigravity 项目交接

更新时间：2026-12-01

本文用于把本机四足机器人室内火情项目交给 Antigravity 或其他代码模型继续开发。请将整个仓库目录作为工作区打开；本文是导航和上下文摘要，不是代码/资产的替代品。

## 当前项目目标

构建一个可观察、可复盘的室内火情四足机器人研究工作流。高层多模态模型读取固定 RGB、机器狗机载 RGB、机载相对热像和公开任务状态，选择受约束的任务/工具；本地执行器负责候选位置重算、导航、观察和抽象处置技能。网络等待时仿真可继续推进，模型响应只作为下一任务提议，执行前由本地执行器重新检查当前条件。研究最终要围绕火情证据、主动观察/核验和策略训练形成可比较实验，而不只是做一个模型控制演示。

用户重视真实链路、可观察输入输出和证据边界。不要把页面能运行、测试通过或单次模型调用描述成训练完成、泛化有效或真实灭火成功；不要伪造模型输出、执行回执或实验结果。避免无关清理、回滚、哈希检查和大量烟测。灭火动作目前是仿真中的抽象策略，不对应真实灭火硬件。

## 工作区和运行入口

- 仓库：`C:\Users\Administrator\Documents\quadruped_robot_research`
- 当前默认工作台：`http://127.0.0.1:5173/`（直接进入火情研究工作台，`?view=fire-demo` 仍兼容；已归档的旧版 GS/认证界面可通过 `?view=legacy-platform` 访问）。
- 开发启动：在仓库根目录运行 `npm run dev:fire`（仅启动工作台与同源本地火情 API）或 `npm run dev`（同时启动旧版后端）。
- 火情案例工作台包含三路推理观测；可拖动的 3D 展示视角独立于传感器输入。
- 近期重点文档：
  - `docs/CURRENT_RESEARCH_STATUS.md`：当前实现、真实运行记录、限制和下一步，以这里的最新记录为主。
  - `tools/fire-episode/MODEL_INTEGRATION.md`：模型请求、提示词、协议校验、凭据与调用限制。
  - `tools/fire-episode/LOCAL_TRAINING_WORKFLOW.md`：本地视觉推理、人工审核和训练前数据流程。
  - `tools/fire-episode/VISUAL_NAVIGATION.md`：模型图像选点导航及已有地图依赖。
  - `docs/archive/SIMULATION_RESEARCH_AUDIT.md`、`docs/archive/IROS_RESEARCH_PLAN.md`：已归档研究审计和历史规划；新工作应先核实现状，不要默认旧计划仍是当前能力。

## 架构与研究现状

主应用的火情工作台以 PlayCanvas 场景提供公寓、机器人、传感器图像和仿真时钟。当前默认视觉导航将模型选中的图像像素投影为导航目标，但导航仍依赖环境提供的预建地图、模拟深度和相机位姿；这不是现场自主建图。固定 RGB、机载 RGB 和机载相对热像是推理传感器；自由拖动 3D 相机只供展示。

高层调用使用 OpenAI 兼容 Chat Completions 图片/JSON 请求。提示词与动作协议在 `tools/fire-episode/model-prompt.txt`、`protocol.mjs`、`model-gateway.mjs`。本地 `LocalTaskRuntime` 有限时执行一个任务句柄；技能运行期间可并行发起下一次模型请求，网络等待期间仿真继续推进。模型可提议单个动作或有界 `survey`；本地端验证帧龄、目标可达性、距离、视线与任务资源。处置动作只是仿真假设，执行完成不自动代表火情已控制。

训练前工作流已接入本地 YOLO11n-seg worker，对同步固定 RGB 与机载 RGB 显式推理；热像记录为合成相对热证据，并非 YOLO 输出。页面提供人工审核记录，但尚无完整的训练标签审批、数据集导出和训练运行器。也尚无可部署的持续火险小模型/已训练高层策略。

SuperNav 的借鉴点是 MLLM 选择有界工具或目标，本地导航执行并反馈新观测；它的本地运动控制频率不是 MLLM 推理频率。当前实现有真实并行调用和执行器复核证据，但还没有证明总调用数/token 减少，也未完成调用预算对照实验。

## 模型接入

当前工作台配置在 `tools/fire-episode/demo-model.json`，用户指定的模型为 `gpt-6.1-sol`；模型网关使用 `https://yuzapi.fun` 和兼容 Chat Completions 的调用方式。另一个旧基线配置 `tools/fire-episode/model-config.json` 仍记录 `gpt-6-luna`，不要把它误认为当前案例工作台配置。提示词、有效输入/输出约束和请求日志说明详见 `MODEL_INTEGRATION.md`。

API key 已由用户在原 Codex 对话提供，并授权交接使用。当前 Windows 用户凭据由 `tools/fire-episode/model-credential.ps1` 通过 DPAPI 管理，凭据文件在 `%LOCALAPPDATA%\QuadrupedFireResearch\model-key.dpapi`，不在仓库中。若 Antigravity 与项目在同一 Windows 用户会话，优先复用仓库服务端读取凭据的路径，不要把 key 打印到终端、写入源码、交接 Markdown、日志或 Git。若换到另一台机器/Windows 用户，DPAPI 凭据不可迁移；由用户在新环境的本地 secret/environment 设置中重新提供同一 key。模型名称和 URL 可按上述配置使用。不要为配置凭据调用 `Get` 模式并把输出展示出来。

## 工作区状态和证据限制

交接时 Git 工作区有大量既存修改、删除和未跟踪文件（约 111 项状态条目）。这些属于正在进行的项目工作，不能清理、重置、覆盖或假定全部由交接任务产生。开始任何修改前先运行 `git status --short` 并查看目标文件 diff；只改与当前目标直接相关的文件。

`docs/CURRENT_RESEARCH_STATUS.md` 记载：2026-11-30 的一次真实 D01 回合完成 8 次 `gpt-6.1-sol` 请求，墙钟延迟期间仿真继续推进，真实 task ID 与请求/执行回执关联；回合以 unresolved 结束。它证明并行调用和执行器复核链路运行，不证明灭火成功或总体调用成本下降。近期新增的多目标 `survey` 历史帧合同修复与过期候选点重定位修复，尚未用新的真实模型回合重新验证。继续前请核对当前源码和最新日志，不要将本文历史描述当成实时状态。

## 建议接手顺序

1. 阅读上列当前研究状态、模型接入与本地训练工作流文档。
2. 检查 `git status --short`、相关代码 diff，以及当前工作台是否仍在 `5173`；保留所有既存工作。
3. 先完成最近 `survey`/候选重定位改动的一次有针对性的合同验证；若需要真实模型调用，使用现有本地工作台/网关和用户凭据，保存完整请求、响应、执行回执与日志，并在调用前确认服务配置仍有效。
4. 下一项研究工作优先做真实模型对照：比较普通逐步决策与 `survey`/长效任务提议在相同场景、任务和观测预算下的模型调用数、token、墙钟等待、仿真空等时间、失败类别及最终独立评估结果。明确报告样本数量和失败回合。
5. 再推进审核数据和训练流程：审核与训练标签分离，按独立火灾过程/场景划分数据，先影子评估小策略，再讨论其执行权限。

不要仅为了“交接”重跑整个仓库烟测、批量哈希核验、重新训练模型或重新生成大型场景资产。

## 可粘贴给 Antigravity 的启动提示

```text
请在当前打开的 quadruped_robot_research 仓库中接手工作。先完整阅读 docs/ANTIGRAVITY_HANDOFF.md、docs/CURRENT_RESEARCH_STATUS.md、tools/fire-episode/MODEL_INTEGRATION.md 和 tools/fire-episode/LOCAL_TRAINING_WORKFLOW.md，然后检查 git status --short 与这次要改文件的 diff。工作区中已有很多未提交修改和删除；必须全部保留，不要重置、清理或覆盖无关内容。

研究目标是可复盘的室内火情四足机器人工作流：多模态模型做低频、有界的任务/工具选择，本地执行器导航、观察和运行技能；网络等待期间仿真继续推进。真实传感器输入是固定 RGB、机载 RGB、机载相对热像；3D 展示相机不进入推理。当前导航依赖预建地图和模拟深度，不要描述为自主建图。灭火是抽象仿真策略，不是已实现的真实灭火硬件。不要把展示成功或测试通过说成模型有效、完成训练或灭火成功。

当前工作台是 http://127.0.0.1:5173/?view=fire-demo。模型配置见 tools/fire-episode/demo-model.json：base URL https://yuzapi.fun，模型 gpt-6.1-sol，OpenAI 兼容 Chat Completions。API key 已由用户授权使用，当前 Windows 用户凭据保存在仓库外的 DPAPI 凭据中；优先通过现有服务端凭据读取机制调用，不要打印、硬编码或写入 Git 文件。若凭据因 Windows 用户/设备不同无法访问，再让用户在 Antigravity 本机 secret 设置中提供，不能假设 DPAPI 可迁移。

请先确认最近 survey 历史帧校验和延迟后候选点重定位的现状及测试。上一轮记录显示相关修复尚未用新的真实模型回合验证。只针对性验证，不做无意义烟测。之后优先完成相同条件下普通逐步调用与 survey/长效任务的真实对照，记录调用/token、墙钟延迟、仿真等待、失败和独立任务结果；不要先改大范围架构。每次报告清楚区分代码事实、已运行验证和假设。
```
