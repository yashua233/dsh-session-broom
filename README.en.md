# Session Broom (dsh-session-broom)

[简体中文](README.md) | **English**

A little broom for DeepSeek Harness that only sweeps up the current session's own garbage. Click **Clean this session** in the sidebar footer and it scans files newly created in this session's workspace: confirmed garbage goes straight to an undoable trash; uncertain files stay where they are and are listed above the composer for you to decide. The interface follows the DSH display language automatically (简体中文 / English); there is nothing to configure.

## Using it

1. Click **Clean this session** at the bottom of the sidebar: the current session is scanned right away. Temporary fragments, OS junk, regenerable caches and other certain garbage move to the trash; uncertain files are not moved and a review panel appears above the composer.
2. The **review panel rests as one narrow row** ("N files to review · Hover to expand" plus buttons). Hover it or focus it from the keyboard and the explanation and file list pop open as a **jelly-rebound floating card** that does not push the conversation above; about 150ms after the pointer leaves, it folds back. See "Panel & animation" below.
3. Tick only the files you are sure are garbage and click **Move to trash (N)**: only ticked files move, and unticked ones stay in the panel for a later decision. **Keep all** ends this round of review and leaves every file in place.
4. When unsure, click **Ask the model to take a look**: the plugin sends the pending files (path, size, suspected reason) as a queued message to the AI of the current session, asking it to read each one and answer "keep" or "safe to remove". The AI only gives advice and **never deletes automatically**; you decide what to tick after reading its reply. Once the message is sent, the "deep clean?" prompt line hides itself. If the session is busy, the message waits in the queue until the current turn ends.
5. When routine cleanup finishes (including "nothing to clean"), the panel asks whether to do a deep clean. Click **Deep clean** and the plugin hands the job to the current session's AI, which inspects leftovers **beyond the preset rules** (one-off debug scripts, useless intermediate artifacts, duplicated temporary data, stale test files) and cleans them directly, then reports what it removed. **Not now** keeps routine cleanup only. Deep clean runs with the AI's own file tools, so it does not go to the broom's trash and the broom's Undo does not cover it.
6. The success notice has an **Undo** button that puts the whole batch back. It stays until dismissed or the next cleanup. Files whose original path is occupied are skipped, never overwritten, and left safe in trash; the notice lists each skipped file and reason. Resolve the conflict and click Undo again to retry.
7. Open **Settings → Session garbage cleanup** to set the new-file threshold (default 20, range 1–10000), auto-scan on or off, and trash retention (default 7 days, range 1–365). The bottom of the page shows the batches, file count and total size currently in trash.

Auto-scan at the threshold still moves certain garbage only; logs, backups, underscore-prefixed scripts and the like always ask first. With auto-scan off, the plugin still counts but moves nothing until you click a button or answer.

## Panel & animation

- Collapsed, the review panel takes a single row. The expanded hint and file list are a **top-layer popover** (`popover="manual"`) floating just above the bar: it is out of the document flow, so the conversation above does not move when it opens or closes, and no per-frame layout of the transcript makes it stutter.
- The open animation only animates `transform` and `opacity` (compositor work): over 440ms it springs from squashed to a slight overshoot and settles, like jelly; a separate pale-blue glow fades in and out over 640ms. Closing takes 170ms. Text is never scaled frame by frame, so it stays crisp.
- Leaving the dock has a 150ms debounce, then confirms with `:hover` and `document.activeElement`; sweeping across quickly does not flicker. Keyboard Tab focus expands it too.
- The bar keeps all action buttons; the panel announces changes through `aria-live`.

## What it cleans

Only files **newly created in the current session's workspace after the plugin started tracking that session** are considered. Existing files are untouched even if their names look like garbage; other directories, system directories, DSH's own data and `%LOCALAPPDATA%\Doubao\User Data` are protected. Symlinks, directory junctions, hard links and non-regular files are skipped.

Certain garbage, moved automatically:

- OS junk: `.DS_Store`, `Thumbs.db`, `ehthumbs.db`
- Office / LibreOffice temporary locks: `~$...`, `.~lock.xxx#`
- Temporary fragments: `*.tmp`, `*.temp`
- Regenerable caches: `*.pyc`, `*.pyo`, and cache directories `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache`, `.nyc_output`, `.parcel-cache`, `.ipynb_checkpoints` (Jupyter checkpoints), `.hypothesis` (Hypothesis example cache)
- Editor swap files: `*.swp`, `*.swo`, `*.swx`
- Crash dumps: `*.dmp`, `*.hdmp`, `*.mdmp`, `*.stackdump`, `core.<pid>`, `*.hprof` (Java heap dumps)

Suspicious garbage, asked first (listed in the panel; nothing moves unless ticked):

- Logs (`*.log`, rotated logs such as `*.log.1`, `*.out`, `*.err`, `*.trace`) and backups (`*.bak`, `*.bak-*`, `*.backup*`, `*.old`, `*.orig`, `*.rej`, `*.save`, `*~` …)
- Incomplete downloads (`*.part`, `*.partial`, `*.crdownload`, `*.download`) and profiler data (`*.cpuprofile`, `*.heapprofile`, `*.heapsnapshot`)
- Build/run artifacts: `*.tsbuildinfo`, `*.pid`, `.coverage`, `.eslintcache`, LaTeX intermediates (`*.aux`, `*.toc`, `*.fls`, `*.fdb_latexmk`)
- Other files inside `tmp` / `temp` / `scratch` / `.cache` style directories, files named with temporary prefixes such as `tmp`, `temp`, `debug`, `probe`, `scratch`, and names with `.tmp` / `.temp` in the middle
- Scripts or artifacts starting with an underscore (except conventional files like `_redirects`, `_headers`, `_config.yml`), and possible temporary screenshots (`screenshot*`, `capture*`)
- `desktop.ini`: Windows folder metadata that may carry a custom icon, so it is asked about, never auto-removed
- Files still being written, or files that could not be moved to trash

