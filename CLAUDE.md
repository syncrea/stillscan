@AGENTS.md

## Claude Code specifics

- The `release` skill in `.claude/skills/` holds the playbook for publishing.
- `.claude/settings.json` formats every edited file with Prettier
  automatically (PostToolUse hook), and asks before editing
  `docs/typescript.md` or releasing.
