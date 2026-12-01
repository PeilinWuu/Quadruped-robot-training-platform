# 文档索引

[项目首页](../README.md)

## 当前研究入口

- [当前研究状态与下一步](CURRENT_RESEARCH_STATUS.md)：2026-11-16 更新，包含 V2 实测、V3 离线复盘、连续热响应成对渲染与流式上下文核验，以及主动核验的训练与受控实验路线；新设计与已运行能力分别标记。
- [最小处置回合使用说明](../tools/fire-episode/README.md)：独立公寓入口、三路同步观测、抽象技能、规则闭环、日志重放及仿真假设；`npm run fire:episode` 启动。
- [多模态模型接入交接](../tools/fire-episode/MODEL_INTEGRATION.md)：已接通用户指定模型服务；包含开发评测、凭据隔离、请求/动作校验和待审核示范说明。
- [既有 LLM 巡检实验设计](LLM_SIMULATION_EXPERIMENT_PLAN.md)：保留冻结场景诊断与基线设计；新的任务范围和开发优先级以上述当前入口为准。

## 使用与共同开发

- [当前 GS 燃烧开发](FIRE_DEVELOPMENT.md)：桌椅材料、当前回放、最少验证和数据依赖。

- [后端研究入口](../research/README.md) 与 [交付审计](BACKEND_RESEARCH_AUDIT.md)：恢复定制求解器、研究输入、最小实验、已验证与缺失项。

- [受邀共同开发者入口](COLLABORATOR_QUICKSTART.md)：一个共享资产包、一条导入命令，运行完整展示。

- [快速开始](GETTING_STARTED.md)：环境、桌面/浏览器启动、构建与原生模块。
- [数据与资源](DATA_ASSETS.md)：外部数据、目录结构、变量和许可证。
- [贡献指南](../CONTRIBUTING.md)：分支、代码约定、检查和 PR。
- [系统架构](ARCHITECTURE.md)：展示、资源和物理仿真的边界与代码地图。
- [测试与人工验收](TESTING.md)：基础 CI 与依赖真实场景的视觉测试。
- [故障排查](TROUBLESHOOTING.md)：端口、文件锁、资源和运行时问题。
- [路线图](ROADMAP.md)：当前能力、限制与后续研究方向。

## 当前功能专题

这些文档说明特定实现和验收方法，其中的测试数量是当次记录。统一启动和数据配置以上面的入门文档为准。

| 功能 | 文档 |
| --- | --- |
| GS 深度 | [真实深度捕获](GS_REALTIME_DEPTH.md)、[GPU 火焰遮挡](GS_GPU_FIRE_DEPTH.md) |
| 热像 | [仿真相对热像](SIMULATION_THERMAL_PREVIEW.md) |
| 多点火场 | [房间火场原型](ROOM_FIRE_PROTOTYPE.md)、[氛围展示](ROOM_FIRE_ATMOSPHERE.md) |
| 窗帘 | [表面对齐](CURTAIN_SURFACE_ALIGNMENT.md) |
| 机器人碰撞 | [空气墙与矩形判定](ROBOT_AIR_WALLS.md) |
| 地面/台阶 | [地面调查](GROUND_STEPS_PLAN.md)、[局部站立样例](LOCAL_STEP_STANDING_DEMO.md) |
| 原生物理 | [MuJoCo Sidecar](../native/mujoco-sidecar/README.md) |
| 离线运动工具 | [运动资产转换](../tools/robot_motion/README.md) |

## 历史设计与审计

阶段实验、一次性检查和旧审计已压缩移出工作目录。查阅[归档清单与恢复方式](ARCHIVED_EXPERIMENTS.md)，不要将历史记录当成当前操作指南。

- [V2 数据 schema](fire-playback-v2.schema.json) 仍供当前格式使用。
- [早期更新记录](../update.md) 保留原有项目演进信息。

## 如何维护文档

新用户流程放入入门文档；跨模块职责放入架构；具体算法和验收放入现有专题。参数小调整直接更新当前说明，不按每次实验新增日期文档或报告脚本。改变默认行为时同时更新相应入口，历史审计不追写成“当前已完成”。
