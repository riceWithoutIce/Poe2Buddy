# POC-01 离线换装体验报告

本实验使用一份合成的 70 级 Duelist / Knight 样例，比较三件 Amulet 对 Eviscerate 和防御的影响。样例仅用于演示计算和交互，未核实词缀能否在游戏内获得。

## 运行

本地验证环境为 Windows x64、Node.js 24 和 PowerShell 7（`pwsh`）。将 [PoB2 v0.26.0 Portable](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.26.0) 解压到 `.local/poc-01/pob2/`，使 `lua51.dll`、`Launch.lua` 位于该目录根部。另将[对应源码版本](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/3d6df1a6600976d50131baa5698e606f31e51db5/src)中的 `HeadlessWrapper.lua` 和 `_SimpleGraphic.def.lua` 放入同一目录。使用其他位置时设置 `POE2_POB2_ROOT`。引擎和报告仅保存在本地。

在仓库根目录运行以下命令。

```powershell
node experiments/poc-01-pob2-headless/generate-report.mjs
node --test tests/report.test.mjs
```

用浏览器打开 `.local/poc-01/reports/report.html`。HTML 内嵌全部交互数据，可单独移至空目录离线使用。同目录的 `snapshot.json`、`calculations.json` 和 `evidence.json` 用于复查。再次运行会覆盖演示输出，保留历史时请指定不同的 `POE2_REPORT_DIR`。

## 验证范围

- `adapter.mjs` 通过 JSON Lines 串行处理 `status`、`load_build`、`calculate`、`compare_item` 和 `restore`。直接使用适配器需设置 `POE2_POB2_ROOT`。工作进程请求超时为 30 秒，超时后需重新加载 Build。
- 生成器读取 [XML](../../tests/fixtures/minimal-build.xml) 和[候选项链](../../tests/fixtures/poc-01-demo.json)。分别使用 `mapping`（None）和 `pinnacle`（Pinnacle），两者均固定 3 个 Frenzy Charges。每次换装后重新加载 XML。检查角色、主技能、输入哈希、场景与还原结果，数值绝对误差上限为 `1e-6`。
- 自动测试覆盖缺少引擎、无效装备后的恢复、两种场景的收益取舍与 Dexterity 缺口。浏览器验收另行检查离线单文件的方案切换、还原、筛选、局部天赋节点和证据。
- 当前报告专用于这份合成样例。天赋仅展示已分配节点及相邻节点。真实角色、完整天赋图、预算、独立引擎对照和断网环境下的生成仍待验收。Eviscerate 补球周期与持续 Boss DPS 为 `NEEDS_REVIEW`。
