# Sunset Coastal｜高质感独立 3D 美术与公共资产规格表（v2）

## 1. 审美基调与弹性配色方向（Miami Sunset / Vice City × Art of Rally）
- 以下色值作为**落日海岸（Miami Sunset / Vice City × Art of Rally）氛围参考方向**，而非死板的十六进制硬约束；开发 Agent 可在保持高可读性与黄昏海岸整体协调度的前提下，自由微调街道点缀、招牌色温与色调平衡：
  - **天空球（带落日太阳圆盘与云层）**：参考从天顶暮紫（`~#4A4E69`）过渡至地平线暖桃橙/晚霞粉（`~#FF9E7D`），海岸东侧低空渲染发光落日圆盘与柔和分层晚霞云带（Shader 实现）。
  - **距离雾**：参考暖霞色调指数雾（如 `FogExp2(0xff9e7d, 0.0085)`），随视距自然融合海平线。
  - **道路 / 人行道（程序化 Canvas PBR 纹理，严禁纯色平板）**：
    - 沥青路面（深灰暖调，如 `#3A3B47`）：带颗粒噪点、粗糙度/凹凸贴图、虚线车道标线与路口斑马线；
    - 滨海人行道（暖米石砖调，如 `#D9CDB6`）：带石砖拼缝纹理、凹凸变化与抬升路缘石（Curb）。
  - **动画落日海面 Shader（东侧海面，如 `#2A6F97`）**：轻量自定义 `ShaderMaterial`，实现缓慢流动波纹、海岸浅滩泡沫边缘与海面金色日落高光闪烁（Specular Glint）。
  - **城市建筑（高明度度假低模天际线 + 暖色室内窗光）**：奶油/白灰泥墙面、粉彩珊瑚与薄荷屋顶/遮阳棚点缀（哑光灰泥 `roughness: 0.85`），4 种建筑高度错落（`5.5m` ~ `15.0m`）；建筑窗户自带柔和暖黄夜间室内自发光（`WindowGlow` / `window` 材质），在黄昏光线下呈现通透生活感。
  - **交互主体与街道生活**：
    - 主角与 NPC（复用带骨骼 `player.glb`，可动态替换上衣颜色区分身份）：主角以高饱和亮洋红等鲜明色系脱颖而出，使用 `THREE.AnimationMixer` 驱动 `Idle` / `Walk` / `Run` 平滑交叉淡入淡出，**彻底移除脚底白色圆环**。
    - 车辆涂装与车漆反射：跑车（薄荷绿等高饱和亮色）/ 轿车（暖金奶黄）/ 越野车（钴蓝）/ 警车（黑白涂装）；车漆统一 `roughness ~ 0.22, metalness ~ 0.35` 配合 IBL 环境反射，车窗深色高反光（`roughness ~ 0.08, metalness ~ 0.65`）；前大灯、刹车尾灯与警车顶灯带真实自发光并在加速/刹车/警报时动态响应；分离车轮节点随车速滚动与前轮转向，车体随加减速/漂移产生轻微俯仰与侧倾（Pitch/Roll）。
    - 街景与可破坏道具：红色消防栓、琥珀木箱、海滨遮阳伞餐桌、滨海长椅与棕榈树簇；Agent 可灵活丰富海岸灯柱、沙滩/花坛等氛围细节。
    - 任务光柱：高饱和可辨识光柱（如接单点明黄、送达点青绿）触发柔和泛光。

## 2. Three.js 渲染、IBL 与 Selective Bloom 参数
- **IBL 环境反射**：基于落日天空球使用 `THREE.PMREMGenerator` 烘焙程序化环境贴图并挂载到 `scene.environment`（使车漆、玻璃与金属件反射温暖日落天光）。
- **直接光影**：
  - `HemisphereLight(0xff9e7d, 0x4a4e69, 1.1)`
  - `DirectionalLight(0xffd166, 2.4)`，相对玩家位置 `(-60, 35, -40)`（光源与 `100×100m` 阴影视锥随玩家移动）
  - 阴影：`2048×2048` `PCFSoftShadowMap`，`bias = -0.0001`，`normalBias = 0.02`
- **后处理与 Selective Bloom**：
  - `EffectComposer` 必须使用支持 WebGL，避免后处理产生锯齿；
  - 管线：`RenderPass` + `UnrealBloomPass`（`threshold: 0.85, strength: 0.45, radius: 0.4`）+ `OutputPass`，仅让车灯、警灯、路灯头、任务光柱、部分点亮建筑窗与落日太阳圆盘产生克制泛光（建筑窗户需明暗错落，避免整面墙体均匀死板发光）。
  - 渲染器：`ACESFilmicToneMapping`（`exposure = 1.05`）、`SRGBColorSpace`、`pixelRatio <= 1.5`。
