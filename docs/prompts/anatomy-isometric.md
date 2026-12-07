# 新一轮 Prompt：anatomy-isometric（等距剖面机械风）

> 用法：在仓库根目录新开一个会话，把下面整段作为第一条消息粘贴。

---

你在仓库 `C:\Users\admin\Projects\video-director-studio` 中工作。请实现一套新风格 kit：**`anatomy-isometric`（浅色等距剖面机械风）**，作为流水线的第 14 套风格。这一轮只做这一套，不要顺带改别的风格。

## 先读这些

- `SPEC.md` §3.3（Style Kit 契约）、§3.7（风格路线图）、§8（QA 三层）
- `docs/STYLE-TRACKER.md` 的「模式 C · 新渲染范式」与「单套制作流程」
- `catalog/kits/tech-editorial-dark/`（tokens / components / schema / STYLE 的参考实现）
- `.claude/skills/video-director/SKILL.md`（CLI 用法与退出码）
- `src/pipeline/build.ts` 里 `varsFor()` 对 `chart` / `timeline` 的生成方式（新组件要照这个模式加）

## 目标

新增一套可运行 kit，支持 `16:9 / 9:16 / 1:1 / 3:4`，1080p 基准（1440p/4K 由渲染器透传）。

核心新增两个组件：

1. `part`：等距（2.5D）机械示意图。
   props：`title`、`mode: assembled | exploded | cutaway`、`parts[]`（`id`、`label`、`shape: box | cylinder | gear | pipe`、位置、尺寸、`tone: base | accent | muted`）。
2. `callout`：编号引线 + 参数读数。
   props：`title`、`items[]`（`index`、`text`、`value`、`unit`）。

复用现有 `title` / `bullets` / `cards`；`matrix` 可保留但不必在新片中默认使用。

## 硬约束

- 只用 HyperFrames + 纯 SVG/CSS。**不引入 Three.js、inkworks 或任何新运行时**；渲染期零网络请求。
- 确定性：禁止 `Math.random`、`Date.now`、`performance.now`；所有几何完全由 props 决定。
- 颜色、字号、间距全部来自 tokens；`pnpm video kit lint anatomy-isometric` 必须 0 issue。
- 文字安全区：16:9 与 9:16 下引线标签不越界、不与字幕重叠；L0 检查必须 0 error。
- 组件契约三处同步：模板 HTML、`varsFor()` 生成逻辑、`components/schema.json`。
- 不改既有 kit 的视觉，除非是在修复共享 bug（修了要在提交信息里说明）。

## 交付物

- `catalog/kits/anatomy-isometric/`：`tokens.json`、`kit.yaml`、`components/*`、`STYLE.md`
- 四个画幅的 `canvas.profiles`；`keywords` 建议：机械、原理、剖面、齿轮、发动机、泵、结构、工业、硬件、装置
- 测试项目 `projects/m19-anatomy`：手写 `script.json` / `storyboard.json`（不调 LLM），至少 4 个场景：title → part（assembled）→ part（exploded）或 callout → title；16:9 1080p 出片
- 再出一版 9:16，确认引线标签与字幕不打架
- 抽帧检查：零件可辨认、引线不交叉、标签可读、对比度通过
- 更新 `docs/STYLE-TRACKER.md`：C1 改为 ✅，完成数 +1，并在「已完成」表追加一行
- 提交并推送；提交信息用中文，结尾带 `Co-Authored-By` 行

## 验收标准

1. `pnpm video kit lint anatomy-isometric` → ok
2. `pnpm video build m19-anatomy --no-visual --no-compliance` → 出片
3. `pnpm video qa m19-anatomy` → 0 error
4. 9:16 版本同样通过
5. 同一输入二次构建缓存命中、0 帧重渲染
6. 抽帧目检通过（至少看定妆帧、剖面容、爆炸图各一张）

## 边界与取舍

- 不做 3D 引擎、不做交互、不做逐帧编辑。
- 等距 SVG 复杂度失控时，优先保证「零件可辨认 + 引线不交叉」，宁可把零件减到 3~6 个。
- 遇到与现有契约冲突，先改文档再改代码，并在 `SPEC.md` §13 决策记录留一条。
- 预算控制：试片用 `--no-visual --no-compliance`；只在最后对成片跑一次 `qa --visual`。

## 开始方式

先给我 3~5 行实现方案（组件边界、SVG 生成方式、最大风险），我确认后再动手写文件。

---
