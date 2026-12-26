# PE-01 行星发动机

`PE-01.blend` 是 Blender 5.3.1 制作的可编辑母版。文件内嵌了钢板纹理、摄影棚、四台相机和中文使用说明。主装配的五个集合对应网页里的五个构件组。设计比例为每个 Blender 单位 20 米。

## 编辑和导出

重复构件共享网格。要单独修改其中一件，在物体数据属性里点击网格名旁的用户数。构件的 `part` 和 `name_zh` 自定义属性用于生成编号和中文名称。加入新类型时，请在 `pack.mjs` 的 `names` 和 `poses` 中补充英文名称与拆解方向。材质名称开头的编号 08 至 11 用于发光面。

在仓库根目录运行以下命令。需要安装项目依赖，并让命令行能找到 Blender。也可以把 `blender` 换成本机可执行文件的完整路径。

```sh
blender --background tools/forge/planet/PE-01.blend --python-exit-code 1 --python tools/forge/planet/export.py -- .astro/pe01
node tools/forge/planet/pack.mjs .astro/pe01
```

第一步在后台会话中计算遮蔽，将材质颜色合并到顶点，并把中间文件写入 `.astro/pe01`。源文件保留修改器和材质节点。第二步把坐标换算成米，嵌入纹理和构件元数据，生成 `public/assets/forge3d/pe01.glb`。网页的积雪与光照在 `src/scripts/forge3d/Planet.ts` 中处理。

模型用于交互演示，部分结构和比例为视觉设计。请勿用于施工或加工。
