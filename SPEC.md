# Video Director Studio — 架构与实现规格说明书 (`SPEC.md`)

> **版本**：v0.3.1 Draft
> **状态**：设计收敛中（仅维护规格文档，暂不实现）
> **仓库目录**：`video-director-studio` · **本地包名**：`video-director-studio`（`private: true`）
> **技术栈**：TypeScript + pnpm + Node.js (22+) + Python (`uv`) + FFmpeg + HyperFrames
> **目标形态**：Core-first 的本地自动化视频生产流水线（CLI 为唯一执行入口，Skill 为调度说明书）；DeepSeek Harness 插件与远程风格库索引推迟到核心链路稳定之后。

---

## 0. 变更记录

### v0.3.1（QA 成本优化）
- QA 拆成三层：L0 DOM 几何检查（零 token）、L1 像素启发式（零 LLM）、L2 视觉语义（限额）。
- 文字溢出、越界、重叠、黑屏、缺字等确定性缺陷移出视觉模型，改由渲染后 DOM 断言判定。
- 视觉模型只做语义判断与可疑帧复核，并设成本预算：正常片 ≤ 4k tokens、异常片 ≤ 12k。
- M2 的 DoD 增加该 token 指标，并明确 L0 需独立检出三类注入缺陷。

### v0.3（本轮收敛）
- **风格资产从"散文"改为"可执行 Kit"**：新增第 3 章 Style Kit 规范（tokens / components / reference / linter），`STYLE.md` 降级为 kit 内的人读文档，不再是生成输入的来源。
- **砍掉程序化作曲**：BGM 改为内置授权曲库 + BPM 常量派生节拍网格，保留 ducking 与响度标准化。
- **砍掉双旁路引擎**：v1 只保留 HyperFrames 主引擎，`inkworks` / `papermorph` 仅保留适配器接口与能力矩阵定义。
- **人工介入点前移且唯一**：新增 `AWAITING_APPROVAL` 闸门（提纲 + 台词 + 单张定妆帧），审批绑定内容哈希；删除帧级/句级返工需求。
- **新增合规审查章节**：Brief / 剧本 / 成片三阶段检查、规则包、自动修复、素材溯源、AIGC 标识。
- **状态机落地为代码**：状态迁移由 CLI 校验，禁止靠自然语言自觉；新增失败、重试、失效（STALE）边。
- **补齐文件协议**：`project.json`、`audio_meta.json`、`catalog/index.json`、`assets/manifest.json`、合规报告全部给出 schema 与示例。
- **里程碑重排**：先做垂直切片（M0），工程化（注册表 / doctor / 插件）后置；DoD 全部改为可测指标。

### v0.2
- 初版架构：四注册表、三引擎、Bake-off、程序化作曲、dsh 插件。

---

## 1. 项目定位与设计目标

### 1.1 要解决的问题

围绕"**用 LLM 写代码生成风格化视频**"建立一条**高度自动化**的本地生产流水线：

- 用户提供**主题/素材**与少量制作参数（比例、时长、语言、是否口播、是否 BGM、是否字幕）；
- 系统自动选题、选风格、写提纲与台词，产出一张**可审阅的计划卡**；
- **人工只做一次初审**（方向对不对），确认后无人工干预跑到成片；
- 全流程确定性可复现：同一输入二次运行不重新生成任何一帧。

### 1.2 核心设计原则

1. **自动化优先，人只批一次。** 人的介入只有两处：给 Brief、批 Plan。其余（选风格、断句、锁时、渲染、质检、合规）全部自动。
2. **Kit 化的风格，而不是散文式的风格。** 风格是一组可执行的设计常量与组件；LLM 的自由度收缩到"内容编排"，而不是"每次重新设计一帧"。这是全片视觉一致与可复现的前提。
3. **两层确定性。** 时间层：固定 fps、种子随机数、无 `Date.now()`；视觉层：颜色/字号/间距/缓动全部来自 `tokens.json`，禁止裸值。两层都有 lint 可查。
4. **主引擎单一。** v1 只做 HyperFrames。每多接一个引擎，就多一条会随上游漂移、且能力无法同构的依赖。
5. **内容与渲染分离。** 台词、时间轴、字幕数据是产物；渲染只消费它们。改文案不重算音频，改音频不重写 HTML。
6. **本地免费、轻依赖。** Edge TTS / Kokoro + 内置曲库 + FFmpeg。
7. **合规是流水线的一等公民**，不是发布前的手工检查。

### 1.3 明确的非目标（v1）

- **不做**帧级/句级交互式返工。局部变更通过"内容哈希 + 帧缓存"自动只重算受影响帧。
- **不做**程序化作曲。BGM 只用内置授权曲库（低存在感铺底）。
- **不做**多引擎并行的统一能力层。`inkworks` / `papermorph` 只在需要时以"成片级接入 + 能力降级"方式加入。
- **不做**远程风格库自动索引与自动安装（保留目录结构与安全约束，M3 再做）。
- **不做** DeepSeek Harness 插件与 Client UI。CLI 是唯一入口；Skill 是给 LLM 的调度说明。
- **不做**多平台合规模板矩阵。v1 一套通用规则包 + `target_platform` 字段预留。

### 1.4 目标使用形态

```bash
video init attn-45s --topic "用 45 秒解释注意力机制" --duration 45   # 写 project.json / brief.md
video plan  attn-45s                                                # 提纲 + 台词 + 选 kit + 定妆帧 + 合规自检
video approve attn-45s                                              # 人工初审通过（绑定哈希）
video run   attn-45s                                                # 无人值守跑到 deliverables/video.mp4
```

---

## 2. 总体架构

