# V1 历史记录：室内火情最小回合

本文保留 V1 的假设与结果。当前入口已切换 V2，当前命令和状态以同目录 README.md 为准；V1 核心与规则在 episode-v1.mjs / policy-v1.mjs 中保留。

这是独立研究入口，复用 V04 公寓、V05 三维电视 Pyro 和现有 Go2 官方网格。原 React/Tauri 主界面未改为此场景。

## 启动与检查

在项目根目录运行：

```powershell
node node_modules/vite/bin/vite.js --config tools/fire-episode/vite.config.mjs
```

打开 `http://127.0.0.1:8206/`。选择回合后点击“运行规则闭环”，运行结束自动保存每张 PNG、相机参数、图像统计、决策、动作结果、评分和重放检查。输出位于 `outputs/fire_episode_v1/runs/<时间戳>/`。也可逐步移动、等待、处置、采集与保存。

```powershell
node --test tools/fire-episode/episode.test.mjs
node tools/fire-episode/verify-runs.mjs
node node_modules/vite/bin/vite.js build --config tools/fire-episode/vite.config.mjs
# 生产包及相同的本地资源/保存路由
node node_modules/vite/bin/vite.js preview --config tools/fire-episode/vite.config.mjs
```

开发/生产预览均只监听 127.0.0.1:8206。该页须在本地服务下使用，不能直接双击 HTML；GLB、体积缓存和导航 JSON 不内嵌在 JS 包中。

## 接口和时间

`episode.mjs` 不依赖浏览器或模型服务：

| 接口 | 含义 |
| --- | --- |
| `new Episode(navigation, config, seed)` / `reset(config, seed)` | 确定性初始化 |
| `command({type:'moveTo', viewpoint})` | 在静态膨胀碰撞地图上寻找路线并运动 |
| `command({type:'wait', duration})` | 推进世界时间 |
| `command({type:'suppress', target, duration})` | 消耗资源并执行抽象技能；错误位置不产生抑制 |
| `command({type:'report', conclusion})` / `stop` | 报告 controlled / normal / unresolved，评分器独立判断 |
| `proprioception()` | 策略可见机器人状态；不含情景类别和热源真值 |
| `state()` / `fields()` | 仅供渲染与评估的特权世界状态 |
| `recordObservation(packets)` | 验证图像时间戳与当前 tick 一致 |
| `export()` / `replay(log, navigation)` | 保存/重建动作产生的最终世界状态 |

固定步长 0.05 秒。渲染速度只决定每秒执行多少固定步；动作结束后停在准确 tick，等待传感器采集和决策。三路图像在世界暂停时顺序渲染，保存相同 `tick/simTime`、各自的 `capturedAt`、位姿、视图/投影矩阵。这里是同步决策回合，**尚未模拟持续火场在模型推理时继续发展的延迟问题**。

## 首版假设

