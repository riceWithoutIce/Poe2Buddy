# TASK-0002 PoE2 官方市集（Trade2）查询与预算换装比价

- **状态**：已完成首版落地与实测验证（`DONE`，离线单测 `47/47` + 真实赛季端到端查货比价与单卡实时查价通过）
- **所属分支**：`dev_0`（原计划 `v0.2`，按玩家实际体验优先级提前落地基础查询与换装比价闭环）
- **接口基线**：GGG 官方公开接口 `https://www.pathofexile.com/api/trade2/*` 与 `https://web.poecdn.com/api/currency-exchange/poe2/*`（2026-12-30 实测无登录、无 Cookie 全部 `HTTP 200`）
- **关联文档**：[v0.1 开发进度与任务状态](../Plans/v0.1-progress.md) · [产品愿景](../../docs/product/vision.md) · [TASK-0001 真实角色数据验收](./0001-real-character-accuracy-acceptance.md)

---

## 一、目标与产品边界

打通 **「BD 短板/需求 → 官方 Trade2 实时查货 → 转为 PoB2 物品 → 本地 PoB2 双场景换装模拟 → 性价比排序与离线报告」** 的完整闭环，回答玩家最刚需的两个问题：
1. *「我预算 N Divine，想换某个部位（如鞋子/戒指/项链/侍从武器），现在市集里真正在售的哪几件最值得买？」*
2. *「我想买某件暗金或带特定抗性/属性的稀有装，在售不同 Roll 值和价格之间怎么选性价比最高？」*

### 合规与证据硬约束
- **免 Cookie / 合规接口**：仅调用 GGG 公开文档/公开访问的 Trade2 与 Currency Exchange 接口，**严禁索取或存储 `POESESSID`**，不自动操作游戏客户端。
- **严格限流与本地缓存**：动态解析 `X-Rate-Limit-Rules`、`X-Rate-Limit-<Rule>`、`X-Rate-Limit-<Rule>-State` 与 `Retry-After`，留安全余量并自动退避；`leagues`、`stats` 词典、每小时通货汇率及查询缓存统一落盘 `.local/`（不进 Git）。
- **明确区分挂牌价与成交价**：
  - `api/trade2/fetch` 返回的是**挂牌价（Listing）**，非历史成交价；挂牌数量不代表成交笔数；
  - `web.poecdn.com/api/currency-exchange/poe2` 返回的是**每小时真实成交汇率与成交量**；
  - 每条报价均须附带**赛季、币种、采样时间、挂牌/成交类型与官方直达链接**。
- **保持报告离线可打开**：市场查询在本地分析阶段完成，并将结果作为冻结快照写入工作台 HTML；独立静态 `tree-viewer.html` 移至空目录断网后仍可完整查看价格、性价比和对比结果（仅点击「前往官方市集」外链时需要联网）。

---

## 二、分阶段拆分

### M1 — 官方 Trade2 客户端、限流器与物品转换（`src/trade/`）
- [x] `src/trade/rate-limiter.mjs`：解析 GGG 动态限流响应头，支持多规则滑动窗口排队与 `429` 退避。
- [x] `src/trade/trade2-client.mjs`：
  - `fetchLeagues()` / `fetchStats()` / `fetchStaticData()`（带 `.local/` 持久化缓存）
  - `fetchCurrencyRates({ league })`（读取官方 Currency Exchange 小时快照，换算主流通货对 `divine` / `exalted` 汇率并保留成交量与采样时间）
  - `searchListings({ league, query, limit })` 与 `fetchListings({ ids, queryId })`（返回挂牌价、金币手续费 `fee`、上架时间 `indexed`、官方直达链接 `trade_url`）
- [x] `src/trade/trade-item-to-pob.mjs`：将 GGG Trade2 JSON 物品（含稀有度、基底、基础属性、需求、孔位、符文/魂核、附魔、基底/显式/分裂/亵渎/工艺词缀、腐化/复制标记）无损转为标准 PoB2 物品文本，可直接通过 `parsePobItem` 与 `worker.lua` `compare_item`。
- [x] 离线单元测试（使用脱敏/合成 Trade2 JSON 夹具，不依赖公网）。

### M2 — 预算内查货 + PoB2 双场景换装比价（`src/trade/trade-upgrade.mjs`）
- [x] 查询构建器：支持按 **槽位 + 预算上限（币种与金额）+ 必需条件（抗性/属性/精魂/暗金名）+ 加权词缀（可衔接 `stat_weights`）** 生成合法 Trade2 Query JSON。
- [x] 候选比价流水线：拉取 Top N 在售挂牌 → 转为 PoB2 文本 → 调用 `compareBuildCandidates` 在 `Mapping` / `Pinnacle Boss` 下逐件替换计算 → 统一换算到同一币种（未知汇率明确标 `unknown`）并计算性价比指标（`ΔEHP / div`、`ΔDPS / div`、约束通过/拦截状态）。
- [x] 兼容侍从（`Summon Squire`）查货模式：支持查侍从 6 栏在售装备并按侍从三围/武器 DPS 规则校验。

### M3 — 工作台 UI 展示与三语规范
- [x] 在 `BD 诊断 → 换装与改点`（`Compare` 子页签）与并排装备对比弹窗中展示：
  - 挂牌价徽标（含币种、约合 Divine、金币手续费 `fee`）、采样时间、赛季与 `挂牌价` 标识；
  - 性价比摘要（如 `+EHP / div`、`+DPS / div`）与预算内/超预算标注；
  - 一键 **`市集直达 ↗`**（打开官方 `trade2/search/poe2/<league>/<queryId>`）与复制查询条件；
- [x] 在 `数据与证据` 面板登记市场快照来源、赛季、采样时间与通货汇率依据。
- [x] 全部新增文案纳入 [src/i18n/messages.json](../../src/i18n/messages.json) 三语表，通过 `i18n` 门禁与 4 模式 `0px` 抖动验收。

---

## 三、验收标准

1. 单元测试全部离线通过（限流头解析、Trade2 JSON → PoB2 物品文本转换、通货换算与未知币种处理、性价比排序与约束拦截）；
2. 本地实测一次真实赛季（`Conquerors of Wraeclast`）单槽位预算查货 + PoB2 双场景换装对比，全流程无 429 报错、不索取任何 Cookie；
3. 生成的离线工作台 HTML 复制到空目录断网后仍可完整查看在售候选价格、差值与证据说明，三语切换 `0px` 抖动。
