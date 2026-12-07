---
name: video-director
description: 此文件仅是入口指针。实际的视频导演 Skill 位于 .claude/skills/video-director/SKILL.md。
---

# video-director（指针）

本仓库的 `video-director` Skill 以 `.claude/skills/video-director/SKILL.md` 为唯一来源
（Claude Code 会从该路径自动发现）。

其他宿主（Cursor / dsh / 自建 agent）请直接读取该文件，按其中的命令与规则驱动 CLI：

```bash
pnpm video doctor
pnpm video init <slug> --topic "..." --duration 30
pnpm video plan <slug>
pnpm video approve <slug>
pnpm video run <slug>
```

不要在这个文件里维护第二份说明，避免与 `.claude/skills/video-director/SKILL.md` 漂移。
