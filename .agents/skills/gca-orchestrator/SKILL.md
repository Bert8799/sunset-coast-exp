---
name: gca-orchestrator
description: Run and recover the GCA-Lite 3D workflow for chat requests to project a brief or build, verify, review, resume, or polish a milestone.
---

# GCA-Lite 3D chat orchestration

Run commands from the repository root with `node tools/gca-runner.mjs`. Never edit `src/` directly. The configured builder writes all game code through the runner.

1. If `gca.config.json` is missing or the user requests a model switch, run `detect`. Show the available CLIs and whether Bubblewrap works. Ask in chat which harness and model to assign to projector, builder, and critic. A CLI's default model is a choice the user must explicitly make. If the user already supplied assignments, ask only for missing choices. If the selected isolation is unavailable, ask how to proceed.
2. Apply the agreed choices with `configure --projector HARNESS:MODEL --builder HARNESS:MODEL --critic HARNESS:MODEL`. Pass each selection as one argument. Omit the model suffix only for an explicitly chosen CLI default. Include any requested isolation or repair limits. Reuse an existing config when no switch is requested.
3. Run `project` with logging. Immediately stop when it finishes or exits non-zero, read the generated contracts or failure output, and present the projected REQ IDs, acceptance criteria, and M1–M4 assignments or exact error. Wait for the user's explicit go-ahead before starting production.
4. Run at most one workflow command per turn. Use `run`, `build`, `gates`, `critic`, `regression`, `review`, `polish`, `resume`, or `retry` for the requested milestone. Read-only `status`, `report`, and log checks can run alongside the active command.
   - **Strict Stop Rule**. When the workflow command completes or exits non-zero, stop and report the exact result. Include the log path and summarize the saved checkpoint or projection outcome. The runner handles stage retries within the command. Wait for the user's next instruction before launching another workflow command.
   - **Human Playtest Checkpoint**. After a milestone run, review, or polish command, read `node tools/gca-runner.mjs report <Mx>`. Present the five scores for the reviewed round, blockers and feedback statuses, screenshot links, changed files, and the short playtest checklist. On an early stop, show the saved stage and exact failure. Invite the user to run `npm run dev` and play for 30 seconds. Use new feedback for the current milestone. Advance only after the milestone checks pass and the user explicitly accepts the result. M4 finishes at the same checkpoint.

## Resume or isolate a stage

Use `node tools/gca-runner.mjs status` to locate the active stage. When asked to continue a saved run or polish attempt, use `node tools/gca-runner.mjs resume <Mx>`. This preserves the run ID, existing source, and repair budgets. A provider failure or timeout resumes the current role. Use `retry <Mx> --from critic` to rejudge without gates or Builder. Use `build`, `gates`, and `critic` for individual stages and `regression <Mx>` to replay M1 through the selected milestone.

## Convert human feedback and run polish

When the user submits plain-language playtest notes, convert them into a feedback file for the current milestone. The user never has to write or format JSON. Save the document as `qa_shots/<Mx>/feedback-<unique-id>.json`. Consult previous feedback files and review archives for that milestone. Keep the ID for a repeated or refined issue and assign the next unused ID (`FB-01`, `FB-02`, and so on) to each new issue.

Write an `items` array with one item per requested change. Each item has `id`, `note`, and `expected`, with an optional `repro` string. Include optional `evidence.shots` with screenshot filenames or `evidence.assertionSteps` with positive replay step numbers when the recorded evidence applies. Preserve the user's intended change and any subjective feel they want to retest. Set `updateContract: true` on items that change what the game must do to pass acceptance. Include the requested new behavior in `expected`.

Validate the document with the runner's feedback validator before launching a role.

```bash
node --input-type=module -e '
  import { readFileSync } from "node:fs"
  import { validateFeedback } from "./tools/verdict.mjs"
  validateFeedback(JSON.parse(readFileSync(process.argv[1], "utf8")))
' "$gca_feedback_file"
```

Show a brief summary of the feedback IDs and intended changes, then invoke `node tools/gca-runner.mjs polish <Mx> <feedback.json>` with logging. Polish sends marked items to the Projector, then gives the complete batch to the Builder and Critic. The runner handles any repairs within its polish budget. Report the result and retest steps at the checkpoint. New user feedback starts another polish command for the same milestone. Use `--from-gates` when the source is ready for the requested changes. Use `--rejudge` for a new judgment on saved evidence.

## Stream commands to a log

Set `gca_runner_args` to the exact arguments as a Bash array. Set `gca_milestone` for milestone commands and leave it empty for a command such as `project`. Use this wrapper for workflow commands that launch roles or gates, including `resume` and `retry`.

```bash
set -o pipefail
mkdir -p qa_shots/logs || exit 1
gca_log=$(mktemp "qa_shots/logs/${gca_runner_args[0]}${gca_milestone:+-$gca_milestone}-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX.log") || exit 1
printf 'GCA log %s\n' "$gca_log"
node tools/gca-runner.mjs "${gca_runner_args[@]}" 2>&1 | tee "$gca_log"
```

Keep the printed log path for the active invocation. If the user asks for status while it runs, read `status` and the end of that log. Report the current stage, round, and most recent progress or failure. Continue monitoring the same command.
