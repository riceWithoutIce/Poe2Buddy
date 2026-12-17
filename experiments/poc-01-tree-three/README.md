# POC-Tree-01 Three.js 天赋树查看器

这个实验验证使用 Three.js 读取 GGG 官方 PoE2 tree export，并在离线单文件中显示节点、连接、Ascendancy 和 PoB2 分配状态。

## 准备本地数据

将官方仓库的 `data.json` 保存为 `.local/poc-01/official-tree/data.json`。将固定版本的 Three.js 安装在 `.local/poc-01/three/`。这些文件属于本地缓存，不提交到 Git。

## 运行

在仓库根目录执行：

```powershell
node experiments/poc-01-tree-three/generate-viewer.mjs
```

输出位于 `.local/poc-01/tree-viewer/tree-viewer.html`。它内嵌 Three.js、官方节点数据和合成 PoB2 分配，可以复制到空目录后离线打开。

## 已验证范围

- 正交相机的缩放与拖拽
- 官方节点坐标、连接、名称、图标路径和 Ascendancy 标识
- Shared、Weapon Set I、Weapon Set II 和 Ascendancy 过滤
- 节点搜索与定位
- 节点点击详情
- 无网络运行

当前 POC 使用官方节点数据绘制几何节点，尚未嵌入完整官方节点图标图集，也尚未接入自由改点或实时 PoB2 重算。
