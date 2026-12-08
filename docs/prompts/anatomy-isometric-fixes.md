# 修复 Prompt：anatomy-isometric 竖屏安全区 + iso.ts 单测

> 用法：回到实现 anatomy-isometric 的那个会话，把下面整段粘贴进去。

---

在 `C:\Users\admin\Projects\video-director-studio` 继续修 `anatomy-isometric`。
它已经实现并提交（`d820e09`），16:9 版式已验收通过；现在只需要修验收里发现的问题，**不要重做风格，也不要动 16:9 的现有布局**。

先读：

- `docs/prompts/anatomy-isometric.md`（原始任务卡）
- `catalog/kits/anatomy-isometric/`（tokens / components / STYLE）
- `src/kit/load.ts` 的 `tokensToCss()`（画布 profile 的输出位置）
- `src/pipeline/aigc.ts` 的 `AIGC_CSS`
- `src/pipeline/iso.ts`（等距生成器）与 `src/pipeline/build.ts` 的 `varsFor()` part/callout 分支
- `projects/m19-anatomy-916/reports/qa-technical.json`（26 条 `layout/outside_safe_zone` 的实际命中）

## 任务 1：把竖屏安全区贯通（阻断项）

目标：`pnpm video qa m19-anatomy-916` 的 `outside_safe_zone` 归零，且 16:9 不回归。

具体命中与修法：

1. **字幕压底边**
   - 根因：`.caption` 用的是全局 `caption.safeBottomPct: 9%`，没有吃 9:16 profile 的 `bottom: 25%`。
   - 修法：给 `Tokens.canvas.profiles[*]` 增加可选 `captionBottomPct`；`tokensToCss()` 在 `[data-aspect]` 块里覆盖 `--caption-bottom`。给 anatomy 的 9:16 设 `24`，1:1 设 `20`，3:4 设 `20`；其他 kit 不传则不覆盖。

2. **标题压左边**
   - 9:16 的 `padX` 从 `88` 提到 `110`；同步检查 `.scene-title` 是否还有硬编码宽度。

3. **AIGC 角标压顶边**
   - `AIGC_CSS` 里的 `left: 3%; top: 3%` 改为基于安全区：
     `left: calc(var(--safe-left, 6%) + 1.5%); top: calc(var(--safe-top, 7%) + 1.5%);`
   - 这是共享样式，改完要回归 `m19-anatomy`（16:9）确认角标不挤占标题。

4. **零件标签超出右安全线**
   - 9:16 下 SVG 两侧的标签槽位向内收 40~60 个 viewBox 单位，必要时同步缩小绘图区。
   - 保持 `iso.ts` 为纯函数：如果需要画幅信息，给 `renderIsoSvg` 增加显式参数（如 `gutter` 或 `aspect`），由 `varsFor` 传入，不要在函数里读全局状态。
   - 改完后重新生成 9:16 试片，确认标签不压边、不与字幕重叠、引线仍不交叉。

## 任务 2：给 iso.ts 补单元测试（实现缺口）

新增 `test/iso.test.ts`，至少覆盖：

1. **确定性**：同一 props 调用两次，输出字符串完全一致；输出中不含 `Math.random`/时间戳痕迹。
2. **exploded 偏移**：未给 `offset` 时按质心外扩；给了 `offset` 时严格按 offset，不再叠加自动外扩。
3. **零件上限**：传入 9 个以上零件时只渲染前 8 个，且不抛错。
4. **cutaway**：裁剪后仍有可见面（多边形点集非空），且剖面线组存在。
5. **标签顺序**：按锚点高度排序后，左列/右列内部顺序单调，保证直线连线不交叉（可以直接断言生成的 `data-label` 顺序或调用内部排序函数）。

测试要快、无 I/O、不启动浏览器。跑 `pnpm test` 全绿。

## 任务 3：文档对齐（小问题）

- `STYLE.md` 里“标签字号走 `--fs-micro`”改为 `--fs-iso`（tokens 里已有 `iso: 34`）；
- `components/schema.json` 补上 `parts[].quiet` 字段说明；把“3~6 个”与“上限 8 个截断”的口径统一成一句话；
- 核对 `kit.yaml` 的 `fonts` 与 `tokens.type.families` 实际使用的字体，不一致就改 kit.yaml。

## 约束

- 不改其他 kit 的视觉；共享改动（AIGC 角标、`tokensToCss`）必须回归验证至少 `m19-anatomy` 与另一套 kit。
- 保持确定性：不新增随机、不读墙钟、不联网。
- `pnpm video kit lint anatomy-isometric` 必须 0 issue；`pnpm typecheck` 干净。
- 提交信息用中文，结尾带 `Co-Authored-By` 行；提交并推送。

## 验收

1. `pnpm video qa m19-anatomy-916` → 0 error，且 `outside_safe_zone` 为 0；
2. `pnpm video qa m19-anatomy` → 0 error，无新增 warning 类别；
3. `pnpm test` → 全绿（含新增 iso 测试）；
4. `pnpm video build m19-anatomy-916 --force --no-visual --no-compliance` → 出片，抽帧看装配/爆炸/剖面/读数四类画面；
5. 二次构建缓存命中、0 帧重渲染；
6. `docs/STYLE-TRACKER.md` 不需要改状态（仍是 ✅），但如果修法影响了其他 kit 的画幅能力，在台账备注一句。

完成后汇报：改了哪些文件、QA 前后警告数对比、新增测试用例列表。

---