- **保持禁用**：SSAO、景深（DOF）、实时平面镜面水反射（由 Shader 高光代替）、动态天气/昼夜循环。

## 3. 共享 GLB 资产清单（CC0 1.0：Quaternius / Kenney，共 14 个，总计 `1.78 MB`）
| 统一文件名（`public/models/`） | CC0 1.0 来源（ID / 作者） | 实测规格 `W × H × L`（m）与体积 | 目标定位 |
| --- | --- | --- | --- |
| `player.glb` | `Man` (`HMnuH5geEG` / Quaternius) | `0.50 × 1.74 × 0.34`（`291.2 KB`） | 步行主角（含骨骼动画 `Idle` / `Walk` / `Run`） |
| `car_sport.glb` | `Sports Car` (`1mkmFkAz5v` / Quaternius) | `2.00 × 1.29 × 4.20`（`176.2 KB`） | 跑车（`#00C2B8`）：高极速、灵活漂移、分离车轮 |
| `car_sedan.glb` | `Car` (`Cz6yDaUcM9` / Quaternius) | `1.93 × 1.25 × 4.50`（`166.0 KB`） | 轿车（`#E8BD55`）：巡航主力、手感均衡、分离车轮 |
| `car_suv.glb` | `SUV` (`xsMtZhBkxL` / Quaternius) | `2.31 × 1.67 × 4.60`（`183.3 KB`） | 越野车（`#3B82F6`）：车重高、抗撞击强、分离车轮 |
| `car_police.glb` | `Police Car` (`BwwnUrWGmV` / Quaternius) | `2.14 × 1.49 × 4.50`（`180.7 KB`） | 警车（黑白涂装）：高光漆面 + 发光红蓝顶灯 |
| `bldg_hotel.glb` | `Skyscraper` (`obYD8hWLTZ` / Kenney) | `5.91 × 15.00 × 5.91`（`89.0 KB`） | 高层白色粉彩海滨酒店（构成天际线） |
| `bldg_apt.glb` | `Commercial building-j` (Kenney) | `12.31 × 10.00 × 7.92`（`309.9 KB`） | 中高层带阳台白墙公寓 |
| `bldg_shop.glb` | `Commercial building-k` (Kenney) | `9.21 × 6.50 × 4.17`（`179.2 KB`） | 临街遮阳棚咖啡馆/商铺 |
| `bldg_villa.glb` | `Two story house` (`htvFgnVP4d` / Kenney) | `7.96 × 5.50 × 4.61`（`44.5 KB`） | 粉彩珊瑚低层度假别墅 |
| `prop_palm.glb` | `Palm Tree` (`DsrrAYmucG` / Quaternius) | `4.37 × 6.00 × 4.21`（`112.5 KB`） | 修长微弯海滨棕榈树（静态碰撞） |
| `prop_hydrant.glb` | `Fire Hydrant` (`DKkMQbEklp` / Quaternius) | `0.60 × 0.90 × 0.47`（`43.4 KB`） | 消防栓（可撞飞） |
| `prop_crate.glb` | `Crate` (`NlXe0ZJGUd` / Quaternius) | `0.80 × 0.80 × 0.80`（`11.8 KB`） | 琥珀木色木箱（可撞飞） |
| `prop_umbrella.glb` | `detail-parasol-a` (Kenney) | `1.85 × 2.40 × 2.13`（`18.0 KB`） | 街边/海滨彩色遮阳伞餐桌 |
| `prop_bench.glb` | `Bench` (`jLxjFxFRpw` / Quaternius) | `1.90 × 0.90 × 0.69`（`21.1 KB`） | 滨海大道休闲长椅 |

*实测尺寸、动画片段名与文件路径同步记录于 `public/models/manifest.json`；道路/人行道程序化 Canvas PBR 纹理、落日海面 Shader、路灯、海岸护栏、任务光柱与粒子由 Three.js 生成。*

## 4. Blender 一次性预处理规范
- 格式：`.glb`（glTF 2.0 Binary），全部 14 个模型总体积 `<= 15MB`（当前实测 `1.78 MB`）
- 空间规范：`Y-up`、正面/车头朝 `+Z`、原点位于模型底部中心、`1 Unit = 1m`、`player.glb` 保留 `Idle`/`Walk`/`Run` 骨骼动画，其余静态模型导出前全部 Apply Rotation & Scale
- 音频清单（`public/audio/`，CC0 `.mp3`，共 4 个）：`bgm_sunset.mp3`、`sfx_engine.mp3`、`sfx_siren.mp3`、`sfx_crash.mp3`
