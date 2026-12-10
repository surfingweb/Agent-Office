---
description: Build the premium 3D Agent Office from the user's own Synty POLYGON Office pack (zip or folder; found in Downloads/Desktop/Documents when no path is given), then open it
argument-hint: "[pack zip or folder] [--mixamo <folder>] [--blender <path>]"
allowed-tools: Bash(node:*)
---
Build the premium Agent Office from the user's own copy of the Synty POLYGON Office asset pack. Arguments: $ARGUMENTS

If the user said where the pack, the Mixamo clips or Blender are, pass them: the pack zip or folder first, then `--mixamo <folder>`, then `--blender <path>` (on a Mac, `Blender.app` itself is fine).
Otherwise run it with no arguments: it searches Downloads, Desktop and Documents itself.

Put **each path in its own double quotes**, so paths with spaces or apostrophes work (escape a `"` or `$` inside a path with `\`). Keep the `--` options outside the quotes. For example, for the arguments `~/Downloads/POLYGON Office.zip --mixamo ~/Downloads/my clips`, run:

```
node "${CLAUDE_PLUGIN_ROOT}/premium/build.mjs" "~/Downloads/POLYGON Office.zip" --mixamo "~/Downloads/my clips"
```

(A quoted `~/` is fine: the script expands it itself.) With no arguments, run exactly this:

```
node "${CLAUDE_PLUGIN_ROOT}/premium/build.mjs"
```

It takes about a minute or two; Blender converts the pack on this computer.

Then:
- If it ended with "Premium office built": run `node "${CLAUDE_PLUGIN_ROOT}/office/ctl.mjs" start --open` and tell the user in two short lines that the premium office is open, and that `/agent-office:setup` gives their project a team if it has none.
- If it printed ✖ lines: tell the user what failed and the fix from the → line (for example: install Blender 4.2 or newer from blender.org, or give the pack's path). A failed build never touches the office that was built before, so an earlier premium office still works.
- If it printed "Skipped … macOS did not allow reading it": mention that the pack may be in that folder and the user can give its path instead.
- If it printed that no Mixamo clips were found: mention in one line that people use simple poses until they add the free Mixamo clips it listed (PREMIUM.md in the plugin's GitHub repository shows the download settings).

The pack's files never leave the user's computer: do not copy, upload or commit them.
