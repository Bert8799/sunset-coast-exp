---
name: gca-orchestrator
description: Run the GCA-Lite 3D workflow when a user asks in chat to project a game brief and build or review its milestones.
---

# GCA-Lite 3D chat orchestration

Run commands from the repository root with `node tools/gca-runner.mjs`. Never edit `src/` directly. The configured builder writes all game code through the runner.

1. If `gca.config.json` is missing or the user requests a model switch, run `detect`. Show the available CLIs and whether Bubblewrap works. Ask in chat which harness and model to assign to projector, builder, and critic. A CLI's default model is a choice the user must explicitly make. If the user already supplied assignments, ask only for missing choices. If the selected isolation is unavailable, ask how to proceed.
2. Apply the agreed choices with `configure --projector HARNESS:MODEL --builder HARNESS:MODEL --critic HARNESS:MODEL`. Pass each selection as one argument. Omit the model suffix only for an explicitly chosen CLI default. Include any requested isolation or repair limits. Reuse an existing config when no switch is requested.
3. Run `project`. Immediately stop when it finishes or exits non-zero, read the generated contracts (or failure output), and present the projected REQ IDs, acceptance criteria, and M1–M4 assignments (or exact error) to the user. Wait for the user's explicit go-ahead before starting production.
4. Run at most one milestone command per turn (`run M1`, `run M2`, `run M3`, `run M4`, `run <Mx> --from-gates`, or `review <Mx>`).
   - **Strict Stop Rule**. After any single `project`, `run`, or `review` command completes or exits non-zero, immediately stop and report the exact result. Summarize available repairs and the outcome from `qa_shots/telemetry.json`.
   - **Human Playtest Checkpoint**. After each M1–M4 milestone run or review, present the current Critic's five named scores, any blockers, and links to screenshots listed in `qa_shots/<Mx>/report.json`. If the command stopped before a verdict, show the exact failure and link any available screenshots. Invite the user to run `npm run dev` and play for 30 seconds. Wait for explicit approval before starting the next milestone.
   - **NEVER** automatically retry `run`, `review`, or `project` in a loop, and **NEVER** advance to the next milestone without explicit user approval.
