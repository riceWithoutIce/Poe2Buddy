# BuildModel v0.1

`BuildModel` 是所有输入适配器和报告分析共用的标准化结构。PoB2 XML、Build Planner 和装备文本都必须先转换为该结构，再进入比较和推荐流程。

## 约束

- `identity.input_hash` 标识原始输入，不标识计算结果。
- `source.raw_input_preserved` 必须为 `true`。
- `character`、`equipment_sets`、`skill_sets`、`passive_tree` 和 `evidence` 必须存在。
- `passive_tree.allocations` 使用 `shared`、`weapon_set_1` 和 `weapon_set_2`。
- `source_status` 为 `matched`、`pob_only`、`official_only` 或 `conflict` 时，页面必须保留诊断。
- 未加载官方树快照时，PoB2 节点即使带有 `official_id` 也只能标记为 `pob_only`。
- 缺少数据使用 `null` 或状态字段表达，不能静默转换为零。

## 版本边界

v0.1.0 首先实现 PoB2 XML 适配器。Build Planner 在 v0.1.x 通过独立适配器进入同一结构。`BuildModel` 不包含市场价格、Trade 查询或刷图收益字段。
