---
name: gca-orchestrator
description: Run the GCA-Lite 3D workflow when a user asks in chat to project a game brief and build or review its milestones.
---

# GCA-Lite 3D chat orchestration

Run commands from the repository root with `node tools/gca-runner.mjs`. Never edit `src/` directly. The configured builder writes all game code through the runner.

1. If `gca.config.json` is missing or the user requests a model switch, run `detect`. Show the available CLIs and whether Bubblewrap works. Ask in chat which harness and model to assign to projector, builder, and critic. A CLI's default model is a choice the user must explicitly make. If the user already supplied assignments, ask only for missing choices. If the selected isolation is unavailable, ask how to proceed.
2. Apply the agreed choices with `configure --projector HARNESS:MODEL --builder HARNESS:MODEL --critic HARNESS:MODEL`. Pass each selection as one argument. Omit the model suffix only for an explicitly chosen CLI default. Include any requested isolation or repair limits. Reuse an existing config when no switch is requested.
3. Run `project`. Read the generated contracts and present the projected REQ IDs, acceptance criteria, and M1–M4 assignments. Wait for the user's go-ahead before starting production.
4. Run `run M1`, `run M2`, `run M3`, then `run M4` in sequence. After each milestone, link the screenshots listed in `qa_shots/<Mx>/report.json`, report the five named scores from the current critic verdict, and summarize repairs and outcome from `qa_shots/telemetry.json`. On a nonzero exit, surface the failed gate or unresolved blockers and available evidence, then stop.
