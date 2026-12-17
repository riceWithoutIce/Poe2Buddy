# POC-Tree-01 Three.js 天赋树查看器

这个实验验证使用 Three.js 读取 GGG 官方 PoE2 tree export，并在离线单文件中显示节点、连接、Ascendancy 和 PoB2 分配状态。

## 准备本地数据

将官方仓库的 `data.json` 保存为 `.local/poc-01/official-tree/data.json`，并将 `assets/skills.json` 与 `assets/skills.webp` 放到同一目录。将固定版本的 Three.js 安装在 `.local/poc-01/three/`。这些文件属于本地缓存，不提交到 Git。

## 运行

Windows 用户可以双击仓库根目录的 `体验天赋树.cmd` 一键生成并打开报告。脚本窗口关闭时会停止本次启动的本地预览服务。启动器只依赖 Node.js，不需要单独安装 Python。

也可以在仓库根目录执行：

```powershell
.\体验天赋树.cmd
```

需要指定其他端口时：

```powershell
.\体验天赋树.cmd -Port 8124
```

手动运行方式如下。

在仓库根目录执行：

```powershell
node experiments/poc-01-tree-three/generate-viewer.mjs
```

输出位于 `.local/poc-01/tree-viewer/tree-viewer.html`。它内嵌 Three.js、官方节点数据和合成 PoB2 分配，可以复制到空目录后离线打开。

## 已验证范围

- 正交相机的缩放与拖拽
- 官方节点坐标、连接、名称、图标路径和 Ascendancy 标识
- 使用官方 `skills.webp` 图集显示节点图标，缺失帧回退为几何节点
- Shared、Weapon Set I、Weapon Set II 和 Ascendancy 过滤
- 节点搜索与定位
- 节点点击详情
- 无网络运行

当前 POC 已嵌入官方节点图标图集，尚未接入自由改点或实时 PoB2 重算。