- **导航：** 从实际 GLB 中三角形生成 4 cm 栅格，截取 0.06–0.65 m 高度带，以 0.34 m 圆盘半径及栅格余量膨胀。覆盖平地运动学包络，不代表动态避障、完整腿部动力学或真实 Go2 足端接触。
- **作业点：** 电视正前方在这一保守地图下不可达；使用右前方 `[5.2,-3.78]`。合法路径绕过茶几。厨房起点 `[8.2,-6.8]` 是另一连通区域，因此正常灶台使用独立回合，跨门移动会返回不可达。
- **技能：** 作业点 0.22 m 范围内、目标为电视且事件已进入异常活动期时，累计剂量到阈值 4 停止热源。资源按动作时间消耗；seed 略微改变响应效率。作业区表示已定义技能的可用范围，**没有模拟喷流视线、灭火剂、材料反应或灭火物理**。
- **处置反馈：** 火焰归零；残烟/表面热状态分别按 9/7 秒时间常数衰减。可选首次处置后 6 秒再次活动。残烟沿用停止时的体积形态并衰减，没有额外求解停源后流动；原始 10 秒缓存末帧保持，不循环。所有数值是任务参数。
- **RGB：** 61 帧，6 Hz，72×42×40 固定格，5 cm 采样；读取原 Bake 的色带/强度。每帧 SHA-256 校验，先解码再插值，场景深度裁剪体积。重采样、有限步进、简化散射和显示合成不是 Houdini 最终渲染复刻。
- **热像：** 单独绘制几何表面相对热状态，保留表面遮挡。电视外壳及灶台使用集中参数热代理；没有摄氏温度、发射率标定、气体辐射、热传导空间分布或热相机噪声模型。不是给 RGB 换色。
- **机载视角：** 虚拟相机位于机器人中心上方 0.50 m，自动朝向已知家具；尚未模拟云台动作或真实安装外参。截图保存该虚拟相机的实际矩阵，不能当成真实 Go2 标定。
- **感知基线：** 对已知静态家具区域做手写像素变化/颜色统计；可见区域来自独立几何掩码。掩码只编码家具身份，不编码燃烧状态。已知地图语义及可见性是有利的仿真先验，真实系统须用标定/检测替换。策略不读取 `fields()`、剂量、停止时刻或评分器。**该规则不是 GPT/VLM，也不是现有 YOLO 权重的推理结果。**
- **正常用火：** 低位机载相机被厨房台面遮挡，不能看到炉头。首版根据固定 RGB 中已知炉头区域的两次蓝色活动变化作正常用火判断，机载遮挡保持为未知。当前负例只包含已知灶台的正常活动；不能据此泛化为灶台火焰永远无需处置。后续需加入同一灶台的异常扩散/失控回合。
- **评分：** controlled 需要真值已停止且余热低于 0.18，并有两次间隔至少 2 秒、近 10 秒内、目标可见的低热观测；normal 需要两次间隔至少 2 秒的可见炉头蓝色 RGB 变化证据且未消耗处置资源。错误结束、未确认和超时均保留日志。

运行日志含评估真值，后续训练不能把整个 `episode.json` 原样交给策略；应只选传感器、机器人状态和动作历史。文件重放校验复现动作状态，图像以保存的 PNG 和哈希作证据；它不宣称跨 GPU 逐像素确定性重渲染。

## 当前验证记录（2026-11-12）

13 个 Node 核心测试通过，独立页面生产构建和原前端 TypeScript 检查通过。实际浏览器跑通标准电视（25.25 s / 资源 5）、无效位置后换位（27.25 s / 7）、再次升温（36.25 s / 10）及正常炉头（6 s / 0）。这些是开发回合，不是统计成功率。

生产包另跑标准电视回合：`outputs/fire_episode_v1/runs/2026-11-12T07-16-18-999Z-372c65/episode.json`，30 张图像、16 个 Go2 网格资源全部就绪，浏览器 error/warn 日志为空。该日志包含实现文件的 SHA-256。完整检查结果在 `outputs/fire_episode_v1/validation.json`；页面截图为 `outputs/fire_episode_v1/closed_loop_preview.png`。

保留的早期灶台失败回合 `2026-11-12T07-06-00-470Z-dadb00` 是“依赖机载热像但目标被台面遮挡”的开发诊断，不计为最终规则通过。原规则到 108 秒正确返回未确认，未进行处置。当前回合使用固定监控中可见的炉头证据。

## 重建派生资产

需 Python 的 numpy / scipy / trimesh 和本机 Houdini hython。不会改写原 HIP 或重求解原始 Pyro。

```powershell
& D:/anaconda/python.exe tools/fire-episode/prepare_navigation.py
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/export_browser.py outputs/home_flat_model_v05 --first 1 --last 241 --stride 4 --output outputs/fire_episode_v1/volume --cell-size .05 --lower 3.0 0.65 -4.7 --upper 6.6 2.75 -2.7 --translation 0 0 0 --field-scales 5 1 2 --fields density flame fuel_mask --report-name simulation_report.json --bake-hip outputs/home_flat_model_v05/Qiju80_TV_fire_v05.hipnc --bake-node /obj/TV_FIRE/pyrobakevolume1
```

资产路径/哈希写入 `navigation.json` 与 `volume/metadata.json`。后续扩展数据集前应固定协议、场景分组和开发/留出划分，再接入零样本模型与策略训练；本页的演示成功不属于独立测试集性能。
