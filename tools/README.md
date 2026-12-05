# 3D Game Workflow Runner (`tools/workflow.mjs`)

Lightweight, resumable, game-agnostic workflow for `Vite + TypeScript + Three.js` projects supporting **`agy`** (Antigravity CLI) and **`codex`** (Codex CLI).

## Quick Start

1. **Configure CLI harnesses** (creates gitignored `workflow.config.json`):

   ```bash
   node tools/workflow.mjs configure --planner agy --builder agy --critic agy
   # Or mix harnesses and models (<harness[:model]>):
   node tools/workflow.mjs configure --planner codex:o3 --builder agy --critic codex:gpt-5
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
   ```

4. **Build & verify one stage at a time**:

   ```bash
   node tools/workflow.mjs step S1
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
- **`step <S1|S2|S3|S4>`**:
  - Starts or resumes a warm `builder` session (`agy --resume <id>` / `codex exec resume <id>`), falling back cleanly to a fresh session if resume fails.
  - Runs gates (`npm run typecheck`, `npm run build`, `node scripts/snap.mjs --out .workflow/runs/<stage>/round_<n>/`), feeding exact gate failures back to the warm Builder up to `maxGateRepairs`.
  - Runs a fresh, code-blind `critic` inside an isolated temp directory containing only `GAME_BRIEF.md`, `references/*`, `snap.json`, and the round PNGs. On `pass: false`, feeds `issues` back to Builder up to `maxReviewRepairs`.
- **`fix "<note>"`**: Resumes the warm Builder with your playtest note and runs `typecheck`, `build`, and `snap.mjs` into `.workflow/runs/fix_<n>/`.
- **`status`**: Prints active stage, Builder session ID, last completed checkpoint (`planned` | `built` | `verified` | `reviewed`), `.workflow/.lock` status, and recent telemetry.
- **`resume`**: Inspects `.workflow/state.json` and resumes from the last completed checkpoint without repeating already-verified work.
- **`stop`**: Reads `.workflow/.lock`, sends `SIGTERM` to the active runner PID (waiting up to 2s before falling back to `SIGKILL`) so it cleanly terminates child process groups and releases the lock, or removes a stale lock if the PID is already dead.

## Runtime Artifacts (`.workflow/`, gitignored)

- `.workflow/state.json` — active stage, warm Builder session ID, last checkpoint, and git/build digest metadata.
- `.workflow/runs/<stage>/round_<n>/` — `01_launch.png`, `02_move.png`, `03_interact.png`, `snap.json`, and `review.json`.
- `.workflow/telemetry.json` — append-only run log (command, stage, CLI/model, duration, gate results, critic verdict, termination reason).
- `.workflow/.lock` — atomic lock held during active runs.
