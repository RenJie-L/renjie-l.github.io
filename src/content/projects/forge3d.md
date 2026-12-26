---
title: 'Forge3D · 三维装配分析工作台'
description: '拆解一台七缸星形发动机，沿任意主轴剖切，测量零件尺寸，再用同一组螺栓对比两种渲染方案。'
period: '2026.12'
sortDate: '2026-12'
role: '个人项目'
kind: 'engineering'
featuredOrder: 2
featured: true
technologies: ['Vue 3', 'TypeScript', 'Three.js', 'BVH', 'Meshopt', 'Node.js']
highlights:
  - '32 个可独立选择的构件，支持爆炸视图、剖切填充、二维截面和表面测量。'
  - '内置渲染性能实验室，支持实例化、视锥裁剪、LOD 和 JSON 测试报告。'
links:
  - label: '打开工作台'
    url: '/experiments/forge3d/'
  - label: '项目详情'
    url: '/projects/forge3d'
cover:
  src: '/assets/forge3d/cover.webp'
  alt: 'Forge3D 工作台中的七缸星形发动机和装配结构树'
---

## 用一分钟看懂一台发动机

1. 打开[装配查看](/experiments/forge3d/)，点击「爆炸」，观察七组气缸、推杆、管路如何沿不同方向分离。再点击「装配」。
2. 打开「剖切」，沿 Z 轴缓慢拖动滑块。缸壁出现斜线时，观察右侧的截面轮廓。可以反转保留方向，或改用包围盒缩小观察范围。
3. 在模型树里双击「输出轴与法兰」，隔离构件，切换到正交正视图。选择「测量」并点击法兰边缘的两点。手机上可通过工具栏两端的按钮展开模型树和属性面板。
4. 切到「性能实验室」，以相同视角对比 1,600 个普通 Mesh 和 16 批实例。报告可以下载到本地。

## 从模型到交互

这台星形发动机是为演示装配关系设计的简化模型。我用 Node.js 和 Three.js 构造气缸内孔、散热片、活塞、法兰和管路，按构件写入稳定编号、双语名称和拆解方向。七个气缸共享几何数据，保留独立的变换和选择状态。

| 指标                        |        R7 示例 |
| --------------------------- | -------------: |
| 构件数                      |             32 |
| 装配状态三角面数            |        171,724 |
| 初始 GLB                    | 3,675,716 字节 |
| 去重、焊接与 Meshopt 压缩后 |   410,264 字节 |

Astro 负责项目页面，Vue 3 和 Pinia 管理工具状态。Three.js 独立处理相机、资源、拾取和渲染。Meshopt 解码交给 Worker，重复几何共享 BVH。离开工作台时停止渲染循环，并释放控件、材质、几何体和环境贴图。

## 数据与适用范围

- 可以下载[示例 GLB](/assets/forge3d/r7.glb)，也可以在本地打开内嵌资源的静态 GLB。通用模型按网格展示，拆解方向由包围盒中心估算。暂不支持骨骼动画、外部资源、Draco 或 KTX2 输入。
- 示例标注随构件移动，保存在当前浏览器。导入文件和对应的测量只在当前页面内使用。
- 使用 glTF 米制坐标，按毫米显示。面积测量需要依次选择同一平面上的边界点。测量精度受网格离散化、模型比例与选点误差影响。
- 单平面剖切提供截面线与填充。开放网格或绕序不一致的网格可能产生填充误差，可关闭填充检查轮廓。包围盒模式仅做裁剪。
- 发动机用于演示交互，部分结构有简化或穿插。尺寸与运动关系不用于加工或工程验收。

## 实现笔记

- [从拾取到剖面，装配查看器里的三个坐标空间](/writing/forge3d-sections/)
- [绘制调用减少 99% 后，帧率为什么没变？](/writing/forge3d-benchmark/)
- [查看渲染与几何代码](https://github.com/RenJie-L/renjie-l.github.io/tree/master/src/scripts/forge3d)
- [查看模型生成和批处理脚本](https://github.com/RenJie-L/renjie-l.github.io/tree/master/tools/forge)
