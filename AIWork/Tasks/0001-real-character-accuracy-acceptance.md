# TASK-0001 真实角色数据正确性测试与验收

- **状态**：待执行（`TODO`，等待玩家导入个人真实角色实测）
- **所属版本**：`v0.1.0` 收口验收（分支：`dev_0`）
- **引擎与树基线**：`PathOfBuilding-PoE2 v0.26.0` · 官方天赋树 `1_0`
- **关联文档**：[v0.1 开发进度与任务状态](../Plans/v0.1-progress.md) · [v0.1 范围与验收标准](../../docs/development/mvp-0.1.md) · [v0.1 开发合同](../Decisions/0002-v0.1-development-contract.md)

---

## 一、任务目标

使用玩家个人的真实角色数据（PoB2 XML / 分享码 + 游戏内实际侍从装备文本），将 Poe2Buddy 工作台展示的所有核心数值与以下两套基线做逐项对照，确认公式、边界与偏差说明准确无误：

1. **游戏内真实客户端面板**（角色 `C` 面板、技能 `G` 展开详情页、`Summon Squire` 侍从窗口）；
2. **同版本 PathOfBuilding-PoE2 v0.26.0 桌面端 GUI**（同一导入与配置下直接计算结果）。

> [!CAUTION]
> **隐私边界**：个人角色导出、游戏截图、侍从装备原始文本与逐项核对日志只能保存在 `.local/` 或 `AIWork/Local/`，**不得提交到 Git 仓库**。本任务卡只记录脱敏后的验收结果、误差结论与缺陷修复追踪。

---

## 二、测试前准备（本地操作）

1. 将个人真实角色的 PoB2 XML（或分享码）放入 `.local/poc-01/real-builds/`。
2. 若角色使用 `Summon Squire`，将游戏内侍从身上 6 栏装备的复制文本整理为本地侧车 JSON（或 PoB2 中新增命名含 `Squire` / `侍从` 的额外 `ItemSet`），同样保存在 `.local/`。
3. 使用最新代码导入生成 `build-model.json` 与独立离线 `tree-viewer.html`，同时在游戏内截取对照数据（角色面板、技能 `G` 展开页、侍从窗口）。

---

## 三、逐项核对清单

### 1. 主角角色与生存指标（对照 PoB2 v0.26.0 GUI & 游戏内 `C` 面板）
- [ ] 基础身份：职业、升华、等级、已分配天赋点数（含共享 / Weapon Set I / Weapon Set II / 升华点数）。
- [ ] 资源与三围：`Life`（含未保留）、`Energy Shield`、`Ward`、`Mana`、`Spirit`（已保留 / 剩余 / 总计）、`Strength` / `Dexterity` / `Intelligence` 与装备/技能最高需求。
- [ ] 防御与抗性：`Armour`、`Evasion`、`Block Chance`、`Movement Speed`、`Fire / Cold / Lightning / Chaos Resistance`（及溢出值）。
- [ ] 承伤与场景：`Total EHP` 与 5 类 `Max Hit`（Physical / Fire / Cold / Lightning / Chaos）在 `Mapping` / `Pinnacle Boss` × `Weapon Set I / II` 四个上下文下与 PoB2 GUI 一致（记录浮点容差）。

### 2. 技能 DPS / 均伤与拆解（对照游戏内 `G` 面板展开页 & PoB2 GUI）
- [ ] 列表口径：持续输出技能显示 `DPS` / `综合 DPS`，单次/防御技能（如 `Raise Shield`）显示 `AVG / 均伤`，无误导性展示。
- [ ] 实战数值对照：技能 `PoeCard` 内的 `直击 DPS` / `综合 DPS`、`单次均伤`、`攻速/耗时`、`命中率`、`暴击率`、`+X% 暴伤加成`、分类型伤害区间（物理/火/冰/电/混沌）与 DoT（Bleed / Ignite / Poison）与 PoB2 GUI 一致。
- [ ] 游戏内 `G` 面板对照：核对 `0抗面板参考`（`pre_mitigation_dps` / `pre_mitigation_avg_hit`）与游戏内 `G` 面板的差异，确认偏差来源（如临时 Buff、光环、药剂、敌人减益、未勾选配置项）可解释且已在口径说明中明确提示。
- [ ] 非防御主技能流派验证：至少用一份直接攻击或法术流派真实/脱敏角色验证 `offense_weights` 输出权重榜与 `PoeCard` 拆解。

