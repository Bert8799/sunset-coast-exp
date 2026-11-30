# Sunset Coastal｜锁定版美术与公共资产规格表

## 1. 核心色彩与可读性规范
- **天空渐变**：顶部暮紫 `#4A4E69` → 地平线蜜桃橙 `#FF9E7D`
- **距离雾**：`FogExp2(0xff9e7d, 0.0085)`
- **道路 / 人行道 / 海面**：沥青 `#3A3B47` / 人行道 `#D9CDB6` / 海面 `#2A6F97`
- **建筑（低饱和背景）**：奶油墙面 `#FFF4E6` + 陶土红屋顶 `#E87A5D`（哑光 `roughness: 0.85`）
- **高饱和交互主体**：
  - 步行主角：亮洋红夹克 `#FF2A5F` + 脚底半透明白色方向光环
  - 跑车 `#00C2B8`（薄荷绿）/ 轿车 `#E8BD55`（奶黄）/ 越野车 `#3B82F6`（钴蓝）/ 警车黑白涂装
  - 可破坏道具：消防栓红 `#FF3B30`、木箱琥珀黄 `#FFB703`
  - 任务光柱：接单点明黄 `#FFE600`、送达点青绿 `#00F5D4`

## 2. Three.js 渲染与光影初始参数
- `HemisphereLight(0xff9e7d, 0x4a4e69, 1.1)`
- `DirectionalLight(0xffd166, 2.4)`，相对玩家位置 `(-60, 35, -40)`（光源与 `100×100m` 阴影视锥随玩家移动）
- 阴影：`2048×2048` `PCFSoftShadowMap`，`bias = -0.0001`，`normalBias = 0.02`
- 渲染器：`ACESFilmicToneMapping`（`exposure = 1.05`）、`SRGBColorSpace`、`pixelRatio <= 1.5`
- 禁用：Bloom、SSAO、景深、实时水面反射、动态天气/昼夜循环

## 3. 共享 GLB 资产清单（Poly Pizza CC0 1.0：Quaternius / Kay Lousberg，共 10 个，总计 `1.16 MB`）
| 统一文件名（`public/models/`） | Poly Pizza CC0 1.0 来源（ID / 作者） | 实测规格 `W × H × L`（m）与体积 | 目标定位 |
| --- | --- | --- | --- |
| `player.glb` | `Man` (`HMnuH5geEG` / Quaternius) | `0.51 × 1.75 × 0.30`（`111.3 KB`） | 步行主角（已烘焙站姿、无骨骼动画） |
| `car_sport.glb` | `Sports Car` (`1mkmFkAz5v` / Quaternius) | `2.00 × 1.29 × 4.20`（`175.8 KB`） | 跑车（`#00C2B8`）：极速高、漂移灵活 |
| `car_sedan.glb` | `Car` (`Cz6yDaUcM9` / Quaternius) | `1.93 × 1.25 × 4.50`（`165.5 KB`） | 轿车（`#E8BD55`）：巡航主力、手感均衡 |
| `car_suv.glb` | `SUV` (`xsMtZhBkxL` / Quaternius) | `2.31 × 1.67 × 4.60`（`182.9 KB`） | 越野车（`#3B82F6`）：车重高、抗撞击强 |
| `car_police.glb` | `Police Car` (`BwwnUrWGmV` / Quaternius) | `2.14 × 1.49 × 4.50`（`179.8 KB`） | 警车（黑白涂装）：代码挂红蓝闪灯 |
| `bldg_house.glb` | `Building` (`T3oyvK6VEU` / Kay Lousberg) | `5.55 × 6.50 × 5.53`（`102.6 KB`） | 平顶现代海滨低层住宅 |
| `bldg_shop.glb` | `Building` (`qOhhGLftam` / Kay Lousberg) | `7.26 × 8.50 × 7.23`（`104.0 KB`） | 平顶遮阳棚商业建筑 |
| `prop_palm.glb` | `Palm Tree` (`DsrrAYmucG` / Quaternius) | `4.37 × 6.00 × 4.21`（`112.5 KB`） | 修长微弯海滨棕榈树（静态碰撞） |
| `prop_hydrant.glb` | `Fire Hydrant` (`DKkMQbEklp` / Quaternius) | `0.60 × 0.90 × 0.47`（`43.4 KB`） | 消防栓（可撞飞） |
| `prop_crate.glb` | `Crate` (`NlXe0ZJGUd` / Quaternius) | `0.80 × 0.80 × 0.80`（`11.8 KB`） | 琥珀木色木箱（可撞飞） |

*实测尺寸与文件路径同步记录于 `public/models/manifest.json`；道路、人行道、海面、路灯、海岸护栏、任务光柱与粒子均用 Three.js 基础几何体生成。*

## 4. Blender 一次性预处理规范
- 格式：`.glb`（glTF 2.0 Binary），全部 10 个模型总体积 `<= 10MB`
- 空间规范：`Y-up`、正面/车头朝 `+Z`、原点位于模型底部中心、`1 Unit = 1m`、导出前全部 Apply Rotation & Scale
- 音频清单（`public/audio/`，CC0 `.mp3`，共 4 个）：`bgm_sunset.mp3`、`sfx_engine.mp3`、`sfx_siren.mp3`、`sfx_crash.mp3`