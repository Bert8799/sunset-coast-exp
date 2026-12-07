# GCA 实验记录

仓库：`github.com/Bert8799/sunset-coast-exp`，分支 `workflow @ b49ab76`
环境：WSL Ubuntu 22.04 / Node 22.23.5 / bwrap 0.6.1 / Chromium 1255
模型：`deepseek/deepseek-flash`（腾讯 TokenHub），上下文 1,024,000
推理强度：projector `medium` / builder `low` / critic `medium`

---

## 一、总览

| 阶段 | 结果 | 耗时 | 计费 token |
| --- | --- | --- | --- |
| `project`（第 1 次） | 超时失败 | 45.0 min | 未计量 |
| `project`（第 2 次） | 超时但产物完整 | 45.0 min | 未计量 |
| 人工修复合同 | 成功 | — | 0 |
| `run M1`（第 1 次，旧 key） | 额度耗尽中断 | 59.5 min | 未计量 |
| `run M1`（第 2 次，新 key） | critic 打回 | 20.1 min | 见下 |
| `polish M1` | **通过** | 8.2 min | 343,359 |

**M1 合计（有效运行）**：28.3 分钟

---

## 二、逐阶段详情

### 1. `project` — 生成合同

**结果**：两次均撞 45 分钟上限，但第二次产出了完整合同（`Playtest valid` + `Projection valid`）。

**失败原因**（已定位）：
- 模板里写「Target at most 15 KB」，被模型当成硬门槛，反复压缩文件大小
- 日志显示 `cat/sed contracts/` 共 53 次、`playlist.json` 提及 224 次
- relay 缺模型元数据导致 9 次上下文压缩，每次压缩后重读文件

**采取的措施**：
- 删除 15KB 限制（`contracts/templates/DESIGN_CONTRACT.md`、`tools/prompts/projector.md`）
- 补充 `model_context_window=1048576`

**产物**：
- `contracts/DESIGN_CONTRACT.md` 37,594 B
- `contracts/playtest.json` 39,980 B
- 19 条 REQ（REQ-01 ~ REQ-19）
- 7 个资产绑定，232 个回放步骤

**人工修复**：REQ-17/18/19 各出现两次（Creative+ 摘要表 + 正式登记表，措辞不同），改为摘要表只列触发点，判据统一交登记表。

---

### 2. `run M1` — 首次尝试（旧 key）

**结果**：`blocked` / `failureClass: provider`

**原因**：`HTTP 402 Package quota exhausted`

**耗时**：59.5 分钟（含 attempt 1 的 45 分钟超时 + attempt 2 中途额度耗尽）

**token**：codex 自报 4,367,285

**未通过**：未到 critic 阶段

---

### 3. `run M1` — 第二次（新 key + 新配置）

**结果**：`blocked` / `failureClass: critic`（critic 打回，未 ship）

**耗时**：20.1 分钟

**配置基线**：
- 模型 `deepseek/deepseek-flash`
- builder `model_reasoning_effort="low"`
- `maxGateRepairs: 1`、`maxCriticRepairs: 1`、`maxRoleRetries: 0`

**token**（`run M1` 标签）：
| 项 | 值 |
| --- | --- |
| 请求数 | 111 |
| 输入合计 | 12,160,326 |
| 缓存命中 | 11,595,904（95.4%） |
| 非缓存输入 | 564,422 |
| 输出 | 188,452 |
| 其中推理 | 137,793 |
| **计费核心** | **752,874** |
| 图片传输 | 744 张次 |

**源码产出**：8 文件 / 2435 行

**三轮评分**：

| 维度 | round 0 | round 1 |
| --- | --- | --- |
| requirement_satisfaction | 0.55 | 0.64 |
| core_mechanics | 0.85 | 0.55 |
| visual_craft | 0.30 | 0.50 |
| spatial_layout | 0.60 | 0.76 |
| ui_clarity | 0.58 | 0.84 |
| blockers | 5 | 3 |

**未通过项（round 1）**：
- `REQ-03` `src/systems/` `core_mechanics/state_transition` — 横向平移不匹配相机右轴
- `REQ-02` `src/world/` `visual_craft/asset_fit` — Art Deco 细节缺失
- `REQ-17` `src/world/` `visual_craft/rendering` — 救生塔构图（沙色、海面、太阳圆盘）

---

### 4. 人工试玩反馈（第 1 次）

