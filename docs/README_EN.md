# Antigravity Context HUD

[日本語](../README.md)

A mod for Antigravity 2.x that displays the current conversation's context window usage, prompt cache efficiency, and recent step history at the bottom of the left sidebar (above the Settings button).
It reads local `transcript.jsonl` logs and local RPC metadata directly, consuming zero model quota.

- Download: [antigravity-context-hud-main.zip](https://github.com/Feldschlacht/antigravity-context-hud/archive/refs/heads/main.zip)

| Expanded | Collapsed |
| :---: | :---: |
| ![Expanded](images/preview.png) | ![Collapsed](images/collapsed.png) |

## Features
- **Collapsed View**:
  - Shows context usage (%), elapsed time since the last response (highlighted in yellow at 5+ minutes), and a progress bar with 200k / 350k token ticks. Also displays a compaction count badge if automatic compaction has occurred.
  - Displays a row of cache-hit dots below the progress bar for each step in the latest turn (left to right from first to latest step; green: 80%+, yellow: 50-79%, orange: <50%). Hover over any dot to inspect that step's details.
  - Hover over the card to inspect token counts, cache hit rates (first step / turn / cumulative), and short model name.
  - Click to expand the detail panel.
- **Expanded View**:
  - **Usage (%) + Progress Bar**: Calculates usage from actual input tokens (`input_tokens + cache_read_tokens`) up to 1 decimal place (omits `.0` for whole numbers).
  - **Copy Button**: Copies a summary of the current context state to the clipboard.
  - **Cache Efficiency Row**: Displays the latest cache hit rate, cumulative cache hit rate, and elapsed time since the last response.
  - **Context Breakdown Bar**: Shows a 4-category stacked bar (`System` / `Rules & Skills` / `Tools & MCP` / `Conversation`). Hover over each segment to inspect details.
  - **Compaction History**: Displayed when 1 or more automatic compactions (`CHECKPOINT`) have occurred.
  - **Recent Steps List**: Lists up to 30 recent response steps grouped by turn in descending order, placing each turn's start time and elapsed gap from the previous turn (highlighted in yellow at 5+ minutes) at the bottom of its group. Each row includes a two-color bar showing cached (green) and uncached (orange) tokens.
  - Automatically hides when no conversation ID is active (such as on a new chat screen).
- **Bilingual UI**:
  - Automatically switches between Japanese and English based on Antigravity's display language.

## Usage
- **Install**: Extract the ZIP archive, run `install.bat`, and restart Antigravity.
- **Uninstall**: Run `uninstall.bat`.
- No separate Node.js installation is required; the installer automatically uses the installed `Antigravity.exe` as its runtime.

## Notes
- Official Antigravity updates overwrite `app.asar` and remove the mod. Re-run `install.bat` after updating.
- To automate re-patching after official updates, we recommend using the companion [antigravity-mod-watcher](https://github.com/Feldschlacht/antigravity-mod-watcher), or asking Antigravity to set up a local scheduled watcher tailored to your environment.
- Compatible with the Antigravity Japanese Localization Mod (`antigravity-ja`) and Quota HUD ([antigravity-quota-hud](https://github.com/Feldschlacht/antigravity-quota-hud)).
  - You can use them together individually without `antigravity-mod-watcher`.
  - When using together with `antigravity-ja`, install this mod after `antigravity-ja` (as `antigravity-ja` is not designed to preserve other mods when applied).

## Acknowledgements
Safe Electron `app.asar` patching techniques were learned from kimura's article on the Antigravity Japanese Localization Mod. Thank you.
- Reference: https://note.com/cozy_auklet6005/n/n31d619524bcc