```text
┌───────────────────────────────────────────────────────────────────────────┐
│ 入口层                                                                     │
│   CLI (src/cli.ts)                 .claude/skills/video-director/SKILL.md  │
│   - 唯一状态机执行者                - 指导 LLM 在何时调用哪条命令          │
│   - 校验状态迁移与审批哈希          - 不含业务逻辑                          │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ Pipeline（Core，零宿主依赖）                                                │
│  brief → plan → [compliance] → approve → audio → build → qa → deliver      │
│  状态机 / 帧缓存 / 产物哈希 / 退出码                                        │
└───────┬───────────────────┬───────────────────┬───────────────────────────┘
        ▼                   ▼                   ▼
┌───────────────┐   ┌───────────────┐   ┌───────────────────────────────┐
│ Kit Registry  │   │ Audio         │   │ Render Adapter                 │
│ catalog/kits  │   │ TTS / 时间轴   │   │ hyperframes（唯一实现）          │
│ index.json    │   │ 字幕 / BGM     │   │ 未来：inkworks / papermorph     │
└───────────────┘   └───────────────┘   └───────────────────────────────┘
        │                   │                   │
        └───────────┬───────┴───────────────────┘
                    ▼
┌───────────────────────────────────────────────────────────────────────────┐
│ 横切能力                                                                   │
│  Compliance Engine（规则包 + LLM 上下文判定 + 自动改写）                     │
│  Asset Provenance（素材来源/许可清单）  AIGC Label  QA（技术/视觉/合规）      │
└───────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Style Kit 规范（核心资产）

### 3.1 为什么必须是 Kit

若风格只以 `STYLE.md`（配色、字体、版式的散文描述）存在，每生成一帧都要由模型重新解释一次，结果是：帧间色值/字号/缓动漂移、片与片之间不像同一个频道、成本随帧数线性增长、且无法复现（输入里包含采样）。Kit 把"设计决定"固化为常量与组件，模型只负责内容编排与时间轴。`STYLE.md` 仍然保留，但只作为人读的使用手册与禁忌清单。

### 3.2 目录结构

```text
catalog/kits/<kit-id>/
  kit.yaml            # 元数据 + 能力声明 + 来源/许可
  tokens.json         # 唯一的设计真源（颜色/字体/间距/圆角/阴影/缓动/时长/字幕规则）
  tokens.css          # tokens.json 的 CSS 变量投影（构建期生成，不手改）
  components/         # 可复用组件：CaptionBar / TitleCard / DataChart / Callout / Bg
  reference/          # 一个完整可跑的示例 composition（视觉基准帧）
  lint.rules.json     # kit 级约束（禁用裸色值、字号下限、字幕安全区等）
  STYLE.md            # 人读手册：何时用哪个组件、禁忌、参考图
  preview/frame-01.png
```

### 3.3 `tokens.json` 最小契约

```json
{
  "schemaVersion": 1,
  "kitId": "blackgold-glow",
  "version": "1.2.0",
  "engine": "hyperframes",
  "canvas": {
    "aspectRatios": ["16:9", "9:16", "1:1"],
    "safeAreaPct": { "top": 6, "bottom": 12, "left": 6, "right": 6 },
    "profiles": {
      "16:9": { "width": 1920, "height": 1080, "padX": 128, "padTop": 96, "padBottom": 160,
                "captionMaxWidth": 1280, "safeAreaPct": { "top": 7, "bottom": 14, "left": 7, "right": 7 },
                "typeScale": { "h1": 1, "body": 1 } },
      "9:16": { "width": 1080, "height": 1920, "padX": 70, "padTop": 250, "padBottom": 250,
                "captionMaxWidth": 900, "safeAreaPct": { "top": 9, "bottom": 22, "left": 7, "right": 7 },
                "typeScale": { "h1": 0.8, "h2": 0.82, "h3": 0.88, "body": 1, "caption": 1 } },
      "1:1":  { "width": 1080, "height": 1080, "padX": 76, "padTop": 120, "padBottom": 120,
                "captionMaxWidth": 920, "safeAreaPct": { "top": 8, "bottom": 19, "left": 7, "right": 7 },
                "typeScale": { "h1": 0.78, "body": 1 } }
    }
  },
  "color": {
    "bg": "#0B0B0C", "surface": "#141416", "surfaceAlt": "#1C1C1F",
    "text": "#F2EFE9", "textMuted": "#8A8578",
    "accent": "#D4AF37", "accentSoft": "#E8C36A22",
    "grid": "#FFFFFF0D"
  },
  "type": {
    "families": { "display": "Noto Serif SC", "body": "Noto Sans SC", "mono": "JetBrains Mono" },
    "scalePx": { "caption": 40, "body": 32, "h3": 44, "h2": 64, "h1": 88 },
    "lineHeight": { "display": 1.15, "body": 1.6 },
    "letterSpacingEm": { "display": -0.02, "body": 0 }
  },
  "spacePx": [4, 8, 12, 16, 24, 32, 48, 64, 96, 128],
  "radiusPx": { "sm": 4, "md": 8, "lg": 16, "pill": 999 },
  "shadow": { "card": "0 8px 32px #00000066" },
  "motion": {
    "easing": { "enter": "cubic-bezier(.2,.8,.2,1)", "exit": "cubic-bezier(.4,0,1,1)", "linear": "linear" },
    "durationsMs": { "micro": 180, "enter": 420, "scene": 700 },
    "staggerMs": 60
  },
  "caption": {
    "skin": "cinema-bilingual",
    "maxCharsPerLine": { "zh": 14, "en": 42 },
    "maxLines": 2,
    "position": "bottom",
    "safeBottomPct": 10,
    "background": "none"
  }
}
```

约束（由 `video kit lint` 强制）：

- 渲染产物中**不得出现** `tokens.css` 之外的十六进制色值、`font-size` 字面量、`transition` 字面量时长；
- 动画不得使用 `Math.random()`、`Date.now()`、`performance.now()` 作为时间源（HyperFrames 提供虚拟时钟）；
- 渲染期不得发起网络请求；
- 所有比例下的安全区与字幕行宽必须满足 `caption` 声明。

### 3.4 `kit.yaml` 最小契约

```yaml
id: blackgold-glow
name: 黑金粒子博弈风
version: 1.2.0
engine: hyperframes
tier: curated                 # curated | imported
genres: [business, strategy, tech_opinion]
aspectRatios: [16:9, 9:16, 1:1, 3:4]
audioModes: [music_only_beat_locked, voiceover]
languages: [zh, en]
bestFor: 反直觉商业观点、博弈论模型、金句短片
avoidFor: 精密机械结构拆解、儿童绘本叙事
fonts: [Noto Serif SC, Noto Sans SC]
provenance:
  origin: 自研（参考 weilanx black-gold glow 的视觉语言）
  license: internal
assets:
  tokens: tokens.json
  components: components/
  reference: reference/
  linter: lint.rules.json
