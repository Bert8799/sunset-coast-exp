# 3D Game Workflow Runner (`tools/workflow.mjs`)

Lightweight, resumable, game-agnostic workflow for `Vite + TypeScript + Three.js` projects supporting **`agy`** (Antigravity CLI), **`codex`** (Codex CLI), and **`opencode`** (OpenCode CLI).

## Quick Start

1. **Configure CLI harnesses** (creates gitignored `workflow.config.json`):

   ```bash
   node tools/workflow.mjs configure --planner agy --builder agy --critic agy
   # Or mix harnesses and models (<harness[:model]>):
   node tools/workflow.mjs configure --planner codex:o3 --builder agy --critic codex:gpt-5
   # OpenCode models use the `provider/model` form shown by `opencode models`:
   node tools/workflow.mjs configure --planner opencode:anthropic/claude-sonnet-5-5 \
     --builder opencode:anthropic/claude-sonnet-5-5 --critic opencode:anthropic/claude-sonnet-5-5
   ```

   Defaults from `workflow.config.example.json`:
   - `maxGateRepairs`: `2`
   - `maxReviewRepairs`: `1`
   - `idleTimeoutMs`: `600000` (`0` disables)
   - `maxWallClockMs`: `2700000` (`0` disables)

2. **Verify runner & browser harness (no LLM calls)**:

   ```bash
   node tools/workflow.mjs --dry-run
   ```

3. **Plan (`DESIGN.md`)**:

   ```bash
   node tools/workflow.mjs plan
   # Incremental plan (keeps DESIGN.md, writes/appends DESIGN.increment.md):
   node tools/workflow.mjs plan --increment docs/increment.md
   # Subsequent increment round (appends S9+ after existing increment stages):
   node tools/workflow.mjs plan --increment docs/increment_round2.md
   # Replace DESIGN.increment.md from scratch instead of appending:
   node tools/workflow.mjs plan --increment docs/increment.md --fresh
   ```

4. **Build & verify one stage at a time**:

   ```bash
   node tools/workflow.mjs step S1
   # Increment stages are parsed dynamically from DESIGN.increment.md (e.g. S5, S6, ...):
   # node tools/workflow.mjs step S5
   # Playtest manually with: npm run dev
   node tools/workflow.mjs step S2
   ```

5. **Apply a playtest fix**:

   ```bash
   node tools/workflow.mjs fix "Camera clips into palm trees when reversing near the boardwalk"
   ```

6. **Inspect state, resume, or stop an active run**:

   ```bash
   node tools/workflow.mjs status
   node tools/workflow.mjs resume
   node tools/workflow.mjs stop
   ```

## Subcommands & Gates

- **`plan`**: Fresh `planner` reads `docs/GAME_BRIEF.md`, `public/models/manifest.json` (if present), and `docs/references/` (if present), producing a 1-page `DESIGN.md` with stages `S1..S3` or `S1..S4`.
- **`plan --increment <path> [--fresh]`**: Increment `planner` reads `DESIGN.md`, the increment note, `docs/GAME_BRIEF.md`, existing `DESIGN.increment.md` (if appending), and `src/`. Writes `DESIGN.increment.md` with sequential stages starting at `S<max+1>` (appending across multiple increment rounds unless `--fresh` is passed) without overwriting `DESIGN.md`.
- **`step <stage>`** (any stage declared in `DESIGN.md` or `DESIGN.increment.md`, e.g. `S1..S4`, `S5..`):
  - Starts or resumes a warm `builder` session (`agy --resume <id>` / `codex exec resume <id>` / `opencode run --session <id>`), falling back cleanly to a fresh session if resume fails.
  - Runs gates (`npm run typecheck`, `npm run build`, `node scripts/snap.mjs --out .workflow/runs/<stage>/round_<n>/`), feeding exact gate failures back to the warm Builder up to `maxGateRepairs`.
  - Runs a fresh, code-blind `critic` inside an isolated temp directory containing `GAME_BRIEF.md`, optional `DESIGN.increment.md`, `references/*`, `snap.json`, and the round PNGs. On `pass: false`, feeds `issues` back to Builder up to `maxReviewRepairs`.
- **`fix "<note>"`**: Resumes the warm Builder with your playtest note and runs `typecheck`, `build`, and `snap.mjs` into `.workflow/runs/fix_<n>/`.
- **`status`**: Prints active stage, Builder session ID, last completed checkpoint (`planned` | `built` | `verified` | `reviewed`), `.workflow/.lock` status, and recent telemetry.
- **`resume`**: Inspects `.workflow/state.json` and resumes from the last completed checkpoint without repeating already-verified work.
- **`stop`**: Reads `.workflow/.lock`, sends `SIGTERM` to the active runner PID (waiting up to 2s before falling back to `SIGKILL`) so it cleanly terminates child process groups and releases the lock, or removes a stale lock if the PID is already dead.

## Harness Notes

- **`opencode`**: runs `opencode run --format json --auto`; `model` is passed to `--model` as `provider/model[#variant]` (see `opencode models`). Critic/planner images are attached with `--file`, Builder resume uses `--session <ses_...>`, and scripted sessions are created with `--archived`. Requires `opencode` on `PATH` and a configured provider (run `opencode auth login` once if needed).
- **`codex`**: Builder/Critic sandboxing defaults to `workspace-write`/`read-only` unless `extraArgs` already sets `-s`/`--sandbox`.
- **`agy`**: images are referenced as `@path` in the prompt instead of native attachments.

## Runtime Artifacts (`.workflow/`, gitignored)

- `.workflow/state.json` — active stage, warm Builder session ID, last checkpoint, and git/build digest metadata.
- `.workflow/runs/<stage>/round_<n>/` — `01_launch.png`, `02_move.png`, `03_interact.png`, `snap.json`, and `review.json`.
- `.workflow/telemetry.json` — append-only run log (command, stage, CLI/model, duration, gate results, critic verdict, termination reason).
- `.workflow/.lock` — atomic lock held during active runs.