用户报告 2 条：
1. 左右反了，A 和 D 需要调换
2. 树的样子不正常

**反馈文件**：`qa_shots/M1/feedback-FB01.json`

| ID | 内容 | updateContract |
| --- | --- | --- |
| FB-01 | 左右方向反了：按 A 往右走，按 D 往左走 | false |
| FB-02 | 棕榈树的样子不正常：树叶是一根根实心五棱锥，像绿色尖刺块 | **true** |

**代码定位**（我核实）：
- FB-01：`src/world/world.ts:1248` 叉积顺序错，`up × forward` 应为 `forward × up`
- FB-02：`src/world/world.ts` 用 `ConeGeometry(0.72, 4.2, 5)` 做树叶，7 片环绕成实心棱锥

---

### 5. `polish M1` — 修复两条反馈

**结果**：**`ready_for_approval`**，`ship: True`，0 blocker

**耗时**：8.2 分钟

**token**：
| 项 | 值 |
| --- | --- |
| 请求数 | 55 |
| 输入合计 | 4,393,956 |
| 缓存命中 | 4,120,576（93.8%） |
| 非缓存输入 | 273,380 |
| 输出 | 69,979 |
| **计费核心** | **343,359** |

**合同变更**（因 FB-02 标了 `updateContract`）：新增 10 个棕榈叶断言

| 字段 | 判据 |
| --- | --- |
| `palm.crownSolidVolumeCount` | `eq 0` |
| `palm.frondTierCount` | `eq 2` |
| `palm.frondCountPerTier` | `gt 7` |
| `palm.frondBladeThicknessM` | `lt 0.06` |
| `palm.minFrondGapM` | `gt 0.12` |
| `palm.frondArcDeg` | `gt 20` |
| `palm.frondTipDroopDeg` | `gt 15`（且 `lt 60`） |
| `palm.tierGreenDelta` | `gt 0.06` |
| `palm.sampledCrownCount` | `gt 0` |
| `palm.maxSampleDistanceM` | `lt 20` |

**最终评分**：

| 维度 | round 2 |
| --- | --- |
| requirement_satisfaction | 0.85 |
| core_mechanics | 0.82 |
| visual_craft | 0.78 |
| spatial_layout | 0.82 |
| ui_clarity | 0.80 |

**源码**：8 文件 / 2560 行（+125）

---

## 三、反馈次数统计

| 里程碑 | 人工试玩反馈 | 反馈条数 | polish 轮次 |
| --- | --- | --- | --- |
| M1 | 1 次 | 2 条（FB-01, FB-02） | 1 轮 |
| M2 | 待定 | | |
| M3 | 待定 | | |
| M4 | 待定 | | |

---

## 四、关键调优记录

| 改动 | 原因 | 效果 |
| --- | --- | --- |
| 删除 15KB 合同限制 | 模型被软性建议困住，反复压缩 | 合同从 19.6KB → 37.6KB，一次写完整 |
| 模型改 `deepseek/deepseek-flash`（腾讯） | 旧 relay 缓存 0%，且额度耗尽 | 缓存命中 95.4% |
| 反代改为纯透传 | 旧 relay 要对象格式，新 relay 要字符串格式 | 图片正确送达 |
| builder 推理 `high` → `low` | 18 分钟零产出，过度自我论证 | 2.5 分钟写 824 行 |
| builder prompt 加「工作纪律」 | 重读合同 53 次、枚举 node_modules 48 次 | 压缩次数 9 → 0 |
| `maxCriticRepairs` 2 → 1 | 控制返工次数 | 单轮修复即通过 |

---

## 五、环境与工具

**计量方案**：本地透传代理 `~/gca/proxy.mjs`（127.0.0.1:8899），从响应 `usage` 字段累加，按 `/tmp/gca-stage.txt` 标签分阶段统计。写入 `~/gca/tokens.json`。

**启动方式**：
```bash
source ~/gca/env.sh
~/gca/start-proxy.sh
gca-run run M1
```

**注意**：relay 返回的缓存字段是 `prompt_tokens_details.cached_tokens`，不是 `prompt_cache_hit_tokens`。

**已知差异**：codex 自报的 `tokens used` 与代理累加的 input 相差约 5 倍（LLM 无状态，每轮重发全部历史）。汇报时用「计费核心」（非缓存输入 + 输出）更准确。
