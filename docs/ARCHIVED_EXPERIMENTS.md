# 历史实验归档

2026-09-30 整理：131 份旧脚本/说明存入项目外压缩包，保留相对路径、SHA-256 和逐文件大小；压缩包内容已逐项校验。当前燃烧入口见 [FIRE_DEVELOPMENT.md](FIRE_DEVELOPMENT.md)。

- 归档：[historical-experiments.zip](D:/interiorgs_data/project-archives/cleanup-2026-09-30/historical-experiments.zip)
- 原始清单：[manifest.json](D:/interiorgs_data/project-archives/cleanup-2026-09-30/manifest.json)
- 两个已结束的 CI 换行复现副本的工作文件移至 `D:/interiorgs_data/project-archives/cleanup-2026-09-30/temporary-workspaces/`，从工作目录移出约 1.47 GiB；不是整盘空间释放。`tmp/ci-eol-repro/.git/` 的隐藏元数据因自动审批阻止迁移仍保留在原处；不要把此残留目录当作可运行副本。

这些本机归档不随 Git 分享。恢复时先解压到临时目录，按清单选择需要的文件，再放回原路径；不要整包覆盖当前源码。`tools/houdini-fire-test/README.md` 已由新入口替代，压缩包保存的是旧说明。

保留：主应用自动化测试、当前燃烧依赖、核心热积分/表面回热测试、GS/碰撞资产、整理后的训练数据、当前及基准回放。随后同日按用户要求删除了淘汰的外部仿真缓存与训练中间数据，释放约 120.31 GiB；保留范围与精确清单见 [当前开发指南的数据记录](FIRE_DEVELOPMENT.md#数据与历史)。正式资料、安装环境和预览服务文件均未移走。

## 已归档文件

### docs

- `AUTO_SCENARIO_INTEGRATION_AUDIT.md`
- `CHAIR_CONTACT_SPREAD_2026-09-21.md`
- `CHAIR_FLAMMABILITY_HYPOTHESIS_2026-09-21.md`
- `CHAIR_MATERIAL_COMBUSTION_2026-09-27.md`
- `CHAIR_TABLE_EASY_IGNITION_2026-09-30.md`
- `CHAIR_TABLE_SENSITIVITY_2026-09-30.md`
- `CHAIR_TO_TABLE_SPREAD_2026-09-27.md`
- `COMBUSTION_LOGIC_REDESIGN_2026-09-19.md`
- `FIERYGS_SHOWCASE_INTEGRATION_AUDIT.md`
- `FIERYGS_SOLVER_BOOTSTRAP_AUDIT.md`
- `FIRE_EXTINCTION_DIAGNOSIS_2026-09-21.md`
- `FIRE_MODEL_NEXT_STEPS_RESEARCH_2026-09-19.md`
- `FIRE_OCCLUSION_V1.md`
- `FIRE_PLAYBACK_V2_AUDIT.md`
- `FIRE_PLAYBACK_V2_REPORT.md`
- `GS_CHAR_FLAME_REFINEMENT_2026-09-27.md`
- `GS_FIRE_APPEARANCE_2026-09-19.md`
- `GS_FIRE_CINEMATIC_RESEARCH_2026-09-18.md`
- `GS_GENERALIZATION_DAMAGE_2026-09-27.md`
- `GS_NATIVE_TEACHER_2026-09-27.md`
- `IGNITION_SELECTOR_V2_DESIGN.md`
- `LAYERED_MATERIAL_FIRE_2026-09-19.md`
- `NATIVE_CHAIR_LOOP_2026-09-23.md`
- `NATIVE_CHAIR_OPTIMIZATION_2026-09-23.md`
- `OBJECT_COMBUSTION_MODEL_2026-09-19.md`
- `PROJECT_STATUS_GAUSSIAN_DEPTH.md`
- `ROOM_SCALE_FIRE_SCENARIO_GENERATOR_V2_DESIGN.md`
- `SCENE_FIRE_SPREAD_2026-09-19.md`
- `SURFACE_FIRE_FRONT_2026-09-19.md`
- `THERMAL_FIRE_BENCH_2026-09-19.md`
- `WORLD_MODEL_RESEARCH_2026-09-18.md`

### scripts

- `verify-curtain-surface.mjs`
- `verify-fire-occlusion-extended.mjs`
- `verify-fire-occlusion.mjs`
- `verify-fire-owner-occlusion.mjs`
- `verify-fire-playback-v2-extended.mjs`
- `verify-fire-playback-v2.mjs`
- `verify-fire-toolbar.mjs`
- `verify-gs-depth.mjs`
- `verify-gs-gpu-fire.mjs`
- `verify-robot-collision.mjs`
- `verify-room-atmosphere.mjs`
- `verify-room-fire.mjs`
- `verify-step-demo.mjs`
- `verify-thermal.mjs`

### tools/fire-render-experiment

- `build-report.py`
- `convert-vdb.py`
- `experiment.js`
- `fetch-conda-packages.py`
- `fetch-sample.py`
- `index.html`
- `measure.mjs`
- `protocol.json`
- `README.md`
- `unreal-setup.py`
- `vite.config.mjs`
- `volume.js`

### tools/houdini-fire-test

- `audit_chair_parts.py`
- `audit_extinction.py`
- `audit_seat_layers.py`
- `build_char_projection.py`
- `build_gs_damage.py`
- `build_scene_sources.py`
- `build_solid_sources.py`
- `check_browser.mjs`
- `check_chair_volume.py`
- `check_collision.py`
- `check_combustion_browser.mjs`
- `check_fire_appearance.mjs`
- `check_material_browser.mjs`
- `check_material_report.mjs`
- `check_scene_browser.mjs`
- `check_scene_report.mjs`
- `check_solid_browser.mjs`
- `check_spread_browser.mjs`
- `check_thermal_browser.mjs`
- `collect_solid_references.py`
- `combustion-report.html`
- `compare_materials.py`
- `export_scene_overlay.py`
- `gas_reactor.py`
- `import_thermal_reference.py`
- `inspect_reference_fire.py`
- `inspect_scene_assets.py`
- `MCP_SETUP.md`
- `package_combustion_logic.py`
- `package_flammability_study.py`
- `package_gs.py`
- `package_gs_native_teacher.py`
- `package_materials.py`
- `package_native_chair_study.py`
- `package_optimized_chair.py`
- `package_recession_study.py`
- `package_scene.py`
- `package_solid.py`
- `package_spread.py`
- `package_study.py`
- `package_teacher.py`
- `package_thermal_bench.py`
- `preview_chair_material.py`
- `probe_browser.mjs`
- `probe_material_visual.mjs`
- `README.md`
- `render_preview.py`
- `render_study.py`
- `run_combustion_logic.py`
- `run_flammability_study.py`
- `run_material_visuals.py`
- `run_object_fire.py`
- `run_recession_study.py`
- `run_scene_fire.py`
- `run_solid.py`
- `run_spread_study.py`
- `run_thermal_bench.py`
- `solid_sensitivity.py`
- `solid_surface.py`
- `teacher_geometry.py`
- `test_flammability_hypotheses.py`
- `test_gas_reactor.py`
- `test_layered_material.py`
- `test_scene_fire.py`
- `test_solid.py`
- `test_thermal_bench.py`
- `thermal-report.html`
- `verify_cache.py`
- `verify_char_refine.py`
- `verify_gs_generalization.py`
- `verify_scene_results.py`
- `verify_scene_sources.py`
- `verify_solid_sources.py`
- `verify_teacher.py`
