---
name: game-workflow
description: Start, configure, advance, resume, inspect status, or fix issues in the resumable 3D game workflow via tools/workflow.mjs.
---

# Game Workflow Entry Skill

Drive all 3D game planning, building, verification, and fixes through `node tools/workflow.mjs` (see `tools/README.md`).

## Rules
1. **Never edit `src/` directly** — all game code changes must go through `tools/workflow.mjs`.
2. **Check `workflow.config.json` first**: if missing, ask the user in chat which harness (`agy`, `codex`, or `opencode`) and model to use for `planner`, `builder`, and `critic`, then run `node tools/workflow.mjs configure ...`.
3. **One command per turn & non-blocking background runs**: run at most one state-changing command (`plan`, `plan --increment <path>`, `step <stage>`, `fix "<note>"`, or `resume`) per user turn (`status` and `stop` may be run anytime). For long-running commands (`plan`, `step`, `fix`, `resume`), launch them using the CLI's native background execution and **immediately end your turn**—never poll, sleep, or loop while the task is running.
4. **Report on completion & invite playtest**: when the background task finishes (on completion notification) or when the user asks, proactively run `node tools/workflow.mjs status`, read the latest `review.json` / `snap.json`, and report the summary, Critic verdict, and screenshot paths (`.workflow/runs/...`), inviting the user to playtest (`npm run dev`) before advancing or requesting a `fix`.
5. **Cancelling an active run**: use `node tools/workflow.mjs stop` to cleanly terminate an active workflow runner and release `.workflow/.lock`.
