# GS 材料燃烧开发

当前入口：[燃烧开发说明](../../docs/FIRE_DEVELOPMENT.md)。目录名沿用旧路径，避免影响已有脚本与本地服务；内容已按当前管线整理。

```powershell
node tools/houdini-fire-test/build-gs-native-preview.mjs
python tools/houdini-fire-test/serve-gs-native-preview.py
```

打开 <http://127.0.0.1:8196/index.html?source=gs-generalization&case=chair-table-easy>。

当前修改入口为 `chair_table_easy_ignition.py`；共用固相、源项和气相实现保留在本目录。新实验默认只跑一个候选版本，检查相关输出并在 GS 中查看，不自动跑整组对照。

一次性安装探针、旧浏览器验收、旧报告生成器和阶段说明已从工作目录移出，见[历史归档清单](../../docs/ARCHIVED_EXPERIMENTS.md)。核心热积分与表面回热测试保留，只有修改对应求解器时才需要运行。