### 3. 侍从与召唤物面板（对照游戏内 `Summon Squire` 窗口 / 召唤物面板）
- [ ] 侍从等级与三围：核对 `Level = Player - 1` 与 `Str / Dex / Int` 汇总（基础 `Lv×6+品质` + 镶嵌宝石 `+50/+25` + `Sturdy Ally` / `Tandem Assault` 传承 + 6 件装备词缀）是否与游戏内 `Summon Squire` 窗口三围一致；若存在差值，排查并记录未覆盖的天赋/装备/品质来源。
- [ ] 侍从装备与防具：6 格纸娃娃栏位归属、双手武器锁定副手（`双手占用`）、符文/魂核/神像孔位、武器 `Phys / Ele / Total DPS` 与游戏内面板一致；防具 `Armour / Evasion / ES / Life` 与 `30% 基础元素抗 + 装备抗性` 核对。
- [ ] 侍从技能输入基础：核对侍从技能 `PoeCard`（方案 A）的有效技能等级（如 `+3 攻击技能等级` 后的等级）、PoB2 官方技能倍率、附加攻击时间、联动铭牌（如 `Iron Will + Crown of Eyes` 每 2 力量 `+1%` 攻击增伤）与禁用装备自带技能提醒是否正确。
- [ ] 常规召唤物路径（若角色包含 Skeleton / Manifest Weapon / Companion 等）：核对 PoB2 `minion_metrics`（`Life`、`DPS`、`Limit`、抗性等）与 PoB2 GUI 一致。

### 4. 换装/改点对比与单文件离线验收
- [ ] 单件换装对比（含次栏位如 `Ring 2`）与天赋改点对比差值与 PoB2 GUI 一致，恢复后基线零漂移。
- [ ] 将生成的单文件 `tree-viewer.html` 复制至独立空目录、断网打开，核对桌面端（`1600×900` / `1280×800`）与窄屏表现、左侧切页与 `PoeCard` 单卡 `译文/原文` 切换、三语 `0px` 抖动及 GGG 第三方声明。

---

## 四、验收记录（待实测后填写）

| 核对模块 | 对照基线 | 测试日期 | 结论（通过 / 有偏差） | 脱敏误差与备注 |
| --- | --- | --- | --- | --- |
| 主角属性与生存 | PoB2 v0.26.0 GUI / 游戏 `C` 面板 | — | 待测 | — |
| 技能 DPS 与拆解 | PoB2 v0.26.0 GUI / 游戏 `G` 面板 | — | 待测 | — |
| 侍从属性、装备与技能基础 | 游戏 `Summon Squire` 窗口 | — | 待测 | — |
| 换装/改点对比与离线交付 | PoB2 v0.26.0 GUI / 空目录断网 | — | 待测 | — |

---

## 五、通过标准

1. 上述 4 组核对中，凡属于 PoB2 v0.26.0 已建模指标，与同版本 PoB2 GUI 误差在约定浮点容差内；
2. 凡与游戏内客户端面板存在差异的项（例如 0 抗白板 vs 实战模型、侍从三围额外来源、PoB2 未建模的侍从实际 DPS），均已定位原因并完成公式修正或显式边界标注；
3. 原始对照日志归档于 `AIWork/Local/`，本任务卡更新为 `已完成` 后解除 `v0.1.0` 发布前置阻断。
