# 当前燃烧开发入口

这是正在使用的 GS 燃烧管线。房间烟火与 RGB 识别已接入主应用；新实验先在预览中验证。后续在本文件更新当前参数、操作与限制，不再为每次小调整新增日期说明、完整对照和报告生成器。

## RGB 火情空间记录（2026-10-14，原型；定位准确性尚未达标）

入口：[多视角定位预览](http://127.0.0.1:8197/index.html?source=gs-generalization&case=room-fire&vision=1)。左侧“开始定位（暂停火场）”固定当前火场时间并开始 RGB 识别；平移相机从至少三个位置观察同一区域。大画面保持可操作的三维场景，右下角小窗显示有延迟的 RGB 识别；证据足够时，橙色虚线候选直接投影到主画面，随当前相机更新。俯视图、数字坐标与 JSON 导出收进折叠详情。主应用源码共用定位算法和投影标记，但尚未更新已安装的 0.1.3。第一人称下使用同一条采集管线；本轮没有操控用户页面或替用户验收实际画面。DOM 标记在画布之外，不进入识别输入；它是**不处理遮挡的候选投影**，不能据此认定标记位于某个家具表面。

方法仍以 RGB 分割轮廓中心的多视角三角化提出候选，新增**完整轮廓重投影核验**：候选投回至少三个独立视角时须落在预测火焰轮廓内；若两个独立视角的 GS 深度显示候选位于背景前方、但该处没有预测火焰，则撤下候选。允许一次漏检，视野外、被 GS 遮挡或深度未知时不作负证据。无火焰检测的帧也可参与撤销旧记录。烟雾遮挡不由背景深度表达，反复漏检仍可能撤下真实火焰，这不是严格的存在性证明。还没有完整的体素视觉外壳重建，中心提案的误匹配问题仍存在。

使用 GS 世界坐标中的已知相机位姿。每帧 RGB、相机矩阵、投影和黑边缩放同步保存；响应回来后沿用拍摄时的位姿，不能使用当前相机。至少 0.25 m 平移、5°视差、三个独立观察位置才产生候选；排除低置信度、贴边区域、模糊对应、负深度和大交会残差，限制为 12 m 内。每轮最多 16 个观察位置。范围估计有 0.3 m 下限，仅为启发式，不是统计置信区间。v2 JSON 附带轮廓与逐候选支持/缺失/未知票；为避免复制大量缓存，不包含完整深度帧，不能单靠导出文件重算所有负证据。

GS 深度**只用作遮挡上限**：火焰应在可见背景表面之前，不把桌面/墙面的深度直接作为火焰深度。现场采集要求 RGB 位姿与 GPU 深度位姿一致；缺少同步深度则跳过，轮廓中心深度未知也不定位。推理只接收 RGB；定位不读取 Pyro、温度、点火事件、物体燃烧标签或真实火源坐标。相机位姿目前来自仿真，不代表已经有真实机器人 SLAM。停止识别后的返回、时间跳变、隐藏火焰、恢复播放和场景重置都有相应失效处理；普通相机运动不使已拍摄的空间观察失效。

**已跑结果及失败边界：** 通过持久推理 worker 重放同一 24 秒时刻的 5 张已有 val/test RGB；4 个视角有可用区域，未得到三视角候选。补入 5 张已有训练路线图作开发诊断后，10 张图形成 8 个采样位置、4 个候选。它们到缓存中 `flame > 0.06` 体素中心的最近距离约为 0.480、0.042、0.195、0.775 m；其中 2 个超出各自 0.3 m 的启发式范围。该体素查询仅作事后诊断，不进入定位，而且不是燃烧物体位置真值。不能据此报告“定位精度达标”或把训练路线混入留出测试指标。

此失败促使增加同步 GS 遮挡上限；12 项针对性测试覆盖黑边/轴方向、三视角交会、退化基线、模糊对应、多目标、深度上限、凹轮廓中心落在火焰外、可见漏检撤销、未知/遮挡不误撤销和延迟/会话清理。旧 RGB 数据没有同步深度，新版重放仍为 8 个位置、同样 4 个候选，**尚无定位精度改善的实测证据**。结果在 `result-mask-consistency.json`；不能宣称已修复上述 2 个偏差。当前标记始终称“候选”，不驱动机器人导航；俯视图不含障碍物。

**研究依据与下一步取舍（本次只核对公开摘要/方法说明，未声称复现）：** [2026 年万花筒火焰层析研究](https://diglib.eg.org/items/a8395288-be90-4ef5-b836-9cbdc600c0ab) 用镜面与固定高速相机同时获得多个视角，并用火焰视觉外壳约束重建空间，启发本次整片轮廓约束；它的同步采集条件不同于单目走动。[CVPR Workshops 2025 的概率占据体积方法](https://openaccess.thecvf.com/content/CVPR2025W/WiCV/html/Alturki_Enhanced_Multi-View_Pedestrian_Detection_Using_Probabilistic_Occupancy_Volume_CVPRW_2025_paper.html) 将多视角轮廓用于三维区域约束，但对象为行人，不能移用其精度声明。[2025 年消防机器人火焰定位研究](https://www.sciencedirect.com/science/article/pii/S0921889025002441) 使用 YOLOv5s 与标定双目估计三维位置。对于本项目动态火焰，优先考虑同步双目 RGB + 已知基线，再评估轮廓空间支持；单目移动时只能先做稳定的燃烧区域历史估计，不能假设火舌跨时刻不变。本轮未增加第二相机、SLAM 或自动导航，也未重新训练。

数值测试：`npx vitest run src/services/room-fire/fireLocalization.test.ts`。已有 RGB 重放：`localization_pilot.py`（火焰识别 Python 环境），可加 `--add-development-views`；然后 `node --import tsx tools/fire-vision/replay-localization.ts <observations.json> <result.json>`。小型结果保存在 `D:/interiorgs_data/fire-vision/spatial-pilot-v1/`，没有重新训练模型或计算火场缓存。主应用类型检查、前端生产构建与预览打包通过；页面行为、帧率及最终位置验收仍待用户检查。

## 椅背分层热力有限元（2026-10-05，当前实验）

### 烟火受光试验（2026-10-08，用户反馈不如原版，默认关闭）

入口：[烟火受光对照](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair116-fem&radiance=1)。默认停在气相 4 秒的椅背视角，显示原效果；手动勾选“启用实验受光”比较，仍能移动相机和播放完整 8 秒。用户反馈“不如原来的好”，不再以“新版”或已验证提升表述。反馈时页面地址为 `chair116-deform&radiance=1`，但实现仅支持 `chair116-fem`；无法仅凭此地址确定此前具体比较的画面，尚不能给视觉退步作因果归因。已增加不支持场景的明确提示，场景切换时移除无效参数。旧地址默认逻辑不变，未更新安装版。

此次复用椅背 FEM 的全部 97 帧气相缓存，不重算燃烧、不改源强与形态。在新版着色器中，先解码 sqrt 编码的八个邻居再插值；取消额外的火焰强度调色与发光高光压缩，保留原 Pyro Bake 色带，在线性空间合成后统一作一次显示映射。它是恢复原美术色带，不是把 fuel_mask 当温度做黑体重建。

另烘焙 32×44×31 的三维入射火光，97 帧 RGBA16F 共 32.30 MiB；以六个轴向离散方向、逐体素解析消光积分得到平均入射发光，再以假设散射反照率 0.6 照亮烟雾。数据随气相时间播放，与视角无关；固定烟雾系数 7，亮度仍可线性调整。新模式锁定烟雾浓度，避免运行时改浓度却继续使用旧消光条件烘焙的光场。所有输入/输出帧有哈希绑定，旧燃烧缓存未覆盖。

这是粗角度的单次散射近似：尚无家具阻挡入射火光、方向性相函数、多次散射、速度场插帧或新的环境反射。六个方向可能带来方向偏差，半分辨率光场也会平滑受光细节。GS 深度仍参与最终可见性裁剪，但这不等于光场烘焙已考虑家具遮光；不能称作 Cycles 或物理标定的辐射解。

[离线诊断页](http://127.0.0.1:8196/houdini-assets/chair116-thermofem-v1/radiance-study/index.html) 比较气相 2、4、6 秒：旧版算法、新版预览算法、原始浮点气相参考。相同椅背相机、480×360；前两列 320 步，原始浮点列 640 步。为隔离烟火链路，该页只绘制中性背景上的体积，没有 GS 与固体深度，是 CPU 积分诊断而非浏览器实拍。原始浮点列仍共享较粗的烘焙光场和导出天空透射；不代表完整高质量渲染真值。多项改动同时开启，不能单独据此给各项改动排序。

复现脚本 `tools/houdini-fire-test/radiance_study.py`：Hython 执行 `export-float` 保留三个原始场；普通 Python 执行 `bake`、`render`。仅产生这一组小型诊断和一套光场，存于原实验下 `radiance-study/`。运行及数值记录为其中 `metadata.json`、`verification.json`。类型检查、预览构建、GLSL ES 3.0 离线编译、帧哈希/半浮点有限值和 HTTP 资源检查已通过；这些不代替实际浏览器 GPU 性能、画面和用户验收。

### 火焰展示质量审查（2026-10-08，仅研究，未改画面）

用户要求探究论文火焰为何比现有展示更好。本次核对了论文正文/图片、当前着色器、导出脚本及椅背/房间缓存元数据，没有操控用户页面，也没有生成新的仿真缓存。以下区分已确认实现差异与尚需同缓存渲染验证的视觉归因。机械模型变复杂并不自动提升气相形态或显示质量。

**论文的实际展示手段。** Pirk 2017 第 7.0.1 节明确使用 GPU ray marching、温度到颜色/透明度的映射、两遍高斯滤波形成辉光，以及随流体运动的火星；常见速度网格 64³、温度/烟 128³，不能归因于“全靠离线高精度”。FlameForge 2025 第 5 节明确最终图片用 Blender 4.0 Cycles；正文并未提供足以复现每个镜头的曝光、采样、降噪与合成设置，不能凭图推测这些设置都已开启。其气相网格也并非一律很大。Kala 2024 的混合 MPM/不可压流体论文明确有高温区粒子采样与温度输运改进（4.2.4、4.4），说明形态保存亦有专门设计，但未查到其最终渲染器设置。Boigné/Pyromechanics 等工程论文中的实验照片不应当作它们的合成渲染成果。

**当前代码/资产确认的差异：**

| 环节 | 当前事实 | 对视觉的可能影响 |
| --- | --- | --- |
| 发光颜色 | `houdiniVolume.ts` 的 `uLookdev` 在 Pyro Bake ramp 后再次用 `flame` 强度覆盖颜色；椅背预览强制开启 | 将来源和温度不同的区域压到较窄的橙色族，削弱原配色差异。并非实际黑体温度映射 |
| 高光 | 在最终色调映射前另做 `Le /= 1 + luminance(Le)/1.5`；输入亮度 1/10/100 分别变为 0.60/1.30/1.48 | 能避免白块，却可能让很亮的火芯与普通区域差异变小；不是整条链路完全没有色调映射 |
| 烟中火光 | `localGlow` 只由同一采样位置的 emission 决定，另有垂直天空透射近似；导出要求 `enablescatter=0` | 没有跨空间计算邻近火焰照亮烟团，也没有真实多次散射/方向性阴影，烟火接触可能显得分离 |
| 家具受光 | 少数代理点光源，`castShadows=false`，静态照明代理；GS 背景由已显示的 RGBA8 颜色反解近似线性值 | 原始拍摄光照已含在 GS 中，反解不能恢复真实 HDR/材质；难以获得与火焰分布一致的反射、暗部和遮光 |
| 时空精度 | 椅背求解体素 2.25 cm，导出约 2.5 cm（64×87×62）；房间 4.5 cm → 约 5.5 cm（174×58×124）；两者 12 fps | 薄火舌、间隙及快速摆动可能在缓存中损失。总网格大小不能跨场景直接比较，需比较火舌宽度占几格 |
| 时间插值 | 仅线性混合两帧标量体积，导出没有 velocity | 两处不同位置的火舌会淡入淡出，而不是沿流场迁移；不能把平滑播放等同于真实中间状态 |
| 空间插值 | RGBA8 储存 sqrt(field/scale)，GPU 在编码空间线性滤波后平方解码 | 高梯度处存在低估。无量化时两点 0/1 的中点得到 0.25，解码后插值应为 0.5；不是随机噪声，也不等同于扩大体素。椅背与房间导出上界截断均为 0，并不能排除此偏差 |
| 气相形态/源 | 表面热释放经过噪声调制、栅格化和燃料/温度上限，火焰寿命与湍流为制作参数；固气时间不统一，未闭合气相回热 | 宽而持续的释放区域可能形成连片上升羽流；仅增强扰动不保证形成合理的细火舌和空隙。需查原始场才可判断是否是主要瓶颈 |

**优先级建议。** 先取同一缓存、同一相机的少数代表帧或短片，建立一个保留浮点场的离线渲染基准；拆出发光、烟雾透射与烟雾受光，检查显示映射只按明确意图使用。修正编码空间插值，验证适量高光辉光与火光在烟中的传播，再处理环境受光。若原始场在这一基准中仍是粗柱状，再更改局部供燃、气相寿命/尺度和模拟分辨率。该顺序用一次短诊断区分“没有生成细节”和“细节在输出链丢失”，不批量做完整对照缓存。离线固定镜头成片与可自由视角三维回放是不同交付；最终应把适合烘焙的三维散射/照明数据接回 GS，不把一段二维电影当成三维替换完成。

参考：[Pirk 2017](https://storage.googleapis.com/pirk.io/papers/Pirk.etal-2017-WoodCombustion.pdf)、[FlameForge 2025](https://jonathank.de/research/paper/Liu2025_flameforge.pdf)、[Kala 2024](https://arxiv.org/html/2408.07276v1)、[SideFX Pyro 着色](https://www.sidefx.com/docs/houdini/pyro/shading.html)、[Pyro Bake Volume](https://www.sidefx.com/docs/houdini/nodes/sop/pyrobakevolume.html)。其中 SideFX 明确区分 smoke、fire 与 scattered emission，给出温度到显示黑体颜色的映射以及散射场烘焙；本项目当前只实现了其中一部分。

入口：[椅背热力 FEM](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair116-fem)。仍由用户检查画面；选择“只看椅背形变与碳化”，在椅背近景比较起火前与末段。旧简化梁版本保留，主应用安装版没有替换。

本版把“碳化量换算目标角度”替换为受力平衡。用可靠归属的 565 个 SOG 中心拟合椅背曲面，沿法向补出假设的 8 mm 厚度；640 个 Hex8 单元、935 个节点，两个底部角区作为假设连接。160 根不重复计量的热柱各有 8 层，两面独立输入热通量，隐式求解厚度传热与辐射，再计算失水和 Arrhenius 热解。两侧通量来自旧椅子材料模型的回热记录，座垫和椅架继续用原材料历程。

力学采用总拉格朗日 St Venant–Kirchhoff 弹性、各向异性的自由收缩应变及随温度和剩余木材变化的有效刚度。在重力和连接约束下，用一致切线与 Newton 线搜索求 49 个准静态平衡状态，插值为 193 帧；没有给定弯曲方向、角度或最终位移。工程假设为有效初始弹性模量 2 GPa、泊松比 0.28；完全失水时横向/纵向/厚度自由收缩 1%/0.2%/2%，热解增加 2%/0.5%/5%，炭层保留初始刚度的 1.5%（另乘温度衰减）。这些数值不是椅子的实测材性。

当前代理节点最大位移约 5.50 mm，实际 GS 中心最大位移约 4.18 mm，比旧版 12.05 mm 小。两者使用的热状态、几何及力学机制不同，不能据此判断谁更接近真实椅子。49 次平衡的最大自由节点残余力为 1.81e-5 N 以下；刚体客观性、兼容自由收缩、独立数值导数与一致切线检查通过。热柱内部质量误差小于 1e-13 kg、显热账目误差小于 1e-7 J，只说明离散账目闭合，不代表边界热流准确。

GS 用 Hex8 局部仿射嵌入保留相对于代理面的原有偏移，并更新位置和 `F Σ Fᵀ` 协方差。随动燃烧源和碰撞三角形采用同一个映射；每根热柱的燃料/热释放按权重分给 GS 支持的表面，避免双面重复计量。重新求解 8 秒 Pyro，输出 97 帧三维体积，播放时仍可自由移动相机。代码为 `chair_thermofem.py`、`thermo_fem.py`、`fem_binding.py`；数据位于 `D:/interiorgs_data/houdini-gs/chair116-thermofem-v1/`。

本版仍有明确边界：没有沿板面的热传导、完整正交各向异性木材本构、接触、分层开裂、断裂或气体回热；温度和时间没有与 Pyro 统一。96 秒材料过程映射到 8 秒气相是制作时间映射，不能作热交换的共同物理时钟。拟合面与 GS 中心的 RMS 距离约 10.3 mm，厚度及隐藏连接不是重建真值；局部仿射绑定也不是 VR-GS 两级嵌入的复现。全积分粗 Hex8 可能偏硬，尚未作网格收敛验证。照明代理、机器人碰撞和主应用热像没有随此实验更新。

自动检查：6 项固相传热测试、FEM 力/切线检查、预览构建与项目类型检查通过；97 帧导出哈希、温度/碳化/位姿字节数和哈希、四元数连续性及时间索引通过。所有采样点局部变形梯度行列式最小约 0.908，无翻转；Pyro 用时约 104 秒，无求解器警告，导出无上界截断。缓存合计约 1.15 GiB。页面及主要资源 HTTP 可读；未执行浏览器视觉检查，不能据此宣称画面效果提升。

复现顺序：普通 Python 运行 `chair_thermofem.py thermal`、`mechanics`、`prepare`（SciPy；建议 `OPENBLAS_NUM_THREADS=1`），Hython 运行同脚本 `sources`；随后 `chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair116-thermofem-v1 --voxel .0225 --frames 193 --cache-stride 2 --morphology --fresh-fuel-delay .05`，Hython 运行 `chair_thermofem.py package`，普通 Python 运行 `verify`。网页打包仍使用 `node tools/houdini-fire-test/build-gs-native-preview.mjs`。只维护这一份新实验缓存，不批量生成对照。

### 材料消耗与体积变化：论文复核（2026-10-08，尚未实现的新路线）

用户指出燃烧不应只有弯曲。本次只审查代码、现有缓存与论文，没有修改仿真参数或生成新的大体积缓存。当前 FEM 不是纯弯曲：末帧积分代理体积从 0.001113595 m³ 降为 0.001097534 m³，减少 1.4423%；热柱中木材加炭的干固相质量从 0.601701 kg 降为 0.571855 kg，减少 4.9603%。两者不是同一概念，质量变化也不能直接作为 GS 的 alpha。炭在所有层中只增不减，尚无炭氧化；固定单元连接和原表面绑定无法生成烧蚀空洞。热学仍采用固定层厚，与力学变形后的传热路径未闭合。

文献所支持的机制需要分开：

| 文献 | 已核对的内容 | 对本项目的用途及边界 |
| --- | --- | --- |
| [Pirk 等，2017](https://storage.googleapis.com/pirk.io/papers/Pirk.etal-2017-WoodCombustion.pdf)，6.3.1–6.3.2 | 用剩余原木厚度和炭层厚度计算表面法向退缩；杆件受力形变、断裂另外计算 | 表面烧薄与结构弯曲应分别建模。其树枝截面/经验断裂规则不能直接当家具板壳模型 |
| [FlameForge，2025](https://jonathank.de/research/paper/Liu2025_flameforge.pdf)，3.2.2–3.2.4、6 | 体素分别维护挥发组分与炭的剩余量，两者以不同速度消耗；更新 SDF 以反映材料边界与遮蔽 | 借鉴“材料状态改变几何边界”的架构；其反应和供氧遮蔽简化，未解决通用断裂，不当作完整木材化学真值 |
| [Boigné 等，2021](https://doi.org/10.1016/j.combustflame.2021.111737)，2.2、4.4 | 用原位 XCT 区分密度下降、热解收缩与炭氧化退缩；本研究样品纯热解体积比约 0.675±0.04，顺纹/横纹变化不同 | 用质量、密度及体积之间的关系约束参数。不能直接把这些 1.6 cm 木样结果赋给未知胶合椅背，也不能把有氧退缩全归为热解收缩 |
| [Lahouze 等，Pyromechanics，2025](https://doi.org/10.1016/j.fuel.2025.134557) | 在多孔介质框架中组合弹性、热膨胀与热解应变，三维各向异性，PATO 实现并与两组木粒实验比较 | 后续本构和传热/质量/应力耦合的主参考；应力预测不等同于已经实现裂纹扩展 |
| [Baroudi 等，2017](https://arxiv.org/abs/1604.01249) | 惰性气氛实验和 FEM 解释热膨胀、软化及各向异性引起的表面屈曲/裂纹拓扑 | 裂纹不能只按“碳化程度超过阈值”涂一张纹理；需材料破坏或脱粘模型，论文也不能替代通用三维断裂求解器 |
| [Caraccio 等，2025，VOF 热解模型](https://arxiv.org/html/2510.17588v1) | 分别追踪多孔颗粒界面、孔隙率与收缩，明确区分物体整体运动与收缩运动 | 对“体素烧掉”应如何表达很有帮助；其验证为热解，不能声称已经验证有氧火灾和家具坍塌 |

推荐改造顺序（工程方案，不是以上任一论文的原样复现）：

1. **局部材料体积成为统一状态。** 椅背薄板先用材料空间分层单元，保存木材、炭、灰/惰性残留、水、温度和方向；区分单元被材料占据的份额与材料内部孔隙率。固定欧拉体素大小不变，材料边界通过占据份额/SDF 变化；拉格朗日 FEM 单元则会随收缩改变实际体积，二者不能混称。
2. **质量—体积闭合。** 选定“本征密度+孔隙率”或经过实验约束的体积收缩关系，统一确定无应力体积变化、力学收缩与更新后的导热距离。若用本征密度，体积关系可写为 `V_bulk = sum(m_i/rho_intrinsic_i)/(1-porosity)`，不能再把已包含孔隙的体密度代入并重复计算孔隙。反应应变与表面退缩也不能对同一份热解质量损失重复扣体积。
3. **炭消耗与移动表面。** 热解产生挥发物及炭，炭进一步在有氧边界反应并留下灰；炭氧化受温度及氧输运约束。当前气相没有氧气变量，第一阶段如用外界氧浓度和表面传质阻力，必须明确为局部边界近似，不能把封闭内部炭也当作充分供氧。只在材料确实耗尽处移除占据；灰层是否保留、剥落分别建模。
4. **新表面与 GS。** 保留外部 GS 外观；用材料代理生成新暴露的炭面/孔壁，再采样为高斯或混合网格绘制。原扫描没有内部外观，需明确采用合成材料。消失的是不再被固体支持的外表面高斯，而非按整体剩余燃料统一降低透明度。同步更新火源、碰撞与热边界，保证穿孔后火焰能穿过，烧尽处停止释放燃料。
5. **剩余截面与破坏。** 将材料占据、质量和强度反馈给现有 FEM；发生脱离时需要拓扑断开、自由块运动和接触。先验证局部烧薄/烧穿及残留炭层，再按应力/断裂能与层间黏结建开裂/剥落，不用预设时间触发坍塌。

下一可验收结果应是椅背热点逐渐变薄、炭层保留后继续消耗、在条件允许处形成有内壁的局部穿孔，且火源与碰撞同步改变。是否能烧穿取决于累计热输入、供氧、厚度与材料状态；当前 96 秒不能强行保证烧穿。此路线完成前，不应继续用更大弯曲角或全局透明化替代材料消耗。

## 椅背受热形变原型（2026-10-05）

入口：[椅背形变](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair116-deform)。选择“只看椅背形变与碳化”，比较“起火前原形”和“末段形变”；“表面诊断”显示随动燃烧采样点。原房间火场不变，尚未替换安装版。

`chair_deformation.py` 复用椅 #116 的前 96 秒材料历程，映射到 8 秒烟火时间。材料编号绑定在静止参考表面；温度、表层碳化与剩余质量驱动有固定根部的简化梁弯曲。不可逆曲率系数、有效刚度与松弛时间均为假设。没有用时间直接触发坍塌；也没有求解完整木材弹塑性、断裂或气体回热。末帧弯曲约 7.41°，最大高斯位移约 1.20 cm，属于小形变验证。

565 个可靠对应的椅背高斯烘焙位置、四元数和尺度，协方差按 `F Σ Fᵀ` 更新，透明度不变。205 个带椅子标签却远离支持椅面的候选被排除。烟火源使用同一形变、逆转置法线和原材料编号，斑块噪声保持材料空间坐标。原网格中属于椅子的面独立变形，其他面固定；Houdini TimeBlend 插值子帧位置，SDF 与栅格化速度 `v` 一起输入 Pyro，重新求解烟火。

完成 193 步、2.25 cm Pyro 求解，保存 97 帧，浏览器体积 2.5 cm / 12 fps。数值检查通过：固定根部、无负 Jacobian、协方差重建、连续四元数、源强预算、非目标碰撞体固定、所有回放帧哈希/索引与零数值截断。求解约 86.6 秒、无警告；整个实验约 1.13 GiB。实际画面和浏览器 GPU 运行验收留给用户，构建通过不能替代画面验收。

本版仅验证“材料 → 有限形变 → 动态源/碰撞 → 新气相缓存 → GS 回放”的单向管线。照明代理仍为静态近似；未更新机器人碰撞网格、热像数据和高斯球谐方向，未制作烧穿后的内部表面，不是完整的气固双向燃烧系统。

输出：`D:/interiorgs_data/houdini-gs/chair116-deform-v1/`，数值记录为其中 `verification.json`。重建命令：

```powershell
& 'D:/anaconda/envs/fire_gaussian_win/python.exe' tools/houdini-fire-test/chair_deformation.py prepare
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_deformation.py sources
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair116-deform-v1 --voxel .0225 --frames 193 --cache-stride 2 --morphology --fresh-fuel-delay .05
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_deformation.py package
& 'D:/anaconda/envs/fire_gaussian_win/python.exe' tools/houdini-fire-test/chair_deformation.py verify
node tools/houdini-fire-test/build-gs-native-preview.mjs
& 'D:/anaconda/envs/fire_gaussian_win/python.exe' tools/houdini-fire-test/serve-gs-native-preview.py
```

### 力学路线的文献依据与原始建议

旧原型在预设方向上将截面碳化量换成目标角度，再作指数松弛；有效刚度没有进入受力平衡。7.4° 不是结构力学预测。上述 FEM 版本已替换这一核心，其余未实现项仍按下述边界保留。

- [Pirk 等，2017](https://storage.googleapis.com/pirk.io/papers/Pirk.etal-2017-WoodCombustion.pdf)，第 6.3 节：把表面炭化收缩与杆件弯曲/扭转/断裂分开；杆件受到重力，质量损失改变机械响应，断裂阈值仍含经验参数。适合借鉴椅架的杆件表示。
- [FlameForge，2025 正式版](https://jonathank.de/research/paper/Liu2025_flameforge.pdf)，附录 A、第 6 节：木桥用 PBD 杆图与体素燃烧交换密度/质量信息，机械步骤通常运行到收敛；通用断裂仍未解决，气体也没有显式氧气化学。不能把摘要中的双向耦合理解成任意家具的完整破坏求解器。
- [Kala 等，2024：A Thermomechanical Hybrid Incompressible Material Point Method](https://arxiv.org/html/2408.07276v1)，第 3.5、4.2、4.4、4.7 节：温度相关本构、收缩与热传导进入 MPM；火柴例采用准静态求解。点火速度仍可人工控制，木块裂纹使用后处理网格方法，不等同于已校准的木材断裂预测。
- [VR-GS，2024](https://arxiv.org/html/2401.16663v2)，第 4.3 节：借鉴代理体积驱动 GS 的两级嵌入，减少单元交界处尖刺；其动力学实际使用 XPBD，材料参数也需要假设/调节。我们采用 FEM 会是自己的方法组合，而非复现 VR-GS 求解器。

建议当前椅背采用有厚度的分层热力有限元代理：重新保留/计算厚度方向温度、含水、未热解木材及炭层状态，更新材料刚度与有方向性的自由收缩，再在重力、真实连接位置约束和接触条件下求非线性平衡。形变方向和幅度来自这一平衡。椅架以后可用杆件；需要大范围破碎/灰化时再评估隐式 MPM，避免为当前局部弯曲先替换整套气相求解器。

现有固相内部有分层热状态，但 `material-states.npz` 导出的是表面/汇总字段，不能直接恢复完整三维温度应力场。材料厚度、纤维方向和连接位置还需明确假设。完整气固热反馈还要求统一热学单位和物理时间：现有 Houdini 温度不是开尔文，96 秒材料过程映射到 8 秒气相也只是制作时间映射；不能直接当作同一物理时间步交换热量。下一版先完成固相热力学，再单独完成这一耦合接口。

## 房间火灾：材料分区与邻近引燃

入口：[室内火灾](http://127.0.0.1:8196/index.html?source=gs-generalization&case=room-fire)；[材料参数与引燃顺序](http://127.0.0.1:8196/houdini-assets/room-fire-v1/scene/materials.html)。输出固定为 `D:/interiorgs_data/houdini-gs/room-fire-v1/scene/`，此前局部火场保留。

`room_fire_scene.py` 为目录中全部 514 个对象分配假设材料，纠正水果/餐具被旧材料标签识别为金属、木头、织物的明显冲突。本次实际几何范围为左墙柜体、中央与右侧餐桌区，得到 166 个有支持表面的对象、32553 个表面单元，碳化映射 98249 个高斯。瓷砖地板、墙柱、石材台面、玻璃、金属及陶瓷餐具不供燃；高含水果实/鲜花采用高引燃剂量、低源强。未识别或没有支持表面的物体不会凭空生成火源。材料表的数值不是实测数据，失水折算入引燃剂量，没有独立的水分或蒸汽方程。

三个局部初始点：座椅 #116（0 秒）、座椅 #125（2 秒）、木柜 #54（4 秒），半径均为 14 cm。其余引燃由累计受热触发，随后沿同物体真实网格邻接关系推进有限燃料前沿。为解决近邻采样遗漏大部分燃烧表面的问题，将所有燃烧表面功率汇总至 20 cm 源组，向 1.6 m 内的其他物体接收点传递；30 cm 高的等效火焰辐射点经过完整场景三角形遮挡检查，每源组接收比例上限 32%（当前最大约 12.84%）。这是简化、单向的制作模型：前沿速度为美术参数，未求解气相到固体回热、缺氧、通风驱动、轰燃或结构失效。

24 秒材料时间线中共有 40 个对象出现燃烧，包括 5 张桌子、25 把普通/吧台座椅、1 个柜体、4 个托架、3 个纸制品及各 1 个小水果/鲜花对象。末帧 35 个对象源强超过 100 W，源强代理约 4.62 MW，不能作为真实火灾热释放率引用。初始点与后续引燃区分保存；父对象记录的是引燃时最大瞬时热贡献者。材料时间压缩 12 倍，实际火灾时长不能直接按片段秒数理解。

烟火保留连续斑块供燃、短火舌和分层调色；较大范围使用 4.5 cm Pyro 网格、完整房间碰撞，并将烟耗散从 0.05 降至 0.018以保留顶部烟气。此次源项在逐物体表面归一化后统一栅格化、限幅，未宣称限幅后仍保持各对象体积预算或真实能量守恒。每帧推进求解，只保存回放所需的隔帧缓存，避免重复占用。

已完成 577 帧求解、约 574 秒，无求解警告且所有字段有限。导出 289 帧、12 fps、24 秒，约 5.5 cm / 174×58×124 网格，全部文件尺寸/哈希/固相索引通过检查、量化零截断；体积约 1.35 GiB，整个案例约 9.56 GiB。材料燃料单调减少、三个初始点及所有后续引燃父对象的时间先后关系已核对。末帧高于 3.05 m 的火焰为零，仍有约 1.1% 烟密度积分在顶部薄层，故不能宣称烟气完全不受域边界影响。实际浏览器可见多桌椅燃烧与柜体局部扩大，近景火舌仍偏柔，厚烟层偏弱；未达到照片级严重室内火灾。含水率/密度/比热仅记录材料假设，当前实际积分的是有限燃料、有效剂量与源强，没有独立水分/温度方程。

浏览器已检查初期 3 秒、柜体 12 秒、多区 21 秒以及从头播放到 24 秒自动停止，控制台无错误；材料记录页面可读。截图位于案例 `preview/`，默认停在 21 秒火场总览。

重建：Anaconda 顺序运行 `room_fire_scene.py geometry`、`prepare`、`details`；Hython 运行 `room_fire_scene.py sources`，然后：

```powershell
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/room-fire-v1/scene --source-manifest source_manifest-patches.json --frames 577 --voxel .045 --fresh-fuel-delay .08 --name pyro --morphology --cache-stride 2
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py export --case-directory D:/interiorgs_data/houdini-gs/room-fire-v1/scene --pyro pyro --volume volume-patches --cell-size .055 --stride 2
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

## 多点起火场景：中央餐桌组

入口：[中央餐桌组多点起火](http://127.0.0.1:8196/index.html?source=gs-generalization&case=multi-ignition)。输出固定为 `D:/interiorgs_data/houdini-gs/multi-ignition-v1/central-table/`，原桌椅斑块版本保留。选择桌 #113 周围的座椅 #116、#117、#115，保留座椅 #114 及外围家具不燃。

| 对象 | 起火过程起始（回放秒） | 场景角色 |
| --- | --- | --- |
| 座椅 #116 | 0 | 保留原座垫点火与材料时间线 |
| 座椅 #117 | 2 | 独立初始火源，源项系数 0.8 |
| 座椅 #115 | 3.5 | 独立初始火源，源项系数 0.65 |
| 圆桌 #113 | 4 | 保留原有椅子热暴露触发与桌面传播前沿 |

新增座椅采用真实 GS 支持的重建表面，按朝向桌心的物体坐标映射已有座椅的假设材料历程；映射距离 95 分位约 5.2/5.3 cm。点火发生在座垫，不复制悬浮的火焰体。独立点火时间属于场景编排，不是计算得到的跨物体引燃；材质、温度与 kW 仍是未标定的制作模型。多个火源在同一个 Houdini 气相区域求解，共用房间静态碰撞，气体可相互影响，但没有气相到固体的双向热反馈。斑块供燃、2 cm 求解、0.7 s 火舌寿命及调色参数沿用已接受版本。

已完成 12 秒、24 fps、289 帧求解与回放，体积网格 115×109×118。全部导出帧大小、哈希与时间索引匹配，字段有限、无求解警告；每物体斑块源项总量最大相对误差 2.66e-8。浏览器已核对 1.5 秒单椅起火、5 秒多点发展、8 秒局部火场及完整播放至 12 秒停止，正面和斜侧可见火源附着、桌面遮挡与碳化，控制台无错误。碳化覆盖选中对象的 7563 个高斯。新增案例总计约 8.82 GiB，其中回放体积约 1.59 GiB；截图保存在 `preview/`。这是集中在一组桌椅上的局部火场，未扩展为整个房间燃烧。

重建入口：Anaconda 执行 `multi_ignition_scene.py prepare`；Hython 执行 `multi_ignition_scene.py sources`。后两步：

```powershell
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/multi-ignition-v1/central-table --source-manifest source_manifest-patches.json --frames 289 --voxel .02 --fresh-fuel-delay .08 --name patches-pyro --morphology
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py export --case-directory D:/interiorgs_data/houdini-gs/multi-ignition-v1/central-table --pyro patches-pyro --volume volume-patches --cell-size .02 --stride 1
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

## 当前交付：椅子引燃桌面

入口：[椅子 → 桌面持续蔓延](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair-table-front)。页面提供“椅子起火”“桌边蔓延”“桌面燃烧”三个时间点，也可重新播放完整 12 秒、切换观察位置与表面诊断。

本次先完成场景附着的可见传播，不继续训练或仅降低旧模型的引燃门槛。复用椅子材料时间线，在旧椅子加热最早到达的桌边采样点上累计受热，以制作设定的阈值触发桌面；之后沿 GS 支持的桌面邻接图推进有限燃料燃烧前沿。桌面按有可燃表层的材料假设处理，逐渐生成独立 Pyro 火源和碳化颜色。原始 GS、碰撞及物体归属保留，几何不烧毁、不变形。

| 回放时间 | 桌面当前燃烧面积 | 过程 |
| --- | --- | --- |
| 2 秒 | 0 | 椅子燃烧，桌面未点燃 |
| 4 秒 | 0，开始触发 | 靠近椅子的桌边收到触发条件 |
| 6 秒 | 0.104 m² | 火源由桌边向内扩展 |
| 10 秒 | 0.612 m² | 椅子源项接近耗尽，桌面独立维持烟火 |
| 12 秒 | 0.659 m² | 桌面支持区域均已传播到，椅子源项为零 |

这些是制作时间与源项面积，不是实测木桌火灾预测。桌面前沿速度为 0.012 m/模型秒、燃烧历时上限 150 模型秒，模型时间以 12 倍速度映射到烟火；显示的温度及 kW 是视觉源项代理，未求解统一时间尺度的气固双向热反馈。桌面受热来自复用的旧椅子热暴露记录，触发后前沿独立推进；并非新 Pyro 的热量实时反馈到桌面。碳化随前沿到达后的历时变化。末帧燃料尚未耗尽，完整熄灭不在此 12 秒片段内。

唯一新增案例在 `D:/interiorgs_data/houdini-gs/chair-table-front-v1/spread/`，约 4.54 GiB；网页体积约 323.5 MiB。289 个气相求解帧，导出 145 帧（12 帧/秒），空间网格 83×87×81。已核对全部导出帧的大小、哈希、固相时间对应及零数值截断；求解字段有限。已在浏览器检查起火、中段、末段及近景，并验证从头播放到结束，控制台无错误。代表画面在同级 `preview/`。预览包含 GS 深度遮挡、烟火、近似环境照明和固定几何碳化。浏览器渲染仍为研究预览，火舌细节与烟雾表现还有提升空间。

重建这一案例（覆盖同名输出，不另增对照缓存）：

```powershell
& 'D:/anaconda/python.exe' tools/houdini-fire-test/chair_table_front.py prepare
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py sources
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair-table-front-v1/spread --frames 289 --voxel .02 --fresh-fuel-delay .08
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py export
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

`prepare` 使用 Anaconda 的 SciPy；`sources/export` 使用 Houdini Python。下面各节保留此前材料模型与外观工作的操作背景。

### 火舌形态试用版本

入口在桌椅传播页加 `&morphology=1`。保留原传播源项、碰撞、碳化及调色，单独重算气相形态。原缓存 `volume/` 保留；新求解覆盖同一个 `morphology-pyro/`，新回放在 `volume-morphology/`，不保留多套完整试验序列。

诊断发现原 `shredding` 虽启用，却乘以 0–1 范围的烟密度控制，而原烟密度最大约 0.154；低烟火源的撕裂作用因此被压低。原始体积本身已有长直柱，不能只靠调色修复。现在撕裂控制改用 `fuel` 的 0.02–0.35 范围、强度 3、空间尺度 0.12 m；大尺度扰动使用 `fuel` 的 0.02–0.5 范围、强度 0.9、尺度 0.22 m。燃料/火舌寿命从 0.85 s 改为 0.7 s。短片试过 0.5 s，火焰过矮，未采用。此处是视觉求解设置，不代表更准确的燃烧动力学。

导出从 2.5 cm / 12 fps 改成约 2 cm / 24 fps，完整 289 帧、12 秒；不通过额外屏幕噪声伪造火舌。原始体积投影比较位于案例的 `morphology/`，包含 8–11 秒的连续形态对比。投影仅用于诊断，最终观感以 GS 合成为准。参考 [SideFX Pyro 形态控制文档](https://www.sidefx.com/docs/houdini/nodes/sop/pyrosolver.html#shape)。

已完成本机验证：求解无警告，289 帧字段有限；全部回放帧尺寸、哈希、源帧/固相索引匹配且零截断。新网格 103×109×102，回放素材 1262.5 MiB，新求解/回放/诊断合计约 5.63 GiB。浏览器检查了 6 秒、10 秒及近景，并从头播放至 12 秒停止，控制台无错误。原始体积中长直柱减少、卷曲增多，但明亮 GS 背景下仍偏柔、偏透明，细薄火舌与脱落结构未达到目标，因此作为试用分支保留，未替换原默认入口。照片级真实感尚未实现。

```powershell
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair-table-front-v1/spread --frames 289 --voxel .02 --fresh-fuel-delay .08 --name morphology-pyro --morphology
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py export --pyro morphology-pyro --volume volume-morphology --cell-size .02 --stride 1
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

### 表面斑块火源

试用入口：[斑块火源](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair-table-front&morphology=1&patches=1)。在上述形态求解设置上改变源项分布，调色、碰撞及传播时间线沿用原版。

`chair_surface_patches.py` 在已点燃的 GS 支持表面上生成连续四维噪声：空间尺度 15 cm / 6.5 cm，时间节点间隔 0.65 s / 0.32 s，使用五次平滑插值，固定随机种子可重建。平滑阈值形成局部强弱斑块；没有逐帧重新抽取随机点，也不在物体外添加火源。每帧、每物体归一化表面放热代理，栅格化后再以有上限的重新分配保持原来的 fuel、temperature、density 源项总量。fuel 上限 0.85、temperature 上限 0.8；fresh fuel mask 随局部供给变化。这里只保证制作源项的总量，不表示守恒的真实气相燃烧，也不更新原材料耗损/碳化分布。

新增输出固定使用 `sources-patches/`、`source_manifest-patches.json`、`patches-pyro/`、`volume-patches/`；短片与全片复用同一个求解目录，不累计多套试验缓存。原源项和 morphology 版本保持可读。`patches-preview/` 保存必要源项投影与同机位画面。

完成 6 秒短片检查后重算完整 12 秒：289 帧、24 fps、103×109×102 回放网格。源项逐物体总量最大相对误差 2.65e-8，求解参数与 morphology 版一致，全部字段有限且无求解警告；导出帧大小/哈希/时间索引匹配、无截断。浏览器完成从头至结束播放及中段/桌面燃烧检查，控制台无错误。10 秒同机位同曝光比较显示局部火源分区更明显，仍有偏直的尾部和柔软透明的外观，尚不能称为真实燃烧。新增完整输出约 5.62 GiB，其中网页素材约 1.23 GiB。对比图：`patches-preview/comparison-10s.png`。

```powershell
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_surface_patches.py
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair-table-front-v1/spread --source-manifest source_manifest-patches.json --frames 289 --voxel .02 --fresh-fuel-delay .08 --name patches-pyro --morphology
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_table_front.py export --pyro patches-pyro --volume volume-patches --cell-size .02 --stride 1
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

### 调色与调光设置

桌椅传播页默认启用“烟火分层调色与调光”；关闭该项可在同一时刻和视角恢复原始外观。两种外观共用原来的 145 帧体积、空间网格和传播时间线，没有重算仿真或复制体积缓存。切换会重置火焰亮度与烟雾浓度为对应预设。

已构建并检查初期椅火、中段近景和桌面燃烧，同帧比较截图保存在 `chair-table-front-v1/preview/look-comparison.png`。改进集中在橙色边缘与亮芯的分离、烟的明暗和表面补光；原体积平滑、柱状的形态仍在，不能称为照片级结果。

- 发光按现有 `flame` 强度区分暖橙边缘、浅色亮芯，对微弱发光尾部使用平滑的对比度调整。此颜色映射是美术设定，不能将 `flame` 或 `fuel_mask` 当作开尔文温度，也不声称遵循物理黑体谱。
- 发光曝光 0.5、烟消光比例 7（原版分别 0.7、1）。发光积分后用亮度相关的柔和高光压缩 `Le / (1 + luminance(Le)/1.5)`，保留通道比例，再与 GS 背景、烟的透射和散射一起进入现有显示曲线。没有声称实现 ACES 2；GS 背景由显示图近似还原，无法恢复拍摄时丢失的 HDR。
- 烟中加入由局部发光驱动、由烟密度限制的暖色散射近似；天空透射随烟浓度匹配。不是完整多次散射或烘焙 scatter 场。
- 椅子、桌子分别设置短距离环境补光，位置从各自 GS 表面采样点得到，亮度由各自源强时间线连续插值并柔和限幅。替换原来的单一移动质心灯。仍是无阴影代理几何补光，不是完整全局照明。保留房间整体亮度。

参考来源与边界：FieryGS 的[官方场景合成代码](https://github.com/PKU-VCL-Geometry/FieryGS/blob/main/gaussian_renderer/renderer_with_fire.py)包含 `darkness` 背景倍率与可选 Phong 漫反射/高光补光；[体积代码](https://github.com/PKU-VCL-Geometry/FieryGS/blob/main/rendering/volume_utils.py)含曝光与简化 ACES 风格曲线。核查的 `playground.yaml`、`firewoods_sand_dark.yaml` 背景倍率均为 1，不能把参数存在说成所有展示都压暗了背景，也未确认宣传视频的额外后期处理。

影视工作流借鉴：[Foundry 线性色彩流程](https://support.foundry.com/hc/en-us/articles/115000229764-Q100319-How-to-use-colorspaces-in-Nuke)、[ACES 输出变换的明度与色彩控制](https://docs.acescentral.com/system-components/output-transforms/)、[SideFX Pyro Bake 的颜色、曝光与烟内散射](https://www.sidefx.com/docs/houdini/nodes/sop/pyrobakevolume.html)。本次应用了分层外观、柔和高光和局部照明的思路，未加入全画面滤镜、镜头光晕或新的几何细节。

## 当前目标与推进顺序

当前目标是在视觉上基于 GS 场景构造高质量、有明确燃烧来源、与场景几何匹配的三维火场。允许离线仿真、离线渲染和加载缓存回放；不要求运行时求解或即时响应点火、风力等参数修改。暂停火焰生成模型训练、训练集扩充以及以生产 teacher 为目的的开发，保留整理后的数据、模型、代码和小体积结果供参考；旧原始中间缓存已按文末记录清理。

开发主线为：GS 场景准备 → 场景附着的燃烧源与燃烧过程 → 离线火焰/烟仿真 → GS 合成与缓存播放。三维浏览优先保留体积序列；固定视角的预渲染图像可用于质量参考或视频展示，不将单视角图像等同于可自由浏览的三维资产。

- 场景准备：保留 GS 显示、表面归属、深度遮挡、体积渲染和碳化映射；检查物理代理的厚度、孔洞、间距和坐标对齐，让几何实际参与仿真边界。
- 燃烧来源：火焰从选定可燃表面及明确的点火区域产生，源项随燃烧过程变化，碳化与该过程对应。允许人为设定材料与编排燃烧过程，需标明假设；不强制要求经实验标定的气固双向 CFD，也不把编排的蔓延描述成预测结果。
- 离线制作：优先复用现有 Houdini/Pyro 管线。FDS 或自研求解器不是前置任务；只有明确发现当前工具无法满足场景交互需求时才重新选型。
- 首个交付：现有椅子上的一段高质量、来源清楚、几何关系可信的离线燃烧，并在 GS 中正确回放。保留碳化，暂不做烧毁与变形；完成后再扩展桌椅蔓延。
- 下一步先检查现有代表帧的原始仿真体积、离线渲染与 GS 播放效果，定位失真主要来自源项、求解分辨率、渲染还是缓存压缩，再针对实际瓶颈修改。只做必要的同帧检查，不新增成套对照实验与报告。

验收以视觉质量、燃烧来源、几何交互、时序连续性及 GS 合成效果为主。离线计算速度不是首要指标，但需控制缓存体积与播放成本。现有结果的物理限制仍如实记录，不作为追求完整火灾物理预测的新增任务。

## 当前可用版本

- 当前视觉制作入口：[座面燃烧与源区过渡](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair116-material&quality=2)。仍为 2–8 秒、145 帧的离线片段，源项、材料、碰撞几何和显示曝光沿用上一版。新鲜燃料遮罩原峰值约 0.44，未到网络的 0.5 抑制阈值，导致源区几乎直接发光；现在按原始遮罩幅值、衰减率及 0.08 气相秒的名义过渡计算注入比例。该时间是艺术控制，不是化学点火延迟；平流和模糊会改变实际过渡。直接套用官方 1.25 比例曾令可见火焰离座面过远，未作为交付版本。
- 重建气相使用 `chair_reference_pyro.py --frames 193 --name pyro-source-coupled --fresh-fuel-delay .08`；外部 `chair-lookdev-v1/export_source_clip.py` 用当前求解报告的固定字段范围重建 `chair-material-v1/chair116-material/volume-source-coupled/`。旧 `quality=1` 导出片段保留；其旧原始求解缓存已清理，重新导出前需重算。
- 源区过渡版的 Pyro Bake 外观另用 `chair-lookdev-v1/set_material_look.py` 保存暖色渐变和发光比例 90（参考资产为 250），降低蓝色根部和中心过曝。执行顺序为气相求解、导出片段、应用材质外观；外观改动同时写入 HIP 和缓存 metadata，哈希保持对应。这是场景美术设定，不代表材料实测光谱。145 帧已验证大小、哈希、固相对应和无导出数值截断；网页检查包含正面、侧面和片段播放。
- 当前观感：座面白色亮块减轻，根部可见碳化表面和暖色火舌；明亮 GS 背景下火焰仍偏透明、烟层次弱，尚非最终画质。当前修改是源项与着色分工的修正，不代表材料或跨物体传播物理准确度提高。
- 视觉制作入口：[单椅 24 帧/秒片段](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair116-material&quality=1)。复用原有材料和 Pyro 求解，截取气相时间 2–8 秒（帧 49–193），145 帧、6 秒，体积缓存约 472 MiB。原版完整序列保留。
- 本次代表帧检查发现，原始体积与导出体积均保留主要火舌轮廓；原浏览器的强度重映射和颜色映射不同于 Pyro Bake。现由 `export_browser.py --bake-hip ... --bake-node ...` 将支持的发光字段绑定、线性色标、强度和烟密度比例写入 `pyroLook`，播放器直接读取，显示曝光独立设置。未支持的 Bake 功能明确拒绝导出；这不是完整 Houdini 渲染器复刻，散射及 GS 背景辐亮度仍为近似。
- 当前短片输出在 `chair-material-v1/chair116-material/volume-lookdev/`；该目录的 metadata 记录源帧、源文件哈希、Bake 文件哈希及色标。同帧检查和重建命令保存在外部 `D:/interiorgs_data/houdini-gs/chair-lookdev-v1/`。已核对 145 帧大小、哈希、固相帧对应及零数值截断，并完成预览构建和播放检查。座面发光仍偏白、成块，需继续处理，不能据此声称照片级效果。
- 当前版本：[桌子易引燃](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair-table-easy)。桌子热解活化能 110 kJ/mol，点燃表面温度判据 520 K，释放通量判据 0.00020 kg/(m²·s)，维持判据 480 K 和 0.00008 kg/(m²·s)。
- 保留基准：[原材料桌子](http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair-table-spread)。用于需要时检查变化，无需每轮重新计算。
- 原版桌子首次点燃约 16.9 模型秒、峰值 1.92 kW、累计点燃约 65 cm²；易引燃版约 14.0 秒、2.94 kW、105 cm²。均为局部燃烧，没有实现整桌自持蔓延。
- 仅椅子有初始加热，桌子从椅子接收热量。两物体最近受支持表面距离约 25 cm。GS 只显示碳化 RGB，不烧毁、不变形、不改变透明度。

材料是人为假设，点燃温度是简化模型的联合判据，不是实测材料燃点。固相材料时间按 12 倍映射到 Pyro；气相是离线视觉模拟，没有统一时间的气固双向热反馈。

## 启动与修改

本机 Python 为 `D:/anaconda/python.exe`，Houdini Python 为 `C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe`。从仓库根目录执行：

```powershell
node tools/houdini-fire-test/build-gs-native-preview.mjs
python tools/houdini-fire-test/serve-gs-native-preview.py
```

8196 服务若已运行，直接构建并刷新页面即可，不要再启动一个服务。

| 工作 | 入口 |
| --- | --- |
| 桌子材料参数 | `tools/houdini-fire-test/chair_table_easy_ignition.py` |
| 桌椅场景与共用运行器 | `chair_table_spread.py`、`chair_table_sensitivity.py` |
| 固相传热、热解、回热 | `solid_model.py`、`solid_heat.py`、`scene_model.py`、`surface_feedback.py` |
| GS 表面归属、可见性 | `scene_surfaces.py`、`scene_heat.py`、`scene_visibility.py` |
| 表面到源项映射 | `chair_table_assets.py`、`chair_material_study.py` |
| 参考 Pyro 求解 | `chair_reference_pyro.py` |
| 打包源项与网页体积 | `package_chair_table_sensitivity.py`、`export_browser.py` |
| 浏览器渲染 | `viewer.js`、`browser-volume.ts`、`gs-source-overlay.js`、`gs-damage.js` |

以上短文件名均位于 `tools/houdini-fire-test/`。部分早期模块仍被当前源码导入，保留它们是为了依赖完整，不表示需要继续运行旧实验。

当前版本重算示例（会覆盖该版本的同名输出；新方案应使用新的案例名称/输出目录）：

```powershell
python tools/houdini-fire-test/chair_table_easy_ignition.py easy
python tools/houdini-fire-test/package_chair_table_sensitivity.py prepare --case easy --root D:/interiorgs_data/houdini-gs/chair-table-easy-v1
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/package_chair_table_sensitivity.py sources --case easy --root D:/interiorgs_data/houdini-gs/chair-table-easy-v1
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/chair_reference_pyro.py --case-directory D:/interiorgs_data/houdini-gs/chair-table-easy-v1/easy --voxel .02
& 'C:/Program Files/Side Effects Software/Houdini 22.0.429/bin/hython.exe' tools/houdini-fire-test/package_chair_table_sensitivity.py package --case easy --root D:/interiorgs_data/houdini-gs/chair-table-easy-v1
node tools/houdini-fire-test/build-gs-native-preview.mjs
```

源项打包不再要求先生成 `no-cross` 对照。若同根目录存在对照，只有记录的参数与当前案例匹配才附为同参数验证；否则只作为历史记录，不显示成当前案例已通过的对照。

## 最少必要验证

- 参数调整：单次模拟成功、输出有限且范围合理、对应 GS 回放可查看。保留参数和简短结果即可。
- 求解器或能量账本变更：只跑相关核心数值测试。热积分和表面回热测试可用 `python -m unittest discover -s tools/houdini-fire-test -p test_solid_heat.py` 及 `-p test_surface_feedback.py`。
- 渲染调整：构建并检查一个代表视角/时间点；出现遮挡或映射问题再定向检查。
- 只有需要回答因果问题或排查数值异常时，才增加撤源、关闭反馈、减半步长等对照，不把它们作为每轮默认任务。

主应用的认证、资源、碰撞与前端回归仍按[测试说明](TESTING.md)执行；这次精简不削弱这些功能检查。

## 数据与历史

当前输出在 `D:/interiorgs_data/houdini-gs/chair-table-easy-v1/`。原材料在 `chair-table-v1/`。当前管线还依赖 `chair-material-v1/reference/`、`scene-fire/` 的表面和传热矩阵、既有密集 GS 采样及碰撞数据；预览服务代码输出到 `gs-native-teacher-v1/web/`。目录名较旧不等于可删除。

开发源码和历史文档归档见[归档清单](ARCHIVED_EXPERIMENTS.md)。2026-09-30 经用户要求清理大型实验数据，删除 8,447 个文件，删除前后 D 盘可用空间增加约 120.31 GiB。

- 清理约 102.42 GiB 旧 Houdini 求解缓存，包括 rejected、smooth-baseline、detail/curl 试验、旧椅子及旧桌椅方案的 `pyro*/cache/`。这些旧方案的 HIP、参数报告、源项、几何与已导出的浏览器体积仍保留；打开旧 HIP 不代表对应逐帧缓存仍存在，重新导出需要重跑求解。
- 清理约 9.49 GiB 的 `fire-teacher/geometry-v1`、`geometry-v2` 逐帧缓存，保留搭建脚本、HIP、报告、代表帧与渲染结果。
- 清理约 8.39 GiB 的训练原始中间帧及旧模型训练张量。保留 `pilot-v1/dataset`、速度场 patches、点火条件、参数、模型权重和结果。旧 `generated_raw` 与速度 `sequences` 中的清单是历史记录，不表示原始帧仍在；需要原始全场时须重新生成。
- 完整保留当前 `pyro-source-coupled` 的 193 帧、`chair-table-easy-v1/easy/pyro` 的 481 帧，以及现有浏览器回放、原始 GS、碰撞资产、官方参考工程、表面/传热矩阵与源码归档。

精确删除路径及大小见外部 [删除清单](D:/interiorgs_data/project-archives/cleanup-2026-09-30/data-deletion-manifest.json)，执行结果见 [清理结果](D:/interiorgs_data/project-archives/cleanup-2026-09-30/data-deletion-result.json)。文件直接删除，未复制到另一个目录占用空间；恢复被清理的缓存需要重算。

后续缓存约定：完整求解缓存仅保留当前制作版本与仍在推进的场景版本；被替代的方案保留参数、工程、必要代表帧和可播放成品，确认后释放完整中间序列。新运行先检查已有输出和预计空间，短片按所需时长计算，不再默认生成多套完整对照或扩充暂停的训练数据。

2026-10-26：原计划删除六套旧 Pyro 缓存的命令被工具策略阻止，未执行删除。随后按用户明确要求，改为同盘移动集中保存：`chair-table-easy-v1/easy/pyro/cache`、`chair-material-v1/chair116-material/pyro-source-coupled/cache`、`multi-ignition-v1/central-table/patches-pyro/cache`，以及 `chair-table-front-v1/spread/` 下 `pyro/cache`、`patches-pyro/cache`、`morphology-pyro/cache`。共 1,830 个文件、34.50 GiB，现位于 [quarantine](D:/interiorgs_data/project-archives/cleanup-2026-10-26/quarantine)，内部保留相对于 `houdini-gs` 的原路径层级。这是移动，不是复制或删除，D 盘空间未因此释放。对应 HIP、源项、播放体积等仍在原处；旧工程重导出前需按 [移动清单](D:/interiorgs_data/project-archives/cleanup-2026-10-26/move-plan.json) 移回缓存。当前 `room-fire-v1`、`chair116-thermofem-v1`、`chair116-deform-v1` 的原始缓存未移动。

## RGB 火焰识别试验（2026-10-03）

这是视觉识别模型，与暂停的火焰生成模型训练无关。输入仅为 RGB，输出画面中的可见火焰分割；不输入 GS、温度、深度、物体 ID 或燃烧状态，也不推断最初起火点。

- 当前数据来自 `room-fire-v1`：机器人高度的 19 组相机位置，900 张训练、120 张验证、160 张测试，三组按相机轨迹隔离。仍是同一房间和同一火灾时序，不代表新房间或真实相机泛化。
- `vision-capture.js` 通过可见按钮导出 RGB 和独立火焰贡献图。贡献图保留 GS 遮挡和烟雾衰减，阈值为 15/255，去掉小于 24 像素的连通域。连通火焰区域不等同于家具实例；YOLO 外轮廓会填充孔洞，像素评估保留参考图中的孔洞。
- 小模型为 COCO 预训练 `YOLO11n-seg`，单类 `flame`；20 轮，训练尺寸 512，batch 24。验证集选择推理置信度，测试集仅做最终评估。推理接口仅接收一张 640×360 图像。
- 所有数据、环境与权重保存在 `D:/interiorgs_data/fire-vision/`，不复制大体积 Pyro 缓存。脚本位于 `tools/fire-vision/`。

```powershell
# 独立试验服务；保留原来的 8196 预览服务。
D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe tools/fire-vision/server.py
# 先在 8197 的 room-fire&vision=1 页面按按钮导出，再运行：
D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe tools/fire-vision/pilot.py prepare
D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe tools/fire-vision/pilot.py train
D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe tools/fire-vision/pilot.py evaluate
```

结果入口：`http://127.0.0.1:8197/vision/result/index.html`，包含全部留出测试图；逐图指标在相邻的 `metrics.json`。模型在 `pilot-v1/runs/rgb-flame/weights/best.pt`。GS 识别入口：`http://127.0.0.1:8197/index.html?source=gs-generalization&case=room-fire&vision=1`，点击“识别当前 RGB”检查任意暂停画面；已支持 GS 画面的连续 RGB 识别，尚未连接真实机器人相机。

本轮完成 20 轮训练，验证集选定置信度 0.1；160 张留出测试图的整体像素 IoU 87.28%、精确率 90.21%、召回率 96.41%，50 张无可见火焰图未误报。四个视角 IoU 依次为 87.27%、88.63%、66.53%、85.59%；严重遮挡视角的有火图逐图平均 IoU 仅 38.17%，大面积火焰的总体分数不能代表细小火苗效果。完全漏检 5 张有火图，其参考火焰仅占 30–94 像素。

RTX 4060 Laptop 上，预热后的单张 Python 推理中位数 37.76ms，P95 97.23ms（包含预处理与后处理，不含取图、磁盘读取和显示），不能直接当作机器人视频流的稳定帧率。测试保留真实像素标签；无火图不以 IoU=0 当成失败，单独统计误报。


### 连续 RGB 接入

同一 8197 识别页面新增“开始连续识别”和“从起火开始播放”。连续取原始 GS canvas 的 640×360 RGB，经本机 `/infer` 返回成对的图像与预测；不会把显示的蓝色标注再次送入模型。原始 GS 渲染分辨率保持不变，识别预览按输入分辨率显示。

- 最多一个推理请求在途，完成后重新采集最新帧，不积压视频帧。视角/时间跳变清除覆盖，并丢弃尚未返回的旧请求结果。停止识别恢复原始画面；页面进入后台自动停止识别。
- 预览是有延迟的 RGB 识别视频，不把旧掩码叠在新相机画面上。尚未加入时序滤波、跟踪或光流补偿，闪烁与小火苗漏检可能仍然出现。
- 一次包含火场播放、柜体切换与相机环绕的持续运行共 449.2 秒，显示 1,167 帧，平均 2.60 帧/秒，推理请求错误为 0；主动丢弃 3 个过期结果，停止时另有 1 个请求在途。最近 600 帧延迟中位数 385ms、P95 460ms。该延迟包含采集、JPEG 编码、本机请求、推理和结果图解码，不含最终屏幕合成；与此前独立单张模型耗时不可混用。
- 统计保存在 `pilot-v1/result/stream-validation.json`，日常每次停止覆盖 `stream-latest.json`。仅保留最近 600 帧的数字统计，不保存连续视频帧或新增训练数据。

功能核查还包括：重新从 0 播放至片尾；连续识别中切换为原始 GS 后返回 0 个火焰区域，恢复烟火后继续识别。停止、时间跳变及视角切换均会清除旧覆盖。

### 桌面应用 0.1.2（2026-10-03）

原应用的火焰工具栏已替换为 Houdini 室内火场。点击“加载新版火场”加载配套 office_01 GS 与 room-fire-v1，支持 24 秒三维缓存播放、时间拖动、烟火和碳化开关，以及全景/桌椅/柜体观察。主视口继续使用原有相机、Go2 第一人称与 V5 碰撞。更换场景会释放火场；固定缓存不支持随意旋转 GS 后继续叠加。

“连续 RGB 识别”从主视口采样，不包含 DOM 调试面板。等比例缩放并补黑边至 640×360，避免原应用窄视口被拉伸。右上角独立显示与结果匹配的延迟 RGB，主三维视口不等待推理。安装包包含识别权重、Python 工作脚本、照明代理，应用通过 Tauri IPC 管理持久推理进程，不使用 8196/8197 实验服务。

这是当前电脑的更新包，仍依赖本机 `D:/interiorgs_data/office_01/scene_yup.sog`、`D:/interiorgs_data/houdini-gs/room-fire-v1/scene/` 和 `D:/interiorgs_data/fire-vision/.venv/Scripts/python.exe`（及其 CUDA/PyTorch 环境）。不重复打包约 1.35 GiB 逐帧场，不是可直接复制到任意电脑的独立发行版。旧 FieryGS 缓存默认不再打入安装包。

实机确认安装版本 0.1.2、登录保持、原场景数据库 SHA-256 不变；新火场成功加载并播放至 24 秒。连续识别在全景时约 0.48–0.50 秒一帧，在机器人第一人称时约 0.27–0.28 秒，属于操作期间的观测值，未作稳定帧率承诺。类型检查、场景相关 26 项既有测试、Rust 固定资源路径测试和生产构建通过。本机工作进程用 3 张输入完成协议验证并正常退出。

安装前的旧 EXE、SQLite 和部分 WebView 配置备份位于 `D:/interiorgs_data/project-archives/app-before-0.1.2-20261003/`；Cookies 文件因占用未另行复制，原用户数据目录原地保留，升级后登录仍有效。NSIS 安装包位于 `src-tauri/target/release/bundle/nsis/Quadruped Robot Research_0.1.2_x64-setup.exe`。

桌面连续识别计数超过 1,000 帧（包含无火阶段）；全景显示 10 处区域，第一人称随视角改为 1 处，关闭烟火后变为 0 处，恢复后回到 10 处。实际运行截图：`tmp/desktop-fire-0.1.2.png`。这些检查验证接线和显示行为，不等同于新场景精度评估。

### 新版火场热像（0.1.3）

`tools/houdini-fire-test/export_thermal.py` 用 Hython 读取既有 Pyro `.bgeo.sc` 中的 `temperature` 和 `solid-temperature.bin`，不执行求解器。RGB 体积的第三通道实际为 `fuel_mask`，不能拿来充当温度。新热像轨道为 `room-fire-v1/scene/thermal/{metadata.json,frames.bin}`，289 帧、80×27×57 网格、两个 UNORM8 通道，共 67.87 MiB；源帧和表面状态索引与 RGB 缓存逐帧对齐并进行完整性校验。

固定显示映射：气体 `clamp(temperature/4,0,1)`；表面 `clamp(0.08+(modelKelvin-293.15)/900,0.08,1)`。本片段气体采样峰值 4.734，单帧最多 0.00163% 网格单元被显示量程截断。表面温度采用 12 cm 网格附近 10.5 cm 内最近的已建模表面点，未支持区域为环境基线；薄物体与近邻表面存在栅格化近似。保留固定量程，不逐帧自动拉伸热度。

复用原热像的 GS 深度截断和相对辐射积分，增加 Y-up / X-fastest / 体素中心采样。Worker 中生成 128 像素宽热像，保持当前视口比例；独立于 RGB 检测，支持自由视角、第一人称和时间拖动。热像显示对应回放秒数。烟火复选框仅隐藏 RGB 烟火，不改变缓存中的温度；真实冷却应通过时间数据表达。未知 GS 深度继续遮罩，未建模墙地面不凭空增加温度。此功能不是校准热像仪，不提供可信的摄氏温度或红外烟雾透过率。
