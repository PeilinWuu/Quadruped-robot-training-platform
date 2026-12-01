# 中期报告证据索引

整理日期：2026-10-04（北京时间）。与 [报告正文](MIDTERM_REPORT_2026-10-04.md) 配套。

## 取证范围与口径

已将用户指定的 16 个对话翻页读取至无更早页面，共返回 611 个回合记录，按回合 ID 去重为 487 个。分支对话继承的历史不重复计算成果；这些数量仅说明检索覆盖，不代表实验次数或开发工作量。检索时筛查用户需求、最终回复及与指标/附件有关的工具记录，再针对关键结论核对当前文件。

对话中的“建议”“待执行”“已启动”不等于完成。历史完成陈述优先寻找产物和后续修正；没有本次复跑的测试明确作为历史记录引用。现有 README/路线图有旧描述，不能压过更新的代码、产物和对话。报告不将外部项目介绍当成本项目成果。

## 一、16 个对话索引

| 编号 | 对话标题与链接 | 内容记录范围（北京时间） | 本次用途 |
| --- | --- | --- | --- |
| T01 | [阅读论文](codex://threads/01a0dc97-28b9-7c72-89b8-8754ea85565a) | 2026-09-26—2026-10-03 | 论文与火场路线讨论；小模型预研；材料/桌椅扩展；10 月室内火场、YOLO 连续识别、0.1.2/0.1.3 安装与热像。 |
| T02 | [继续未完成的 Codex 任务](codex://threads/01a0b53a-3c12-7212-a8a2-0e5eae92ceec) | 2026-09-19—2026-09-23 | Houdini 接入 GS、材料与持续燃烧诊断、真实数据初查、FieryGS 原生椅子优化；部分探索后来由新主线替代。 |
| T03 | [评估 VfxDB 项目价值](codex://threads/01a0aa1c-6bbb-72f0-9d1e-1313366d0cc7) | 2026-09-16—2026-09-18 | VfxDB 方案评估、Houdini 环境及火烟缓存试验；讨论资源不等于已采用。 |
| T04 | [评估 GS到ESDF导航可行性](codex://threads/01a09f0c-7b47-7d11-aaa0-4519b14e2d4b) | 2026-09-14—2026-09-16 | GS→TSDF→Mesh 候选比较、V5 修补、Go2 包络碰撞、主应用安装；明确 ESDF 尚未做。 |
| T05 | [升级 FieryGS 浏览器火焰播放](codex://threads/01a080e5-c7bf-74e0-bdb4-9740203f49d1) | 2026-09-08—2026-09-10 | FieryGS V2 回放、GS GPU 遮挡、旧热像、空气墙、局部台阶、协作者及后端研究交付。 |
| T06 | [查找训练用火焰资产](codex://threads/01a085b8-0321-7be0-9e20-7065c937cda4) | 2026-09-09—2026-09-09 | 既有资产、实时深度原理及前端回放能力说明；属于当时状态。 |
| T07 | [建立Windows 3DGS生成流程 (2)](codex://threads/01a080dc-c1be-7ea3-9084-6686e5ddc093) | 2026-08-21—2026-09-08 | 继承大量 T08 历史；Windows GS、FieryGS 与程序化运动，以及后续显示迭代。 |
| T08 | [建立Windows 3DGS生成流程](codex://threads/01a02410-7bfc-7742-b54f-40715b9542a8) | 2026-08-21—2026-09-06 | 视频重建、FieryGS Windows 管线、Linux 邮件、程序化运动迁移、第一人称；包含重要路线变化。 |
| T09 | [评估实时深度图可行性](codex://threads/01a06e84-ee90-7563-a33f-a5a470484cd4) | 2026-09-05—2026-09-05 | 深度与火灾生成器/适配器、真实求解 dry-run、30 场景批处理和验证器修复；成功执行不等于画质验收。 |
| T10 | [改进四足机器人步态质量](codex://threads/019fccca-0ce5-7c13-9f35-5414bcdaef08) | 2026-08-04—2026-08-06 | 爬行问题、原生 Convex MPC、物理验收及长时弧线故障；8 月 6 日长时问题未完全解决。 |
| T11 | [项目进度咨询](codex://threads/019fd663-6914-72e0-8ac9-6d91f817fcb6) | 2026-08-06—2026-08-06 | 8 月汇报手册、控制框架解释及当时能力边界。 |
| T12 | [检查阶段1A状态与构建产物](codex://threads/019f7910-98dd-7721-9669-5b764b7118e7) | 2026-07-19—2026-08-04 | 原生工作台、桌面转型、认证、PlayCanvas、场景导入、MuJoCo Sidecar 与 Go2；部分失败后有后续修复。 |
| T13 | [总结已实现内容与技术栈](codex://threads/019fc17e-5621-72d2-bbf2-70ec94288a2b) | 2026-08-02—2026-08-02 | 8 月 2 日阶段总结；不能当作 10 月现状。 |
| T14 | [Rename project to English](codex://threads/019f7906-9541-75d0-bf7a-d4d16f47eb07) | 2026-07-19—2026-07-19 | 工程英文目录重命名与 Git 连续性；属于工程维护。 |
| T15 | [整理项目现状并发现问题](codex://threads/019f78fd-bcce-7012-b4bf-0ac07b695706) | 2026-07-19—2026-07-19 | 7 月现状审计；原生构建、双工作台、Mock 等历史问题。 |
| T16 | [完成四足机器人GUI原型](codex://threads/019f4ce7-a6b9-71e2-8983-65f4c865567f) | 2026-07-11—2026-07-16 | 最早 GUI、服务契约、真实 Web 认证及测试。 |

## 二、本次核对的本地证据

以下路径是本机证据入口，不承诺已同步到其他机器。JSON 指标已直接读取；源码核对证明当前实现存在，不替代重新运行或人工验收。

| 编号 | 文件/产物 | 支持的结论 |
| --- | --- | --- |
| E01 | [README](C:/Users/Administrator/Documents/quadruped_robot_research/README.md)、[架构](C:/Users/Administrator/Documents/quadruped_robot_research/docs/ARCHITECTURE.md)、[真实业务适配器](C:/Users/Administrator/Documents/quadruped_robot_research/src/services/real.ts)、[桌面配置](C:/Users/Administrator/Documents/quadruped_robot_research/src-tauri/tauri.conf.json) | 当前技术栈、独立仿真路线、仍有未接入业务接口；桌面版本 0.1.3；部分说明落后于最新实现 |
| E02 | [后端研究交付审计](C:/Users/Administrator/Documents/quadruped_robot_research/docs/BACKEND_RESEARCH_AUDIT.md)、[研究入口](C:/Users/Administrator/Documents/quadruped_robot_research/research/README.md) | 9 月定制 FieryGS 恢复与最小求解验证；office_01 原始采集与标定材料缺口 |
| E03 | [V5 碰撞元数据](C:/Users/Administrator/Documents/quadruped_robot_research/public/mesh-collision/office_01-v5/metadata.json)、[碰撞服务](C:/Users/Administrator/Documents/quadruped_robot_research/src/services/robot-collision/robotCollisionService.ts)、[MeshCollider](C:/Users/Administrator/Documents/quadruped_robot_research/src/services/robot-collision/meshCollider.ts) | 2,162,953 三角形、262,143 BVH 节点、50,354,692 字节；主服务实际调用 MeshCollider；场景为 office_01 |
| E04 | [运动服务](C:/Users/Administrator/Documents/quadruped_robot_research/src/services/robot-motion-playback/robotMotionPlaybackService.ts)、[原生模块说明](C:/Users/Administrator/Documents/quadruped_robot_research/native/mujoco-sidecar/README.md)、[8 月汇报手册](C:/Users/Administrator/Documents/quadruped_robot_research/明日项目汇报准备手册.md) | 当前程序化展示与历史 MuJoCo/MPC 仿真研究须分开表述 |
| E05 | [燃烧开发入口](C:/Users/Administrator/Documents/quadruped_robot_research/docs/FIRE_DEVELOPMENT.md)、[室内生成脚本](C:/Users/Administrator/Documents/quadruped_robot_research/tools/houdini-fire-test/room_fire_scene.py) | 514 对象目录、166 支持对象、32,553 表面单元、40 燃烧对象；577 求解帧、289 回放帧；模型限制 |
| E06 | [热像元数据](D:/interiorgs_data/houdini-gs/room-fire-v1/scene/thermal/metadata.json)、[火场运行时](C:/Users/Administrator/Documents/quadruped_robot_research/src/features/gaussian-viewer/room-fire/RoomFireRuntime.ts)、[桌面火场入口](C:/Users/Administrator/Documents/quadruped_robot_research/src-tauri/src/fire.rs) | 相对热度通道、80×27×57 网格、固定显示映射、缓存接入；资产/Python 路径仍依赖本机 |
| E07 | [YOLO 测试指标](D:/interiorgs_data/fire-vision/pilot-v1/result/metrics.json) | 900/120/160 数据规模、总体/路线像素指标、单图延迟与同场景限制 |
| E08 | [连续识别长测](D:/interiorgs_data/fire-vision/pilot-v1/result/stream-validation.json) | 449.23 秒、1,167 显示帧、0 错误、2.60 次/秒、最近 600 帧延迟统计 |
| E09 | [小模型结果](C:/Users/Administrator/Documents/quadruped_robot_research/tools/fire-dataset/SMALL_MODEL_RESULT.md)、[9 月周报](C:/Users/Administrator/Documents/quadruped_robot_research/docs/WEEKLY_BRIEFING.md) | 12,711 参数局部预测试验、背景误差、速度场后续与训练路线暂停原因 |
| E10 | [Linux 转交邮件](D:/UserData/Downloads/original_msg.eml) | Linux 固定提交、程序化运动规范、Windows 对照迁移要求；没有真机执行日志 |

E08 应引用 stream-validation.json 的长测，而非 stream-latest.json：后者本次读取仅含约 0.77 秒、5 个显示帧的短记录，不能替代 7.5 分钟结果。像素总体 IoU 87.28% 与正样本逐图平均 IoU 80.08% 是不同聚合口径，正文采用前者并明确名称。

## 三、关键历史结论及其更新

| 历史说法 | 最新应采用的表述 |
| --- | --- |
| 7 月：只有 GUI/Mock，GS 或 MuJoCo 未接入 | 其后已完成 GS、场景管理及独立 MuJoCo/MPC；旧总结仅保留为时间线 |
| 8 月：机器人由 MuJoCo/MPC 驱动 | 8 月末主展示已转程序化运动；独立物理模块保留 |
| 8 月：Windows GS 生成管线完成 | 确有历史训练结果，但该旧环境/目录随后清理；当前 office_01 为已有场景资产 |
| 9 月初：机器人碰撞主要为空气墙 | 9 月中旬已加入 V5 Mesh/BVH，并进入主应用 |
| 9 月：前端显示 FieryGS 回放 | 10 月新版 Houdini 室内火场已进入桌面，旧 FieryGS 作为历史/研究积累 |
| 9 月底：新火场尚未集成主应用 | T01 后续已完成 0.1.2 集成安装，0.1.3 接入新版热像 |
| “学习火灾模型已跑通” | 是小规模条件预测预研，尚未证明替代求解器；不是机器人策略训练 |
| “火焰识别实时” | 单图约 38 ms，连续长测约 2.6 次/秒，两种性能口径不得混用 |
| “热像已验证” | 数据导出、接入与自动化有通过记录；0.1.3 实际画面由用户自行验收，结果未取得 |
| “feat: unify real and simulated Go2 motion” | 提交标题和邮件证明适配意图与运动方案，不能独立证明实体机器人闭环 |

### MuJoCo/MPC 历史验收的具体保留边界

T10 的 8 月 5 日记录包含平地运动验收；8 月 6 日记录出现约 45 秒持续弧线故障，新增姿态反馈后 30 秒检查通过，但 60 秒压力问题未完全解决。最后打包提交为 f0f80c8，记录前端 107 项、Rust 71 项、C++ 4 套测试通过；这些是当时结果，不是本次对 0.1.3 全项目重测。不能删掉后续失败，仅保留前一次通过。

### Linux/真机证据缺口

邮件主要列出运动积分、关节动画、mj_forward 刷新、停用 Go2 动力学求解等规范，以及建议执行的验收命令。邮件内的命令仅作为历史文本读取，本次未执行其删除 MPC、克隆或修改工程要求。

在现有材料中没有取得：机器人型号/固件与 SDK 版本、网络连接日志、真实状态订阅、相机回传、Move/Stop 等执行结果、断连停止、定位来源、现场视频或任务统计。本次没有连接机器人，也没有向其他聊天发送消息。

需补充的材料可按下表登记，不必重写整个 Linux 开发过程：

| 项目 | 需要记录 |
| --- | --- |
| 代码版本 | Linux 分支/提交、修改文件、运行入口 |
| 通信连接 | 连接方式、成功时间、日志；敏感地址可脱敏 |
| 只读数据 | 已取得的状态字段、频率、时间戳与坐标系 |
| 视频 | 视频源、分辨率、频率、实测延迟 |
| 运动 | 已成功执行的高层指令、速度范围和停止行为 |
| 安全行为 | 人工停止、超时、失焦/断连处理的实测结果 |
| 任务能力 | 人工遥控、预设路径或自主任务分别达到哪一步 |
| 证据 | 原始对话、终端日志、录屏和日期 |

## 四、版本与复现检查记录

2026-10-04 读取时，当前 Git 最近提交为 e35aa97（9 月 10 日），但工作区有大量较新的已修改与未跟踪文件，涉及 V5 Mesh、room-fire、fire-vision 和热像。不能用这个 HEAD 独立代表当前安装版的全部内容。没有为报告整理执行提交、推送、切分或清理。

本次直接确认 tauri.conf.json 版本为 0.1.3、RoomFireRuntime 已加载热像、fire.rs 存在 D 盘固定火场/Python 路径、机器人运动服务使用 go2-kinematic-animation-v1、碰撞服务载入 V5 Mesh。安装成功和 UI 运行结论来自 T01 历史记录，本次未重新启动应用或检查用户桌面。

## 五、演示材料候选

- [0.1.2 桌面火场截图](C:/Users/Administrator/Documents/quadruped_robot_research/tmp/desktop-fire-0.1.2.png)：历史安装与集成演示。
- [YOLO 多视角结果概览](D:/interiorgs_data/fire-vision/pilot-v1/result/overview.jpg)：展示分割实例，不替代定量评测。
- [连续识别截图](D:/interiorgs_data/fire-vision/pilot-v1/result/stream-proof.png)：与 E08 长测一起使用。
- [室内火场材料与引燃记录](D:/interiorgs_data/houdini-gs/room-fire-v1/scene/materials.html)：解释初始点火、材料假设与后续受热。
- [V5 元数据](C:/Users/Administrator/Documents/quadruped_robot_research/public/mesh-collision/office_01-v5/metadata.json)：碰撞资产版本依据。

正式报告未采用“项目完成 70%”等缺乏任务书依据的百分比；未将论文、专利、经费或真机自主搜索写为已完成成果。

