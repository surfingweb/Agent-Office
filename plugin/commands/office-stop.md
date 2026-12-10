---
description: Stop the 3D Agent Office server
argument-hint: "[--all]"
allowed-tools: Bash(node:*)
---
Stop this project's office. If the user's arguments ($ARGUMENTS) contain `--all`, stop the
offices of every project instead.

Run exactly one of these commands and relay its output in one line:

```
node "${CLAUDE_PLUGIN_ROOT}/office/ctl.mjs" stop
node "${CLAUDE_PLUGIN_ROOT}/office/ctl.mjs" stop --all
```
