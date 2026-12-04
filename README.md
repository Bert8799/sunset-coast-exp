# Sunset Coast · 落日海岸

迈阿密南滩黄金时刻的类 GTA 开放城区沙盒，用 `Vite + TypeScript + Three.js` 手写实现（无物理引擎，XZ 平面物理 + AABB 碰撞）。

![banner](docs/references/ref_boulevard.jpg)

## 运行

```bash
npm install
npm run dev        # http://localhost:5173/
npm run build      # 产物在 dist/
npm run typecheck
```

> Windows 上如果 `vite build` 报 esbuild 删除临时文件 `Access is denied`，把 `TEMP`/`TMP` 指到仓库内目录即可。

## 玩法

| 场景 | 按键 |
| --- | --- |
| 视角 | 移动鼠标即可转视角（点击画面锁定指针做无限旋转，`Esc` 释放） |
| 步行 | `WASD` / 方向键（相对镜头，`A`/`D` 左右平移），`Shift` 奔跑，`Space` 跳跃 |
| 上车 / 抢车 / 下车 | `F`（靠近车辆 3.4m 内） |
| 驾驶 | `W` 油门、`S` 刹车/倒车、`A`/`D` 转向 |
| 手刹漂移 | `Space`（驾驶时） |
| 车辆卡住重置 | `R` |
| 消费 | 站进光柱按 `E` |
| 声音 | 首次点击画面或按键后解锁 |

- 角色与车辆、棕榈/路灯、可破坏道具、建筑都有实体碰撞，走不穿。
- **通缉**：撞飞道具（每 2 个 +1 星）、抢平民车、撞击警车都会升星（最高 3 星），警车数量随星级增加；**警车会主动追到身边**，卡住会自动换到附近路口重新包抄。
- **逃脱**：与所有警车距离 > 25m 持续 8 秒降一颗星。
- **被捕**：警车贴身 7m 内且玩家车速 < 2.6 m/s 持续 3 秒 → `BUSTED`，扣 $150 并送回海滨大道。
- **送货**：走进明黄光柱接单，35 秒内抵达青色光柱得 $500 并降一颗星；连续送达每单额外 +$100（最高 +$400）。
- **花钱**：蓝色光柱是改装店，`$1200` 一次引擎升级（动力 +12%，最多 3 级）；紫色光柱是律师，`$500` 立刻清空通缉。

## 关卡内容

- 4×4 街区（24m 街区 / 12m 路宽）、程序化 Art Deco 粉彩建筑（退台、竖向饰条、圆角塔楼、霓虹招牌、暖光窗）。
- 东侧滨海大道、棕榈、路灯、救生员塔、遮阳伞与可自由驶入的白沙滩与海面。
- 4 辆共享 GLB 车（跑车 / 轿车 / 越野车 / 警车）差异化手感，轮子转向与滚动、俯仰侧倾、刹车灯与红蓝警灯。
- 4 辆巡航车流 + 14 名行人（沿人行道行走，遇车/警笛奔逃，**有碰撞不会穿墙**；抢车时司机被拽出车门逃跑）+ 22 个可撞飞道具 + 限时送货任务 + 两个消费点。
- 全中文 HUD：实时小地图（北向固定）、现金、通缉星级、上下文提示、送货倒计时、连送提示。
- WebAudio 合成：引擎变频、警笛（按距离衰减）、胎噪、撞击、脚步、海浪，以及现成 BGM。

## 代码结构

```
src/main.ts            启动
src/game/game.ts       主循环、状态机、通缉/任务/被捕结算、调试 API
src/game/world.ts      城市生成：路网、街区、沙滩、海洋、棕榈、救生塔、道具点位
src/game/buildings.ts  Art Deco 建筑生成器（几何合并 + 霓虹招牌）
src/game/vehicles.ts   车辆物理（世界空间速度 + 横向抓地力）、轮组、灯光、漂移特效
src/game/player.ts     第三人称行走与 Idle/Walk/Run 混合
src/game/camera.ts     跟随相机（模式过渡、FOV、震屏、建筑避让）
src/game/ai.ts         巡航车、行人、A* 路网寻路
src/game/police.ts     警车追击与合围
src/game/missions.ts   接单 / 送达光柱与倒计时
src/game/hud.ts         HUD 与小地图
src/game/audio.ts      WebAudio 音效合成
src/game/effects.ts    胎痕与烟尘粒子
```

## 验证

```bash
node verify/game-test.mjs   # 无头 Chrome + 确定性 tick，断言 33 项玩法
node verify/shots.mjs       # 输出全画质截图到 verify-shots/
```

调试接口：`window.__gameState()`、`window.__game.probe(nx, ny)`、`window.__game.tick(秒)`、`window.__game.teleport(x, z, yaw)`。
