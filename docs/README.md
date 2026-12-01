# 文档索引

[返回项目首页](../README.md)

## 1. 当前研究主线入口

- [当前研究状态与下一步](CURRENT_RESEARCH_STATUS.md)：以最新记录为准（含 2026-12-01 `gpt-6.1-sol` 真实 `survey`/重绑定调试实录、限制与后续对照计划）。
- [Antigravity 项目交接](ANTIGRAVITY_HANDOFF.md)：项目目标、凭据机制、证据边界与接手流程。
- [模型接入与实现合同](../tools/fire-episode/MODEL_INTEGRATION.md)：网关协议、请求/响应校验、DPAPI 凭据与 V3 账本合同。
- [训练前本地感知工作流](../tools/fire-episode/LOCAL_TRAINING_WORKFLOW.md)：本机 YOLO11n-seg 显式推理、人工审核字段与训练准备步骤。
- [动态候选位置导航](../tools/fire-episode/CANDIDATE_NAVIGATION.md)：动态候选生成、`survey` 计划与延迟重绑定。
- [图像选点导航](../tools/fire-episode/VISUAL_NAVIGATION.md)：RGB 地面像素投影导航及其预建地图/模拟深度边界。
- [火情回合工具集说明](../tools/fire-episode/README.md)：`tools/fire-episode/` 文件分组速查与 8206/8207/8208 独立入口说明。

## 2. 工程配置与协作指南

- [快速开始](GETTING_STARTED.md)：本地环境、浏览器/桌面启动与构建命令。
- [系统架构](ARCHITECTURE.md)：前端渲染、本地服务端与原生模块职责边界。
- [数据与资源](DATA_ASSETS.md)：外部资产路径、环境变量与第三方许可说明。
- [受邀共同开发者入口](COLLABORATOR_QUICKSTART.md)：共享资产包导入与校验流程。
- [后端研究入口](../research/README.md)：定制求解器恢复与研究输入打包说明。
- [测试与人工验收](TESTING.md)：自动化测试与视觉/场景验收步骤。
- [故障排查](TROUBLESHOOTING.md)：端口占用、文件锁与资源缺失排查。
- [V2 回放 Schema](fire-playback-v2.schema.json)：V2 火场回放数据格式约束。
- [贡献指南](../CONTRIBUTING.md)：分支规范、检查要求与提交流程。

## 3. 历史阶段文档归档

8–11 月的阶段性审计、中期报告草稿、旧版多点火焰及一次性 GS 网格探索已移至 `docs/archive/`（以及更早的实验清单 [归档清单与恢复方式](ARCHIVED_EXPERIMENTS.md)），仅作历史依据，不作为当前主线操作指南：

- 早期规划与审计：[IROS 研究计划](archive/IROS_RESEARCH_PLAN.md) · [仿真研究审计](archive/SIMULATION_RESEARCH_AUDIT.md) · [LLM 巡检实验设计](archive/LLM_SIMULATION_EXPERIMENT_PLAN.md) · [后端交付审计](archive/BACKEND_RESEARCH_AUDIT.md)
- 中期与周报：[中期报告](archive/MIDTERM_REPORT_2026-10-04.md) · [中期证据](archive/MIDTERM_EVIDENCE_2026-10-04.md) · [周报记录](archive/WEEKLY_BRIEFING.md) · [早期路线图](archive/ROADMAP.md) · [2026-08 更新记录](archive/update-2026-08.md) · [2026-08 汇报手册](archive/2026-08-07_汇报准备手册.md)
- `office_01` 专项专题：[GS 深度捕获](archive/GS_REALTIME_DEPTH.md) · [GPU 火焰遮挡](archive/GS_GPU_FIRE_DEPTH.md) · [相对热像](archive/SIMULATION_THERMAL_PREVIEW.md) · [房间火场原型](archive/ROOM_FIRE_PROTOTYPE.md) · [氛围展示](archive/ROOM_FIRE_ATMOSPHERE.md) · [窗帘表面对齐](archive/CURTAIN_SURFACE_ALIGNMENT.md) · [机器人空气墙](archive/ROBOT_AIR_WALLS.md) · [地面/台阶](archive/GROUND_STEPS_PLAN.md) · [局部站立样例](archive/LOCAL_STEP_STANDING_DEMO.md) · [桌椅燃烧开发](archive/FIRE_DEVELOPMENT.md)