preview: preview/frame-01.png
```

`tier` 只有两档，删除 v0.2 的 `indexed`：**没有 kit 的风格不能参与路由**。远程仓库只作为 `video distill` 的输入素材，不直接进候选池。

### 3.5 风格的候选与选择

- 当前已实现 **4 套**：`tech-editorial-dark`（暗色科技编辑）、`warm-paper-desk`（暖色纸面讲解）、`lineart-whiteboard`（手绘线稿）、`blackgold-glow`（暗金商业）。覆盖暗色 / 暖色 / 手绘 / 暗金四种视觉方向；后续见 §3.7。
- 选择在 `plan` 阶段完成，输出**一个** kit 与理由：显式指定优先；`--style auto` 时按 `kit.yaml` 的 `keywords`、画幅、语言、音频模式确定性打分取 Top 1（实现见 `src/kit/select.ts`）。没有任何 kit 支持指定画幅时直接报错，不回退到其他画幅。
- 多风格对比（原 Bake-off）已实现为可选命令 `video explore <slug> --kits a,b,c`：同一场景每套各出 1 帧，生成 `boards/explore.{png,html,json}`，供人调试用，**不进入默认流水线**。

### 3.7 风格库路线图（Curated Seed Pack）

> **制作进度以 `docs/STYLE-TRACKER.md` 为准。** 本表只保留早期 8 套的定位；后续候选按「换皮 / 加组件 / 新范式」三种模式记录在台账中，完成一套就在台账里勾掉。

| # | 风格 ID | 视觉气质 | 覆盖题材 | 渲染底座 | 状态 |
|---|---|---|---|---|---|
| 1 | `tech-editorial-dark` | 深色科技编辑、网格与代码感 | 科技 / AI / 机制拆解 | hyperframes | ✅ 已完成 0.1.0 |
| 2 | `warm-paper-desk` | 暖色纸面、衬线标题、便签卡片 | 教程 / 方法论 / 知识讲解 | hyperframes | ✅ 已完成 0.1.0 |
| 3 | `blackgold-glow` | 近黑 + 暖金、粒子与电影字幕 | 商业 / 博弈 / 观点 | hyperframes | ✅ 已完成 0.1.0 |
| 4 | `lamplight-history` | 暖夜灯火、卷轴与历史推演 | 历史 / 人文 / 制度 | hyperframes | ⏳ 下一套（优先） |
| 5 | `lineart-whiteboard` | 手绘线稿、轻松高节奏 | 泛科普 / 历史速览 | hyperframes | ✅ 已完成 0.1.0 |
| 6 | `anatomy-isometric` | 等距剖面、零件爆炸图 | 机械 / 硬件原理 | hyperframes（纯 SVG 等距） | ✅ 已完成 0.1.0 |
| 7 | `inkworks-blueprint-3d` | 3D 工程制图线稿 | 3D 机械 / 精密装置 | inkworks | ⏸ 已降级（旁路引擎） |
| 8 | `papermorph-story` | 纸偶剧场 / 公版图纪录 | 绘本 / 课程 / 竖屏 | papermorph | ⏸ 已降级（旁路引擎） |

新增一套 kit 的成本主要在设计与组件，不在框架：复制一个基础 kit，改 `tokens.json`、组件 CSS 与 `STYLE.md`，在 `kit.yaml` 填 `keywords` 后即可被 `--style auto` 自动纳入。纯换色需求用 `video distill` 即可。


### 3.6 风格沉淀（`video distill`，M3）

输入：一段参考视频、一张参考图、或一个外部仓库里的案例。输出：一套通过 `kit lint` 的 kit（tokens + 至少 2 个组件 + 1 个 reference + STYLE.md），并注册进 `catalog/index.json`。蒸馏的产物是**代码资产**，不是散文。

---

## 4. 渲染引擎接入

### 4.1 v1 唯一实现：HyperFrames

| 能力 | 实现 |
|---|---|
| 预览帧 | `npx hyperframes snapshot --at <frame>` |
| 校验 | `npx hyperframes lint` + `npx hyperframes check` |
| 渲染 | `npx hyperframes render` |
| 时间源 | 虚拟时钟，帧号驱动 |

所有帧 HTML 由流水线按"kit 注入 + 内容填充"生成，模型只在 `build` 阶段对**未被组件覆盖的布局细节**做决策。

### 4.2 适配器接口（为将来预留，不实现）

```ts
interface RenderAdapter {
  id: string;
  capabilities: {
    frameLevel: boolean;        // 能否帧级重算
    unifiedCaptions: boolean;   // 能否吃 audio_meta 的字幕规则
    deterministic: boolean;     // 同输入是否同输出
    dryRun: boolean;            // 是否支持低成本校验
  };
  snapshot(project: Project, atFrame: number): Promise<string>;
  render(project: Project, out: string): Promise<RenderResult>;
}
```

### 4.3 旁路引擎的能力矩阵（未来接入时的降级声明）

| 引擎 | frameLevel | unifiedCaptions | deterministic | 交付形态 |
|---|---|---|---|---|
| hyperframes | ✅ | ✅ | ✅ | 帧级 + 字幕皮肤 + 缓存 |
| inkworks | ❌ | ❌ | 部分（录屏） | 仅成片 MP4，字幕烧死 |
| papermorph | ❌ | ❌ | 部分 | 仅成片 MP4 + 自有 SRT |

接入旁路引擎时，`project.json` 必须记录 `degraded: true` 与缺失能力，交付说明中明示。**不得**用同一套 QA 阈值比较不同引擎的输出。

---

## 5. 音频管线

### 5.1 产物契约

```text
projects/<slug>/audio/
  voice/lines/L01.wav …        # 按句切分（便于重算单句）
  voice_full.wav
  audio_meta.json              # 唯一时间轴真源
  subtitles.srt                # 交付用，由 audio_meta 派生
  bgm.wav / mix.wav
