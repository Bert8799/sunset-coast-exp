---
name: gca-orchestrator
description: Run the GCA-Lite 3D workflow when a user asks in chat to project a game brief or build, review, or polish a milestone.
---

# GCA-Lite 3D chat orchestration

Run commands from the repository root with `node tools/gca-runner.mjs`. Never edit `src/` directly. The configured builder writes all game code through the runner.

1. If `gca.config.json` is missing or the user requests a model switch, run `detect`. Show the available CLIs and whether Bubblewrap works. Ask in chat which harness and model to assign to projector, builder, and critic. A CLI's default model is a choice the user must explicitly make. If the user already supplied assignments, ask only for missing choices. If the selected isolation is unavailable, ask how to proceed.
2. Apply the agreed choices with `configure --projector HARNESS:MODEL --builder HARNESS:MODEL --critic HARNESS:MODEL`. Pass each selection as one argument. Omit the model suffix only for an explicitly chosen CLI default. Include any requested isolation or repair limits. Reuse an existing config when no switch is requested.
3. Run `project` with logging. Immediately stop when it finishes or exits non-zero, read the generated contracts or failure output, and present the projected REQ IDs, acceptance criteria, and M1–M4 assignments or exact error. Wait for the user's explicit go-ahead before starting production.
4. Run at most one milestone command per turn (`run <Mx>`, `run <Mx> --from-gates`, `review <Mx>`, or `polish <Mx> <feedback.json>`).
   - **Strict Stop Rule**. After any single `project`, `run`, `review`, or `polish` command completes or exits non-zero, stop and report the exact result. Include the log path and summarize available repairs and the outcome from `qa_shots/telemetry.json`. Never automatically launch another command in a loop.
   - **Human Playtest Checkpoint**. After each milestone run, review, or polish command, present the current Critic's five named scores, any blockers or feedback results, and links to the screenshots listed in `qa_shots/<Mx>/report.json`. If the command stopped before a verdict, show the exact failure and link any available screenshots. Invite the user to run `npm run dev` and play for 30 seconds. Use new feedback for the current milestone. Advance only after the milestone checks pass and the user explicitly accepts the result. M4 finishes at the same checkpoint.

## Convert human feedback and run polish

When the user submits plain-language playtest notes, convert them into a feedback file for the current milestone. The user never has to write or format JSON. Save the document as `qa_shots/<Mx>/feedback-<unique-id>.json`. Consult previous feedback files and review archives for that milestone. Keep the ID for a repeated or refined issue and assign the next unused ID (`FB-01`, `FB-02`, and so on) to each new issue.

Write an `items` array with one item per requested change. Each item has `id`, `note`, and `expected`, with an optional `repro` string. Include optional `evidence.shots` with screenshot filenames or `evidence.assertionSteps` with positive replay step numbers when the recorded evidence applies. Preserve the user's intended change and any subjective feel they want to retest.

Validate the document with the runner's feedback validator before launching a role.

```bash
node --input-type=module -e '
  import { readFileSync } from "node:fs"
  import { validateFeedback } from "./tools/verdict.mjs"
  validateFeedback(JSON.parse(readFileSync(process.argv[1], "utf8")))
' "$gca_feedback_file"
```

Show a brief summary of the feedback IDs and intended changes, then invoke `node tools/gca-runner.mjs polish <Mx> <feedback.json>` with logging. The runner handles any repairs within its polish budget. Report the result and retest steps at the checkpoint. New user feedback starts another polish command for the same milestone.

## Stream commands to a log

Set `gca_runner_args` to the exact arguments as a Bash array. Set `gca_milestone` for milestone commands and leave it empty for a command such as `project`. Use this wrapper for `project`, `run`, `review`, and `polish`.

```bash
set -o pipefail
mkdir -p qa_shots/logs || exit 1
gca_log=$(mktemp "qa_shots/logs/${gca_runner_args[0]}${gca_milestone:+-$gca_milestone}-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX.log") || exit 1
printf 'GCA log %s\n' "$gca_log"
node tools/gca-runner.mjs "${gca_runner_args[@]}" 2>&1 | tee "$gca_log"
```

Keep the printed log path for the active invocation. If the user asks for status while it runs, read the end of that log and report the latest visible stage, round, or error. Continue monitoring the same command.
