# Poe2Buddy

Poe2Buddy 是面向国际服 Path of Exile 2 的个人 AI 顾问项目。它的目标是帮助玩家理解自己的 Build（BD），比较装备和天赋方案，并根据预算和操作偏好规划升级与刷图策略。

**开发状态**　`dev_0` 正在收口首个版本 `v0.1.0`。已完成 PoB2 XML / 分享码导入、Three.js 天赋树与升华工作台、多场景（`Mapping` / `Pinnacle Boss` × `Weapon Set I / II`）诊断、单件换装与天赋改点对比、收益权重审计、三层多语言（`EN / 简中 / 繁中` + 顶栏与单卡 `译文 / 原文` 快捷切换）及统一 `PoeCard` 卡片组件，自动化测试 `37/37` 通过。跨流派独立离线验收与 PoB2 桌面端逐项数值对照完成后同步 `main` 发布。详见 [v0.1 开发进度与任务状态](AIWork/Plans/v0.1-progress.md)。

## 第一个版本要回答的问题

> 我想换一条 Amulet。换完以后，主技能还能用吗？Spirit 够吗？刷图和打 Boss 各有什么变化？

计划从本地 Path of Building 2（PoB2）导出数据出发，诊断当前配置，逐件比较候选装备，再生成可独立打开的 `report.html`。报告会列出计算条件、证据和待确认的机制。分析默认使用中文，游戏名称沿用国际服英文；工作台支持三语界面及 `译文 / 原文` 一键切换。

## 项目文档

- [产品愿景与使用场景](docs/product/vision.md)
- [v0.1 范围与验收标准](docs/development/mvp-0.1.md)
- [v0.1 开发进度与任务状态](AIWork/Plans/v0.1-progress.md)
- [多语言开发与协作规范](docs/development/i18n-rules.md)
- [仓库布局与分支决策](AIWork/Decisions/0001-repository-and-branching.md)
- [v0.1 开发合同](AIWork/Decisions/0002-v0.1-development-contract.md)
- [开发协作说明](AGENTS.md)

本仓库公开可见。私人角色导出和分析报告请保留在本地，提交问题时只提供脱敏样例。

## 第三方声明

Poe2Buddy 与 Grinding Gear Games 无关联，也未获其背书。

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