```

### 5.2 `audio_meta.json` 契约

```json
{
  "schemaVersion": 1,
  "fps": 30,
  "durationS": 47.2,
  "voice": { "provider": "edge-tts", "voice": "zh-CN-XiaoxiaoNeural", "rate": "+0%" },
  "lines": [
    {
      "id": "L01", "sceneId": "S01",
      "text": "注意力机制到底在算什么？",
      "startS": 0.0, "endS": 2.40, "pauseAfterS": 0.30,
      "words": [{ "w": "注意力", "s": 0.00, "e": 0.42 }]
    }
  ],
  "beats": { "bpm": 90, "gridS": 0.6667, "downbeats": [0.0, 2.667, 5.333], "source": "bpm-constant" },
  "bgm": { "track": "calm-01", "license": "internal", "ducking": true },
  "quantize": { "start": "floor", "end": "ceil", "beats": "nearest" }
}
```

规则：

- 所有秒值在写出前按 `1/fps` 量化，量化策略固定并写入 `quantize`；渲染与字幕读取量化后的值。
- `lines[].id` 稳定（内容变更不改变 id），供缓存与日志定位；`sceneId` 多对多，允许一句跨镜或一镜多句。
- 字幕换行：按标点优先、贪心填充到 `caption.maxCharsPerLine`，最多 2 行；换行结果写回 `lines[].captionLines`，渲染与 SRT 同源。

### 5.3 时长控制

`BRIEF.target_duration_s` 是**软目标**：

1. 台词按目标时长估算字数（中文 ≈ 4.5 字/秒）；
2. TTS 完成后若总时长偏离超过 ±15%：先尝试 `kokoro fit-voice` 或 edge-tts `rate` 微调（±10% 内）；仍超出则**按实际时长继续**，并在 `DELIVERY.md` 与审批卡上明示偏差。
3. 不为了凑时长裁文案（会破坏叙事完整性），也不放慢到不自然。

### 5.4 BGM

- **曲库**：`assets/bgm/` 内置 12~16 段 30~120 秒无版权铺底（自己合成或用 CC0 素材），按 `mood`（calm / tech / cinematic / warm）与 `bpm` 打标签。
- **选曲**：风格 kit 声明默认 mood，用户可在 BRIEF 覆盖。
- **节拍**：BPM 是曲目元数据（常量），`beats.json` 由 BPM 直接派生并量化到帧，不做音乐分析。
- **混音**：FFmpeg `sidechaincompress`（threshold 0.05 / ratio 8 / attack 20ms / release 300ms）+ 淡入淡出；总输出 **-16 LUFS ±1**、true peak ≤ -1.5 dBTP。
- 无口播时 BGM 音量 +4 dB，镜头切点吸附到 `downbeats`（最近帧）。
- 用户自备音乐：`project.json` 的 `audio.bgmFile` 指向本地文件；构建时 `-stream_loop -1` 循环并裁剪到成片时长，淡入淡出后走同一套 ducking 与 -16 LUFS，原文件不修改。

### 5.5 TTS Provider

| Provider | 定位 | 时间戳 | 离线 |
|---|---|---|---|
| edge-tts | 默认（中文自然度高） | 词级 | 否（非官方接口，需降级路径） |
| kokoro | 兜底（完全离线） | 句级 + 可 fit-voice | 是 |

`TtsProvider` 接口保留，商用供应商推迟。**风险声明**：edge-tts 依赖非官方服务、无 SLA、可能随时失效；流水线必须在失败时自动回退 kokoro 并在报告中标明，对外发布时需自行确认音色条款。

---

## 6. 合规审查

### 6.1 三个检查点

| 阶段 | 对象 | 典型发现 | 默认处理 |
|---|---|---|---|
| Brief | 选题、素材 | 医疗/金融/法律/学历教育等需资质题材；地图类素材 | 提示需免责声明或改用替代素材 |
| Plan | 提纲、台词全文 | 广告法极限词、绝对化断言、疗效承诺、迷信、政治敏感、引流话术 | 自动改写 → 复检 |
| Deliver | 帧内文字（OCR）、图像、音轨 | 烧进画面的违规词、商标/肖像、地图边界、BGM/音效授权 | 阻断或标黄 |

### 6.2 规则包

```yaml
# compliance/rules/cn-generic.yaml
schemaVersion: 1
ruleset: cn-generic
rules:
  - id: AD-LAW-EXTREME
    severity: block            # block | warn | info
    scope: [plan_text, frame_text]
    match: { type: lexicon, terms: ["最", "第一", "国家级", "顶级", "100%", "根治", "永久"] }
    note: 广告法第九条绝对化用语（"最"需结合上下文判定，命中后交 LLM 复核）
  - id: MED-CLAIM
    severity: block
    scope: [plan_text]
    match: { type: llm, prompt: "是否存在疗效、治愈、替代就医的表述" }
    note: 医疗断言
  - id: MAP-RENDER
    severity: block
    scope: [frame_image]
    match: { type: llm, prompt: "画面是否出现地图轮廓" }
    note: 地图类画面一律阻断，除非替换为审定的图源
  - id: DRAIN-TRAFFIC
    severity: warn
    scope: [plan_text, frame_text]
    match: { type: lexicon, terms: ["加微信", "私信", "扫码", "领取资料", "VX"] }
```

平台叠加：`project.targetPlatform`（`generic|douyin|xiaohongshu|bilibili|youtube`）在基础规则上叠加 `compliance/rules/platforms/<id>.yaml`；`init --platform` 写入，`plan` 自动读取，`video compliance --platform` 可单独试扫。

### 6.3 判定与修复

1. **规则优先**：词表/正则给出高置信命中；LLM 只做规则命中后的上下文复核（"最强的"是广告语还是数学表述）与规则覆盖不到的新表述。
2. **发现必须回指原文**：`{ruleId, severity, span: {lineId, start, end}, excerpt, suggestion}`。
3. **自动修复**：`block` 且 `scope=plan_text` → 改写该句 → 复检，最多 2 轮；仍不过则停在 `BLOCKED`，把原文/规则/建议一起呈现。
4. **避免自审偏差**：合规审查使用**独立调用**（新上下文、temperature 0、只给规则与文本），不复用剧本生成会话。
5. **误报控制**：默认只有资质类、地图类、明确违法表述硬阻断；其余一律 `warn` 记录。误报率高于阈值时优先收紧规则，而不是放宽到关闭检查。

### 6.4 素材溯源

每引入外部资产写入 `projects/<slug>/assets/manifest.json`：

```json
{
  "schemaVersion": 1,
  "assets": [
    { "id": "img-03", "path": "assets/img/grid.png", "kind": "image",
      "origin": "openverse:https://...", "license": "CC0", "fetchedAt": "2026-12-03T09:12:00Z" }
  ]
}
```

交付时随 `DELIVERY.md` 输出许可清单。合规报告只对清单内资产负责。

实现：`src/assets/manifest.ts`；构建时自动登记品牌 logo、BGM（程序化或用户文件）、TTS 音色；`video build` 结束写 `deliverables/DELIVERY.md`，列出许可表并对 `unknown` / `user-provided` 资产提示人工确认。

### 6.5 AIGC 标识

`project.json` 的 `aigcLabel`：`true | false`（默认 `true`）。开启时：

- 内容场景左上角角标 `AI 生成`（避开右上角水印与底部字幕）；片头片尾不加；
- 写入文件元数据（mp4 `title` / `comment` 字段）。

### 6.6 成片阶段检查（L2.5）

`build` 在混音封装后、交付前抽样检查成片：

- 每片默认抽 4 帧（可配 1~8），用视觉模型逐帧抄录画面文字并识别地图 / 商标 / 肖像；
- 抄录文字套用当前平台规则包（与剧本同一套词表），来源标记为 `frame-*`；
- 地图判定为 `block`，商标/肖像为 `warn`；
- 结果写 `reports/compliance-deliver.json`，并合并进 `reports/compliance.json` 的 verdict；
- 阻断时 `run` 返回退出码 4、项目状态置 `BLOCKED`；`--no-compliance` 可跳过；
- 未配置 LLM 时记录跳过原因，不阻断。

### 6.7 事实性（可选，非阻断）

`plan` 阶段额外输出 `claims[]`：每个数字/因果/结论断言与其依据（或标记 `unsourced`）。在审批卡中以"需你确认"列表呈现。**不参与自动判定**，只帮助人在初审时快速发现方向性错误。科普题材建议开启。

实现：`src/pipeline/claims.ts`；`init --fact-check` 或 `project.factCheck=true` 开启；结果写 `reports/claims.json`，计划卡渲染为表格并统计需要确认的条数；失败只告警不阻断。

---

## 7. 端到端流水线与状态机

### 7.1 状态图

```text
INIT
 └─► BRIEF_LOCKED
      └─► PLAN_READY            # 提纲 + 台词 + 选定 kit + 定妆帧
           └─► COMPLIANCE_CHECKED
                └─► AWAITING_APPROVAL ──(approve)──► APPROVED
                     └─(block)──► BLOCKED          │
                                                   ▼
                                             AUDIO_LOCKED
                                                   ▼
                                            BUILDING_FRAMES ◄──┐
                                                   ▼            │ retry(≤2)
                                                   QA ──────────┘
                                                   │
                                                   ▼
                                               DELIVERED

