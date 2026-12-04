# GCA-Lite 3D repository instructions

This repository contains one 3D game, its shared assets, and a local production runner.

## Task routing

- For chat-led projection, milestone runs, review, or polish, follow `.agents/skills/gca-orchestrator/SKILL.md`. Run workflow commands from the repository root through `node tools/gca-runner.mjs`.
- The runner gives the Projector, Builder, and Critic their respective instructions from `tools/prompts/`.
- For harness maintenance, use `tools/README.md` and the local checks relevant to the change.

## Sources of truth

| Path | Owns |
| --- | --- |
| `docs/GAME_BRIEF.md` and `docs/references/` | Game intent and visual references |
| `contracts/DESIGN_CONTRACT.md` and `contracts/playtest.json` | Projected design, milestone requirements, and replay acceptance criteria |
| `public/models/manifest.json` | Runtime model paths and measured bounds |
| `gca.config.json` | Local role commands, models, and runtime limits |
| `qa_shots/` | Verification reports, review archives, verdicts, telemetry, and run logs |

## Shared workflow rules

- The Projector publishes the contracts. The Builder owns game source. Verification records evidence from the production simulation, and the Critic reviews the isolated evidence.
- During polish, the Projector updates acceptance criteria for feedback marked `updateContract`. The Builder, verifier, and Critic then use the same published criteria. Ground findings in actual captures and observed state. Preserve the evidence and route repairs to the owning role.
- Use the current report, verdict, and log when reporting or resuming work. Follow the orchestrator skill for the human checkpoint before advancing.