Everything else (`.md`, source code, images, documents, lock files …) is treated as a normal deliverable by default: it is not auto-cleaned and does not pop up to bother you. The review panel only lists the current pending items; the backend never accepts arbitrary paths. Every operation rescans first and may only move files that are new in this session, still exist, and are pending or already classified as garbage.

## Interface language

- Follows the DSH display language setting automatically; there is no separate switch in the plugin. A Chinese environment shows Chinese, an English environment shows English; other DSH languages (ja / es / fr / de / ru / pt) currently fall back to English.
- After you change the DSH language, the sidebar button, review panel and settings page all switch with it (the components subscribe to the host locale's revision).
- The prompts sent to the session AI for **Ask the model to take a look** and **Deep clean** follow too: a Chinese UI sends Chinese prompts, any other language sends English prompts.
- The plugin title and description in the plugin list are bilingual as well (`locale/zh.json`, `locale/en.json`).

## Where data lives

The plugin's own data lives in `$DSH_HOME/session-broom/` (usually `C:\Users\<you>\.dsh\session-broom\`):

- `settings.json`: threshold, auto-scan switch, trash retention days
- `state/<session hash>.json`: tracking start, last checkpoint, pending items, undo exemptions and the latest batch
- `trash/<batch>/manifest.json` and `files/`: original files moved to trash, original paths, sizes and checksums

Moving to trash tries an atomic rename on the same volume; across volumes it computes SHA-256 first, copies, verifies, then deletes the source. Restored files are exempted so they are never auto-cleaned again. Files stay in trash until they exceed the retention days, then they are permanently removed.

Each top-level session on the same workspace keeps its own tracking start. Subagent sessions are not tracked separately. A file watcher counts in real time, with a 30-second reconciliation scan as a safety net; if the watcher cannot start or errors at runtime, the plugin falls back to polling every 4 seconds. Junctions, unreadable directories, and ignored dependency/VCS/build directories never become candidates.

## Known boundaries

- Tracking starts when the plugin first attaches to the session; earlier files are protected as existing. Long-closed sessions get a new baseline when reopened.
- Dependency/VCS/build output directories (`node_modules`, `.git`, `.venv`, `dist`, `build` …) are not scanned or counted.
- New-file detection relies on filesystem birth time (works on local NTFS on Windows); files copied back while keeping an old birth time may not be recognised as new — a conservative choice.
- Moving only happens inside the current workspace; files generated outside the session by commands are out of scope.
- **Ask the model** and **Deep clean** need the host's `sessionController`; if it is unavailable the panel shows the error directly. Both messages are sent in `queue` mode to the current session's AI and are processed after its current turn ends.
- **Deep clean** runs directly through the AI's own file tools, is not limited to the `.tmp/.log/.bak` presets, does not go through the broom's trash, and cannot be undone by the broom; what gets deleted is decided by the AI from your session context.
- No external network requests, no credential reads. The browser only calls same-origin `/dsh-session-broom/*` routes on localhost.

## Recent updates (0.3.x → 0.4.0)

- **Ask the model**: sends the pending list to this session's AI for a read-only verdict; gives advice only and never touches files; the "deep clean?" prompt hides itself after sending. Fixed the DSH 0.4.0 `prompt(request, signal)` call (the signal is now passed) and errors being swallowed (they now show at the top of the panel).
- **Deep clean**: offered once after routine cleanup (even when nothing was found); hands leftovers beyond the preset rules to the session AI and asks for a list; **Not now** keeps routine cleanup only.
- **Hover-expanding review panel**: rests as one narrow row and opens on hover or keyboard focus; a 150ms leave debounce stops the fast-sweep flicker.
- **Smooth jelly animation**: replaced per-frame height animation with a top-layer floating card and pure `transform` / `opacity`, a jelly overshoot plus a separate pale-blue glow; the conversation above no longer shifts.
- **Trash undo**: one click on the notice; name conflicts are skipped, never overwritten, listed with reasons, and retryable.
- **Expanded detection**: LibreOffice lock files, Jupyter `.ipynb_checkpoints`, `.hypothesis` cache, Java `.hprof`, Unix `core.<pid>`, LaTeX `.aux/.toc/.fls/.fdb_latexmk`; `desktop.ini` is now listed for review.
- **Bilingual**: the UI and the prompts sent to the AI follow the DSH language automatically; the README is available in Chinese and English ([简体中文](README.md)).

## Development

Core logic lives in `lib/core.js` and `lib/classify.js`, tests in `tests/core.test.mjs`. Run them with DSH's bundled Electron Node:

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
& 'E:\deepseek\DeepSeek Harness.exe' --test 'E:\deep\plugins\dsh-session-broom\tests\core.test.mjs'
```

To install into the desktop profile, point `plugin_manager`'s `install_bundle` at this directory. After editing locally linked sources (`client.js`, `lib/`), **restart DSH** to load the new code.