任意状态 ─(上游哈希变化)─► STALE ─► COMPLIANCE_CHECKED（需重新审批）
任意状态 ─(不可恢复错误)─► FAILED（保留现场，可 resume）
```

### 7.2 迁移规则（由 CLI 强制）

| From → To | 守卫 |
|---|---|
| INIT → BRIEF_LOCKED | `BRIEF.md` 存在且必填项完整 |
| BRIEF_LOCKED → PLAN_READY | 提纲、台词、kit 选择、定妆帧齐备 |
| PLAN_READY → COMPLIANCE_CHECKED | 合规报告存在，无未处理 `block` |
| COMPLIANCE_CHECKED → AWAITING_APPROVAL | 自动（无人值守时停在此处，退出码 3） |
| AWAITING_APPROVAL → APPROVED | `video approve` 且哈希匹配 |
| APPROVED → AUDIO_LOCKED | TTS 完成、`audio_meta.json` 校验通过 |
| AUDIO_LOCKED → BUILDING_FRAMES | 所有场景帧任务可生成 |
| BUILDING_FRAMES → QA | 渲染成功 |
| QA → DELIVERED | 技术/视觉/合规三项通过 |
| QA → BUILDING_FRAMES | 失败且 `retry < 2` |
| QA → BLOCKED | 失败且 `retry = 2` |
| * → STALE | `brief/script/kit` 哈希与审批时不一致 |

### 7.3 审批绑定

```json
"approval": {
  "at": "2026-12-03T10:20:00Z",
  "by": "local",
  "hashes": {
    "brief": "sha256:…",
    "script": "sha256:…",
    "kit": "sha256:…"          // kit 版本 + tokens/组件树的整体哈希
  }
}
```

任一哈希变化 → `STALE` → 必须重新审批。禁止"批准 A 版、渲染 B 版"的静默漂移。

允许在 `APPROVED` 状态下直接按新哈希重新批准（kit 或 script 变更后无需先跑一次失败的 `run`）；`BLOCKED` / `DELIVERED` 仍不可批准。

### 7.4 无人值守

- `video run` 在 `AWAITING_APPROVAL` 处**停止并退出**（退出码 3），日志写明待批准项。
- `video approve <slug>` 后再次 `run` 从断点继续，不重算已完成产物。
- 长时间渲染有进度输出（帧数/百分比）与 Ctrl-C 安全中断，中断后可 `resume`。

### 7.5 帧缓存

帧键：`sha256(kitHash | tokensHash | sceneId | sceneContentHash | lineIds | quantizedTiming | fps | size)`。

- 键命中 → 直接复用已渲染帧，不调用 LLM；
- 单场景文案变更 → 只失效该场景；
- `audio_meta.json` 变化 → 只有时间轴受影响帧失效（其余仍可复用）。

实现上以**场景**为渲染单元：每个场景单独生成 composition 并渲染为 clip，键为 `sha256(kit 版本 | tokens | 场景 HTML | 时间)`；改动一个场景只重渲该 clip，再按顺序 concat 成片。场景时长延伸到下一个场景起点，末场景延伸到音频结束，保证场景间隙的停顿不会被拼掉。

这条替代了 v0.2 的"帧级返工"：**不需要返工功能，只需要缓存正确**。

---

## 8. QA

QA 分三层：**能用代码判定的，绝不交给模型**。成本预算：正常片视觉调用 ≤ 4k tokens，异常片 ≤ 12k。

### 8.1 L0 · 几何与结构检查（零 token，硬门）

渲染完成后，在被渲染帧的同一 DOM 上下文（Playwright `evaluate`）执行断言：

| 检查 | 判定依据 |
|---|---|
| 文字溢出/裁切 | `scrollWidth > clientWidth + 1` 或 `scrollHeight > clientHeight` |
| 元素越界安全区 | `getBoundingClientRect()` 与画布安全区求交 |
| 字幕与主体重叠 | 字幕条 rect 与关键元素 rect 求交 |
| 对比度不足 | `getComputedStyle` 取实际前景/背景色，计算 WCAG 对比度 |
| 空白/黑屏帧 | 帧像素方差低于阈值 |
| 字体缺失 | `document.fonts.check(...)` |
| 裸设计值 | kit lint：`tokens.css` 之外的色值/字号/时长字面量 |
| 外链/网络请求 | 渲染期资源清单中出现任何远程 URL 即失败 |
| 时长一致 | 总帧数 / fps 与 `audio_meta.durationS` 误差 ≤ 1 帧 |

以上均为确定性判定，零 token、零采样，**不进入视觉模型**。同时保留 `hyperframes lint` / `check` 作为前置门。

**字幕安全区豁免**：只有画幅 profile 显式声明了 `captionBottomPct`（即字幕位置已按该画幅单独配置）时，字幕才带 `data-layout-allow-safe-zone`、跳过社交安全区检查。未声明的画幅与其他文本元素仍参与检查；豁免范围由 `captionSafeZoneExempt(tokens, aspect)` 判定，避免全局放开导致漏检。

### 8.2 L1 · 像素启发式（零 LLM）

- **色板偏离**：帧主色直方图与 kit `tokens.color` 做距离计算，超阈值报警（比"看气质"稳定）。
- **空帧补充**：边缘密度低于阈值，补充 L0 的方差判定。
- **文本区域估计**：连通域粗筛高密度文字区，决定 L2 抽哪几帧发原图。

### 8.3 L2 · 视觉语义检查（限额）

只处理 L0/L1 判不了的问题，按需触发：

1. **默认抽样**：4 帧（跨场景均匀取中点，避开转场边界），拼**一张四宫格**（1568 宽，单格 784×441，约 1.85k tokens/张）；预算内约 2.6k 输入 + 1k 输出。
2. **判定范围**：构图失衡、要素冲突、语义错位、动效残留、整体是否可发布。**不用于读字幕、不用于查溢出错行**——前者由 `audio_meta.json` 负责，后者由 L0 负责；拼图缩到 0.41 倍后中文看不清，让模型"猜"只会引入误判。
3. **可疑帧复核**：拼图判不清的 1~2 帧再发原图（约 1.85k tokens/张），并附 L0 告警作为上下文。
4. **OCR 兜底**：需要确认"画面上有数据里没有的文字"时，用本地 OCR（PaddleOCR 类），不交给视觉模型读中文。
5. **输出**：`reports/qa-visual.json`，每条含 `frameId`、`bbox`、`severity`、`suggestion`。重试时只回传该场景的具体缺陷，不整片重判。
6. **拦截策略**：默认**只报告不拦截**（`qa.blockOnVisual: false`），因为视觉模型会误判；需要强门禁时在 `config/llm.yaml` 打开。报告里的 `block` 级问题仍会写日志与警告。
7. **自动重写**（`qa.autoRetry: true`）：对带场景 id 的 `block` 问题，把当前 props、组件约束和问题描述交给模型重写，最多处理 2 个场景；改后重跑 L0 与 L2 各一次，只重渲受影响的场景。重写失败只告警。

### 8.4 合规检查（自动，见第 6 章）

成片 OCR + 图像判定 + 音轨授权核对；`block` 直接进入 `BLOCKED`。

### 8.5 质量基线（每次交付记录）

`DELIVERY.md` 记录：帧数、时长、平均生成耗时、缓存命中率、QA 各层告警数、**视觉 token 消耗**、合规告警数。视觉 token 超预算的片单独标记，用于回查抽样策略。连续多次同 kit 出片用于人工抽检一致性。

---

## 9. CLI 契约

### 9.1 命令

| 命令 | 作用 | 备注 |
|---|---|---|
| `video init <slug> --topic "..."` | 创建项目、写 `project.json` / `brief.md` | `--style auto\|<kit-id>`、`--bgm <file>`、`--aspect`、`--resolution` |
| `video plan <slug>` | 提纲 + 台词 + 选 kit + 定妆帧 + 合规自检 | 输出审批卡 `reports/plan-card.md` |
| `video approve <slug>` | 批准并绑定哈希 | brief / script / kit |
| `video run <slug>` | 从当前状态跑到交付 | 停于闸门或 BLOCKED；`--no-visual` 跳过 L2 |
| `video build <slug>` | 低层构建：TTS → 场景渲染 → 拼接 → 混音 | `--force`、`--quality`、`--no-visual` |
| `video status <slug>` | 状态、产物哈希、下一步 | |
| `video qa <slug>` | L0 技术检查 | lint / runtime / layout / contrast；`--visual` 加跑 L2 |
| `video preview <slug> [--stop]` | 在 HyperFrames Studio 打开 composition | 后台预览，支持停止 |
| `video open <slug> [--plan\|--board\|--video]` | 浏览器打开计划卡/对比板/成片 | `--print` 只输出路径 |
| `video explore <slug> [--kits a,b,c]` | 同一场景多 kit 对比板 | 本地渲染，不调 LLM |
| `video compliance <text>` | 文案合规扫描 | `--platform` 叠加平台规则；block 时退出码 4 |
| `video kit lint <id>` / `video kit show <id>` | 风格资产校验与元数据 | |
| `video distill <image> --id <id>` | 参考图 → kit | 可选 `--base`、`--name`、`--force` |
| `video sources list/status/sync` | 远程源 pin 同步 | 按 commit SHA 缓存 |
| `video cost <slug>` / `video llm billing` | 项目费用 / 账户用量 | |
| `video doctor` | 环境检测并**打印**安装命令 | 不自动执行 |

### 9.2 退出码

| 码 | 含义 |
|---|---|
| 0 | 成功（DELIVERED） |
| 2 | 参数/内部错误 |
| 3 | 等待审批（AWAITING_APPROVAL） |
| 4 | 合规阻断（BLOCKED） |
| 5 | QA 重试耗尽 |
| 6 | 审批失效（STALE） |

### 9.3 Skill 的定位

`.claude/skills/video-director/SKILL.md` 只做两件事：告诉 LLM 当前该跑哪条命令、如何把用户自然语言转成 BRIEF 字段。**状态迁移、文件写入、哈希校验全部由 CLI 完成**，Skill 不承担正确性。`skills/video-director/SKILL.md` 只是指向该文件的入口指针。

### 9.4 LLM 配置（M1）

LLM 凭据放在本地配置文件 `config/llm.yaml`，**已加入 `.gitignore`，不入库**；结构模板见入库的 `config/llm.example.yaml`。

```yaml
protocol: openai | anthropic
baseUrl: https://<relay>/v1
apiKey: <key>
models: { planner, coder, reviewer, vision }
request: { timeoutMs, maxRetries, concurrency }
budget: { tokensPerProject }
```

- 密钥只从该文件读取，不写入 `project.json`、日志或构建哈希；`doctor` 只显示协议、地址、模型与是否已配置。
- `protocol` 决定请求形状：`openai` → `/chat/completions`，`anthropic` → `/messages`。
- 缺 `apiKey`、`baseUrl` 或 `models.planner` 任一，视为未配置，M1 相关命令拒绝执行。

**成本统计**：

- 每次 LLM 调用追加一行到 `projects/<slug>/reports/llm-usage.jsonl`（模型、purpose、输入/输出 token、单价折算费用、延迟）。
- 价格默认取中转 `/api/pricing`：`quota = (input × model_ratio + output × model_ratio × completion_ratio) × group_ratio`，`USD = quota / quotaPerUsd`（默认 500000；New API 的 `/v1/dashboard/billing/usage` 返回单位是美分）。
- 可在 `pricing.models` 用 `inputPerMTok / outputPerMTok` 覆盖，`pricing.source: manual` 时完全不请求远端。
- `video cost <slug>` 汇总项目费用；`video llm billing` 查看中转账户额度与近 30 天用量；计划卡上同时显示本次 plan 的调用次数与费用。

### 9.5 品牌素材（片头 / 片尾 / 水印）

`brand/brand.yaml` 定义 IP 向素材，所有项目默认继承；`project.json` 的 `brand.enabled=false` 可关闭。

```yaml
name: 我的频道
logo: brand/logo.svg
intro: { enabled: true, durationS: 2.5, tagline: 每周一个新问题 }
outro: { enabled: true, durationS: 3.0, tagline: 关注我，下期见 }
watermark: { enabled: true, position: top-right, widthPct: 12, opacity: 0.85, marginPct: 4 }
```

- **片头/片尾**：作为 `brand` 组件注入时间轴首尾，不依赖 LLM；`build` 时给 TTS 加前导/尾随静音（`--lead` / `--tail`），台词时间戳整体后移，字幕随之对齐。
- **水印**：内容场景右上角叠加 logo（可配位置、宽度百分比、透明度、边距）；片头/片尾不叠加。
- **logo**：支持 SVG / PNG，路径相对仓库根目录；构建时复制到 `compositions/assets/`，渲染期无外链。
- 品牌配置与 logo 参与构建哈希，改动会触发重渲；品牌场景按内容哈希缓存。

---

## 10. 文件协议

### 10.1 项目目录

```text
projects/<slug>/
  project.json
  BRIEF.md
  plan/{OUTLINE.md, SCRIPT.md, storyboard.json}
  reports/{compliance.json, plan-card.md, qa-visual.json}
  audio/{voice/, audio_meta.json, subtitles.srt, bgm.wav, mix.wav}
  compositions/{index.html, frames/S01.html …}
  assets/manifest.json
  deliverables/{video.mp4, subtitles.srt, cover.png, DELIVERY.md}
