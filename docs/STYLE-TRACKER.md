# 风格模板清单与制作进度（STYLE-TRACKER）

本文件是**风格模板（kit）制作进度的唯一台账**。新增、开工、完成都改这里；
具体视觉规范写在 `catalog/kits/<id>/STYLE.md`，本文件只记状态与关键信息。

## 状态图例

| 标记 | 含义 |
|---|---|
| ✅ | 已完成，可被 `--style auto` 选中 |
| 🚧 | 进行中（已复制目录或已定 tokens） |
| ⏳ | 待做（已排期） |
| 💡 | 候选（未排期） |
| ⏸ | 暂停 / 依赖外部引擎，v1 不做 |

## 已完成

| # | kit id | 名称 | 画幅 | 版本 | 组件 |
|---|---|---|---|---|---|
| D1 | `tech-editorial-dark` | 深色科技编辑风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D2 | `warm-paper-desk` | 暖色纸面讲解风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D3 | `lineart-whiteboard` | 手绘线稿白板风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D4 | `blackgold-glow` | 暗金质感商业风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D5 | `lamplight-history` | 暖夜灯火历史风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D6 | `editorial-magazine` | 报刊编辑风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D7 | `bold-poster` | 极简标语风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D8 | `data-news` | 数据新闻风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix / chart / stats |
| D9 | `versus-compare` | 对比擂台风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix / compare |
| D10 | `timeline-chronicle` | 时间线编年风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix / timeline |
| D11 | `step-flow` | 步骤流程风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix / steps |
| D12 | `ink-wash` | 国风水墨风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix |
| D13 | `quote-interview` | 引用访谈风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / matrix / quote |
| D14 | `anatomy-isometric` | 浅色等距剖面机械风 | 16:9 / 9:16 / 1:1 / 3:4 | 0.1.0 | title / bullets / cards / part / callout / matrix |

> 备注（2026-12-08）：为让 9:16 通过平台安全区检查，做了两处**共享**改动，影响所有 kit 的竖屏输出——
> AIGC 角标改为 `--safe-left/--safe-top + 1.5%` 定位；字幕元素加 `data-layout-allow-safe-zone`（字幕按设计就在下三分之一）。
> 四画幅能力未变，仅竖屏角标位置下移、字幕不再被安全区判为越界。

## 模式 A · 换皮型（半天/套）

只改 `tokens.json`、组件 CSS、`STYLE.md`、`keywords`，结构不变。
可先用 `video distill <参考图> --id <id> --base <基础 kit>` 起步，再手工调版式。

| # | 建议 id | 名称 | 视觉特征 | 适合题材 | 基础 kit | 状态 |
|---|---|---|---|---|---|---|
| A1 | `swiss-grid` | 瑞士网格风 | 纯黑白 + 红点、超大无衬线标题、强对齐 | 观点、设计、极简科普 | tech-editorial-dark | 💡 |
| A2 | `editorial-magazine` | 报刊编辑风 | 衬线大标题、栏线、页眉页脚、米黄纸 | 深度解读、人物、文化 | warm-paper-desk | ✅ |
| A3 | `terminal-code` | 终端代码风 | 等宽字体、绿/琥珀色、行号与光标 | 编程、命令行、安全 | tech-editorial-dark | 💡 |
| A4 | `neon-cyber` | 霓虹赛博风 | 近黑 + 青/品红发光、扫描线 | 前沿科技、游戏、元宇宙 | tech-editorial-dark | 💡 |
| A5 | `retro-vhs` | 复古故障风 | 色差、噪点、录像带角标 | 千禧怀旧、音乐、亚文化 | blackgold-glow | 💡 |
| A6 | `ink-wash` | 国风水墨风 | 墨色、留白、印章红、竖排标题 | 诗词、历史、传统文化 | warm-paper-desk | ✅ |
| A7 | `bold-poster` | 极简标语风 | 单色块面 + 超大标语 | 金句、宣言、品牌短片 | blackgold-glow | ✅ |
| A8 | `steampunk-brass` | 蒸汽朋克风 | 黄铜、齿轮纹、深棕底 | 机械史、冒险、复古科幻 | blackgold-glow | 💡 |

## 模式 B · 加组件型（1~3 天/套）

需要新增 1~3 个组件或布局模式（同时更新 `components/schema.json` 与各画幅 CSS）。

| # | 建议 id | 名称 | 需要新增 | 适合题材 | 状态 |
|---|---|---|---|---|---|
| B1 | `data-news` | 数据新闻风 | 柱状/折线/环形图、指标卡、图例 | 数据分析、商业、科普 | ✅ |
| B2 | `timeline-chronicle` | 时间线编年风 | 竖向时间轴、年代节点、区间标记 | 历史、公司史、事件复盘 | ✅ |
| B3 | `step-flow` | 步骤流程风 | 编号步骤条、连线箭头、当前步高亮 | 教程、操作说明、流程 | ✅ |
| B4 | `versus-compare` | 对比擂台风 | 左右分栏、VS 标记、逐项打分 | 产品对比、方案选型、辩论 | ✅ |
| B5 | `kids-crayon` | 儿童蜡笔风 | 手绘边框、贴纸元素、圆润字体 | 儿童内容、亲子、启蒙 | 💡 |
| B6 | `quote-interview` | 引用访谈风 | 大引号、人物卡、逐句高亮 | 访谈、金句、观点摘录 | ✅ |
| B7 | `lamplight-history` | 暖夜历史风 | 卷轴/灯火 motif（可选新组件） | 历史、人文、制度演进 | ✅ |

## 模式 C · 新渲染范式（数天到数周/套）

不是换 CSS 能解决，需要新的绘制或引擎链路。

| # | 建议 id | 名称 | 依赖 | 说明 | 状态 |
|---|---|---|---|---|---|
| C1 | `anatomy-isometric` | 等距剖面风 | HyperFrames + SVG 等距组件 | 浅色剖面、零件爆炸图、参数读数 | ✅ |
| C2 | `inkworks-blueprint-3d` | 3D 工程制图风 | inkworks 旁路引擎 | Three.js 场景 + 60fps 录屏 | ⏸ 降级 |
| C3 | `papermorph-story` | 纸偶绘本风 | papermorph 旁路引擎 | 纸偶剧场 / 公版图纪录 | ⏸ 降级 |

## 进度统计

- 已完成：14（D1–D14）
- 已排期：0
- 候选：6（A1、A3、A4、A5、A8、B5）
- 暂停：2（C2、C3）

> 完成一套后，把对应行的状态改为 ✅，并在「已完成」表追加一行；候选被否掉时改为 ⏸ 并注明原因。

## 单套制作流程

1. **定模式**：换皮 / 加组件 / 新范式。
2. **起步**：复制一个基础 kit，或用 `video distill` 生成配色骨架。
3. **tokens**：颜色、字体、字号、间距、动效、字幕规则；补齐四个画幅的 `canvas.profiles`。
4. **组件**：换 CSS；需要新组件时同步 `components/schema.json`、模板 HTML、`varsFor()`。
5. **元数据**：`kit.yaml` 的 `name / bestFor / avoidFor / keywords`（关键词决定自动选型命中）。
6. **文档**：写 `STYLE.md`（适用、禁忌、动效、可读性要求）。
7. **校验**：`pnpm video kit lint <id>` 必须为 0 issue。
8. **试片**：`init --style <id>` → `plan` → `approve` → `run`，至少跑一条 30 秒真实主题。
9. **抽检**：看定妆帧与关键帧；开一次 `qa --visual` 确认没有 block 级问题。
10. **登记**：更新本文件的状态与「已完成」表，提交并推送。
