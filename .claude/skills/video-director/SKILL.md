---
name: video-director
description: 用 video-director-studio 的 CLI 制作短视频：init 立项、plan 生成提纲/台词/定妆帧/合规自检、approve 审批、run 出片。当用户要求"做一条视频 / 规划视频 / 改台词后重出"时使用。
---

# video-director

这个仓库是 `video-director-studio`：一条本地、确定性的短视频生产流水线。
**唯一入口是 CLI**（`pnpm video ...`），不依赖任何 Agent 宿主的插件。
你的职责是把用户意图翻译成命令，并解释每一步的产出；不要自己实现渲染逻辑。

## 先确认环境

```bash
pnpm video doctor
```

必需：Node ≥ 22、ffmpeg/ffprobe、python + edge-tts、Chrome、`node_modules`（`pnpm install`）。
LLM 凭据在 `config/llm.yaml`（本地文件，不入库）。

## 标准流程

```bash
# 1) 立项。--style auto 会按关键词自动选 kit；也可指定 kit id
pnpm video init <slug> --topic "一句话主题" --duration 30 \
  --aspect 16:9|9:16|1:1|3:4 --resolution 1080p|1440p|4k \
  [--style auto|<kit-id>] [--platform douyin|xiaohongshu|bilibili] [--fact-check] [--bgm 路径]

# 2) 生成方案：提纲、台词、分镜、定妆帧、合规扫描（可能自动改写违规台词）
pnpm video plan <slug>
# 产出 reports/plan-card.md（含台词表、合规提示、事实性断言、费用）与 boards/keyframe-01.png

# 3) 把计划卡交给用户确认。确认后：
pnpm video approve <slug>

# 4) 无人值守出片。会在审批闸门处停止（退出码 3），或合规阻断（4）
pnpm video run <slug>
```

`run` 会依次做：TTS 与字幕 → 按场景渲染（内容哈希缓存）→ 拼接 → BGM 混音 → 成片文字/图像合规 → 写 `DELIVERABLES/DELIVERY.md`。

## 常用辅助命令

```bash
pnpm video status <slug>                 # 状态、产物哈希、时长
pnpm video qa <slug> [--visual]          # L0 技术检查；--visual 加跑视觉语义
pnpm video open <slug> [--plan|--board|--video]
pnpm video preview <slug> [--stop]       # HyperFrames Studio
pnpm video explore <slug> [--kits a,b,c] # 同一场景多 kit 对比板
pnpm video cost <slug>                   # 本项目 LLM 费用
pnpm video compliance "文案" --platform douyin
pnpm video kit lint <kit-id>
pnpm video distill <图片> --id <new-kit> [--base kit-id]
pnpm video sources sync [id]
```

## 退出码

| 码 | 含义 | 你该做什么 |
|---|---|---|
| 0 | 成功 | 汇报产物路径与时长 |
| 2 | 参数/内部错误 | 读报错，修正命令 |
| 3 | 等待审批 | 请用户看计划卡，再 `approve` |
| 4 | 合规阻断 | 展示命中项，改台词后重新 `plan` |
| 5 | QA 重试耗尽 | 看 `reports/qa-technical.json` / `qa-visual.json` |
| 6 | 审批失效 | 重新 `approve` |

## 规则

- **不要手改** `project.json`、`script.json`、`storyboard.json` 来绕过流程；要改内容就改 `brief.md` 后重新 `plan`，或明确告诉用户你在改哪一项。
- 审批绑定 `brief.md` / `script.json` / kit 的哈希；任何改动都会让 `run` 返回 6。
- `plan` 之后先读 `reports/plan-card.md`，把时长、场景数、合规告警转述给用户；有 `block` 时不要尝试 `approve`。
- 想省钱或快速迭代时用 `--no-visual`（跳过 L2 视觉检查）和 `--no-compliance`（跳成片检查）；不要让它们成为默认。
- 具体风格细节看 `catalog/kits/<id>/STYLE.md`，不要凭空编造组件字段；组件约束在 `components/schema.json`。
- 品牌片头/片尾、水印在 `brand/brand.yaml`；logo 支持 SVG/PNG，路径相对仓库根目录。

## 产物

```
projects/<slug>/
  brief.md
  reports/plan-card.md        # 给人看的计划卡
  boards/keyframe-01.png      # 定妆帧
  deliverables/video.mp4      # 成片
  deliverables/DELIVERY.md    # 参数、时长、许可、AIGC
  reports/compliance.json     # 合规结论
  reports/qa-*.json           # QA
```