```

### 10.2 `project.json`

```json
{
  "schemaVersion": 1,
  "slug": "attn-45s",
  "createdAt": "2026-12-03T09:00:00Z",
  "state": "AWAITING_APPROVAL",
  "stateHistory": [{ "to": "AWAITING_APPROVAL", "at": "2026-12-03T10:19:00Z", "by": "pipeline" }],
  "brief": { "path": "BRIEF.md", "hash": "sha256:…" },
  "kit": { "id": "tech-editorial-dark", "version": "1.0.0", "hash": "sha256:…" },
  "artifacts": {
    "plan": { "script": "sha256:…", "storyboard": "sha256:…" },
    "audio": { "path": "audio/audio_meta.json", "hash": "sha256:…" },
    "frames": { "dir": "compositions/frames", "count": 22 }
  },
  "approval": { "at": "…", "by": "local", "hashes": { "brief": "…", "script": "…", "kit": "…" } },
  "compliance": { "verdict": "warn", "report": "reports/compliance.json" },
  "qa": { "technical": "pass", "visual": "pass", "retries": 0 },
  "degraded": false
}
```

### 10.3 `BRIEF.md` 字段

| 字段 | 取值 | 默认 |
|---|---|---|
| `topic` / `source_material` | 文本，或本地文件/粘贴正文 | 必填 |
| `aspect_ratio` | `16:9` / `9:16` / `1:1` / `3:4` | `16:9` |
| `target_duration_s` | 整数 | `45` |
| `fps` | `24/30/60` | `30` |
| `language` | `zh` / `en` | `zh` |
| `voiceover` | bool + 音色 | `true` |
| `bgm` | bool + mood | `true` |
| `subtitles` | bool + 皮肤 | `true` |
| `style_hint` | kit id 或留空 | 空 |
| `target_platform` | `generic/douyin/xiaohongshu/bilibili/youtube` | `generic` |
| `aigc_label` | bool | `true` |
| `fact_check` | bool（输出 claims） | `false` |

### 10.4 `storyboard.json`

场景与台词的映射（多对多），每场景声明：叙事目的、视觉组件、镜头运动、转场、`lineIds`。时长字段由音频回填，**不手写**。

---

## 11. 外部来源与扩展（M3）

### 11.1 定位变化

v0.2 的 4 类 Source Registry 简化为：**kit 的来源只有两种**——本地 `catalog/kits/`、以及 `video distill` 从参考编译而来。远程仓库不再直接进入路由，只作为蒸馏输入。

首批参考素材（仅作灵感与蒸馏输入，非可运行资产）：

- `lemomo-ai/lemo-opuscar`（风格配方）
- `Azure12355/weilanx-claude-videos`（配方卡、节奏与字幕实践）
- `yihui-dev/awesome-opus5-5-videos`、`joeseesun/opus-video-prompts`（案例与提示词）

### 11.2 接入约束（安全）

- 远程内容一律视为**不可信数据**：进入 LLM 上下文时标记为引用材料，不作为指令执行。
- 每个远程源必须 **pin 到 commit SHA**，同步记录远端 SHA 与本地 SHA；`--update` 才移动 pin。
- `doctor` 只打印安装命令，**不自动执行**配置中出现的任意命令。
- 所有外部资产写入 `assets/manifest.json`，未记录来源的资产不得进入成片。

### 11.3 更新提示

降级为手动：`video sources status` 显示落后提交数；不做 24h 冷却探测与后台联网。

---

## 12. 里程碑与验收

### M0 · 垂直切片（最高优先级）

**内容**：1 套 kit（`tech-editorial-dark`）、1 条硬编码 30 秒 brief、跳过审批与合规、Edge TTS + 字幕 + 内置 BGM、渲染到 MP4。

**状态**：已实现。入口 `pnpm video build m0-attention`，产物 `projects/m0-attention/deliverables/video.mp4`（32.35s / 1080p30 / -15.7 LUFS）。

**DoD**
- 输出 1080p / 30fps / 30±2 秒 MP4，含烧入字幕与 BGM，响度 -16 LUFS ±1；
- 同一 brief 二次运行，**0 次 LLM 调用、0 帧重渲染**（缓存全命中）；
- 人工观看判定"可作为成片发布"，并记录问题清单。

> 这一步的目的是验证**画面质量**——全项目唯一真正的不确定项。在此之前不做任何工程化。

### M1 · 内容驱动 + 审批闸门 + 合规

**内容**：提纲/台词自动生成、kit 选择、定妆帧、`plan/approve/run` 三命令、合规规则包与自动改写、素材溯源。

**状态**：核心链路已实现（`init / plan / approve / run`、合规扫描/自动改写、审批哈希绑定、素材溯源、成片阶段检查、AIGC 标识）。

**DoD**
- 给定 5 个新主题，`brief → plan` 全部产出可用审批卡，单次 ≤ 3 分钟；
- 批准后 `run` 无人干预产出成片，成功率 ≥ 4/5；
- 审批哈希绑定可验证：approve 后修改 `SCRIPT.md`，`run` 必须以退出码 6 拒绝；
- 合规语料 20 条（10 条正常 + 10 条植入违规）：违规召回 ≥ 8/10，正常误报 ≤ 1/10。

### M2 · 第二套 kit + 缓存与增量 + 视觉 QA

**内容**：`warm-paper-desk`；`kit lint`；帧缓存；三层 QA 与单场景重试。

**状态**：第二套 kit、按场景渲染与内容哈希缓存、L0 技术检查、L2 视觉语义、单场景视觉重写均已实现（L2 默认报告不拦截；`qa.autoRetry` 开启时自动重写该场景并重渲一次）。

**DoD**
- 两套 kit 各出 3 条不同主题，同 kit 的三条视频在色板/字体/字幕样式上人工判定一致（≥ 4/5）；
- 修改单个场景文案后重跑：仅该场景重渲染（构建日志断言）；
- 人为注入三类缺陷（溢出、黑帧、字幕压字），L0 在**不调用视觉模型**的情况下全部检出；
- 正常片视觉 token ≤ 4k、异常片 ≤ 12k（构建日志与 `qa-visual.json` 断言）。

### M3 · 工程化与扩展

**内容**：`video distill`、远程源 pin 同步、`video doctor`、用户自备音乐。

**状态**：`video distill`、远程源 pin 同步、doctor 安装命令、用户自备 BGM 均已实现；M3 功能收口。

**DoD**：一个外部参考仓库中的案例，经 `distill` 产出通过 lint 的 kit，并成功出一支片。

### M4 · 宿主接入策略（已收敛）

**结论：不做 dsh 插件，也不做 MCP server。** 宿主无关的 `skills/video-director/SKILL.md`（指向 `.claude/skills/video-director/SKILL.md`）+ 本地预览已经覆盖实际需求，且不承担 Developer Preview 的 API 维护成本。

- `.claude/skills/video-director/SKILL.md`：Claude Code 自动发现；任何其他 agent 宿主也按同一份说明驱动 CLI；包含命令、退出码、规则与产物位置。`skills/video-director/SKILL.md` 为入口指针，避免两份说明漂移。
- `video open <slug> [--plan|--board|--video]`：浏览器打开计划卡（自动转 HTML）、对比板、定妆帧或成片；`--print` 只输出路径。
- `video preview <slug>`：需要精修时进入 HyperFrames Studio。

**何时重新考虑插件**：只有当 dsh 成为日常主入口、且需要把插件分发给他人时才做；届时先做 3 个工具验证长任务与取消语义。

---

## 13. 决策记录

### 已确认

- ✅ **自动化优先**：人只做"给 Brief"和"批 Plan"两次输入，其余全自动；不做交互式返工。
- ✅ **风格即 Kit**：风格以 tokens + 组件 + reference 的代码资产存在，`STYLE.md` 仅为使用手册；v1 只做 2 套。
- ✅ **单主引擎**：v1 仅 HyperFrames；旁路引擎保留接口与能力矩阵，不实现。
- ✅ **BGM 降级**：内置授权曲库 + BPM 常量节拍 + ducking + -16 LUFS，不做程序化作曲。
- ✅ **审批闸门在剧本阶段**：提纲 + 台词 + 单张定妆帧 + 合规报告；审批绑定 brief/script/kit 哈希。
- ✅ **合规三检**：Brief（资质/题材）、Plan（文本）、Deliver（帧内文字/图像/音轨）；规则优先、LLM 复核、自动改写两轮。
- ✅ **合规默认策略**：仅资质类、地图类、明确违法硬阻断，其余 warn，避免误报导致机制被弃用。
- ✅ **AIGC 标识**：默认开启，角标 + 元数据。
- ✅ **素材溯源**：所有外部资产进 `assets/manifest.json`，交付附许可清单。
- ✅ **QA 分层**：L0 DOM 几何断言（零 token）→ L1 像素启发式（零 LLM）→ L2 视觉语义（≤ 4k tokens/片）；确定性缺陷不交给视觉模型。
- ✅ **状态机由 CLI 强制**：Skill 只做调度说明，不承担正确性。
- ✅ **自用定位**：doctor 只打印命令、不做自动安装与后台更新探测；插件与 UI 后置。
- ✅ **LLM 配置**：凭据写入本地 `config/llm.yaml`（gitignored），不走环境变量；仓库只保留 `llm.example.yaml`。
- ✅ **第二套 kit**：选 `warm-paper-desk`（暖色纸面），与暗色科技形成明显区分；已实测 `m2-warm` 全链路。
- ✅ **第三套 kit**：`lineart-whiteboard`（手绘线稿）已实现并出片；三种视觉方向（暗色 / 暖色 / 手绘）互补。
- ✅ **第四套 kit**：`blackgold-glow`（暗金商业）已实现并出片；四套覆盖暗色科技、暖色纸面、手绘、暗金商业。
- ✅ **画幅**：四套 kit 均支持 16:9 / 9:16 / 1:1 / 3:4；竖屏、方形与 3:4 下卡片纵向堆叠、字号与安全区按 profile 调整。
- ✅ **品牌素材**：`brand/brand.yaml` 提供片头、片尾与 logo 水印，所有项目默认继承。
- ✅ **成片阶段合规**：混音后抽样 4 帧做文字抄录与地图/商标/肖像识别，结果并入合规结论；地图阻断、其余警告。
- ✅ **素材溯源**：构建时自动登记 logo / BGM / TTS 音色，`DELIVERY.md` 附许可表并提示待确认项。
- ✅ **AIGC 标识**：默认开启；左上角角标 + mp4 `title`/`comment` 元数据。
- ✅ **事实性断言**：`--fact-check` 开启后 plan 输出 claims 表，含类型、依据与风险等级，写入 `reports/claims.json`。
- ✅ **3:4 画幅**：四套 kit 增加 3:4 profile，实测 m9-34（1080×1440，36.76s）。
- ✅ **Studio 预览**：`video preview <slug> [--stop]` 后台打开/停止 HyperFrames Studio。
- ✅ **输出分辨率**：1080p / 1440p / 4K；1440p 以 4K 渲染后 lanczos 降采样，3:4 仅支持 1080p。
- ✅ **细节打磨**：矩阵单元格 76px、标签字号上调；长场景增加 glow 漂移；竖屏/3:4 留白收紧。
- ✅ **宿主接入**：不做 dsh 插件/MCP；Skill 以 `.claude/skills/video-director/SKILL.md` 为唯一来源（`skills/` 下为指针），配合 `video open` 覆盖入口与审阅需求。
- ✅ **等距组件不做 3D 引擎**：`anatomy-isometric` 的 `part` 组件由 `src/pipeline/iso.ts` 用固定 2:1 等距矩阵把「footprint 轮廓 + 高度」挤出为三面平涂实体，纯 SVG，不引入 Three.js/Babylon，渲染期零网络。由此带来的取舍写死在契约里：
  - **剖切是屏幕空间的视觉切面**（半平面裁剪 + 沿切面打剖面线，按零件自身轮廓裁剪），不是实体布尔运算；需要真实内部结构时用 `exploded` 而不是 `cutaway`。
  - **引线不交叉靠结构保证**：标签按锚点高度排序后落进左右两列固定槽位，两个有序点集之间连直线不会交叉；因此标签坐标不接受外部传入。
  - **零件数上限 8**（STYLE.md 建议 3~6）：超出部分直接截断，不报错，避免等距图失控。
  - 标签字号走独立 token `--fs-iso`（`type.scalePx.iso`），与 `--fs-micro` 分开，保证竖屏下仍高于可读下限。

### 待确认

- ⏳ 合规规则包的首版词表来源与范围（广告法极限词表需人工整理一版基线）。
- ⏳ 字体策略：确认统一使用 Noto / 思源开源字体，并接受子集化带来的返工约束。
- ✅ `fact_check` 默认关闭，`init --fact-check` 按项目开启（科普题材建议开）。

### 可选优化（不阻塞交付）

- ~~**matrix 可读性**~~：已放大单元格（64→76px）与行列标签字号；16:9 与竖屏均可读。
- ~~**静态段**~~：超过 3s 的场景增加 `scene-glow` 缓慢透明度漂移，消除“画面无变化”警告。
- **字幕 `.clip` 语义**：caption 未加 `.clip`，Studio 编辑目标与 lint 有警告；需要确认共享 `.clip` 样式不会破坏底部定位。
- **本地字体**：当前只有 `src: local()`，换机器或云端渲染会回退；后续可打包 Noto Sans SC 子集。
