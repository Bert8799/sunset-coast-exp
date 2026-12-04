# Operating GCA-Lite 3D

The projector translates the brief into acceptance criteria before production. The builder owns the game code. A browser exercises the built game, then a fresh critic judges the evidence. Each role has its own CLI configuration.

## What carries over from GCA

| Paper and upstream implementation | Adaptation in this repository |
| --- | --- |
| A multimodal GDD ties mechanics to screen concepts, detections and crops. Scaffold derives interaction, layout, objective and test contracts. | The projector uses the brief, available art specification and reference images, and measured model manifest. The milestones establish the visual environment first, then add interactions, autonomous behavior and final presentation. Requirement IDs link to state assertions and named views. |
| Shared scene code has a serial writer. Independent asset batches write sidecars. A reducer joins the completed batches into one manifest before integration. | A workspace lock serializes production. The builder writes game source within directory ownership rules. The supplied manifest already serves as the asset inventory. |
| The verify DAG binds browser tests, play, layout and visual evidence to a build. Full release adds recording and performance evidence. | Playwright drives a seeded, fixed-step simulation against the Vite production build. A report identifies the build by digest and links inputs, assertions and captures to the milestone. Multiple views expose footprint, clearance and occlusion. |
| The internal critic scores visual quality, mechanics, completeness, polish and asset fitness. Its issue category and blocking issues join the gate findings for owner-routed repair. | Five 3D review axes cover requirement satisfaction, core mechanics, visual craft, spatial layout and UI clarity. Each blocker names a requirement, observable defect, source owner and retest goal. |
| The orchestrator tracks iteration and visual comparison budgets. The MCP control plane owns leases, receipts, manifests and recovery. | An inexpensive deterministic failure returns directly to the builder. An independent budget pays for fixes requested by the critic. Local JSON, subprocesses and a run lock carry the handoffs. |

The paper compares complete pipelines on 20 matched prompts. Automated mean requirement satisfaction was 0.786 for GCA and 0.656 for OpenGame. Those measurements establish a system-level difference. The paper gives an engineering rationale for serial scene writes and manifest reduction, and reports no component-level ablation for either. Its external rendered-interface evaluator is separate from its internal release critic. [Paper §§3–5 and Appendix C](https://arxiv.org/html/2610.16776)

The adaptation omits sprite synthesis, matting, the remote MCP service and the full video verification DAG. Three-dimensional assets add pivot, footprint, viewing angle, depth and contact constraints. A state transition and a pair of composed views provide complementary evidence for those constraints. [Upstream dispatch and iteration rules](https://github.com/Tencent/Game-Creation-Agents/tree/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/skills/game-pipeline) · [Scaffold schemas](https://github.com/Tencent/Game-Creation-Agents/tree/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/skills/game-pipeline/references/scaffold/schemas) · [Critic specification](https://github.com/Tencent/Game-Creation-Agents/blob/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/agents/critic-agent.md)

GCA's root instructions route work to a pipeline skill and scoped agent instructions. Ocean Drive documents an orchestrator directing a builder and an independent critic checking captured views against photographs. [GCA repository instructions](https://github.com/Tencent/Game-Creation-Agents/blob/main/CLAUDE.md) · [Ocean Drive build notes](https://github.com/StarKnightt/ocean-drive#how-it-was-built)

## Run an experiment

Use Node.js 22+, npm, Chromium and authenticated CLIs for the three roles. Critics using bwrap also need Linux with working Bubblewrap user namespaces and /usr/bin/bwrap.

```sh
node tools/gca-runner.mjs init
npm ci
npx playwright install chromium
npm run verify -- dryrun
node tools/gca-runner.mjs --dry-run
node tools/gca-runner.mjs project
node tools/gca-runner.mjs run M1
```

Setup lists available CLIs and asks for a harness and optional model per role, critic isolation, repair budgets, and process timeouts. Press Enter at the model prompt to use the selected CLI’s default. The wizard prints the configuration and atomically saves it to the Git-ignored `gca.config.json`. Run init again to replace your selections. For unattended setup, use `configure` or copy and edit `gca.config.example.json`. Dry-run and local gate-only commands can use the example directly.

Browser dryrun takes a real screenshot of the starter. Runner dry-run expands all role commands, verifies the copied reference photos and review index, and exercises both isolation paths on supported hosts. Local probes check verdict parsing, the wall-clock cap, and the network fast-fail threshold and reset. Run `node --test tools/gca-runner.test.mjs` for checkpoint and process-group integration checks with local stand-ins. All of these checks work without model turns.

Projection runs in a temporary directory containing the inputs, any reference images, and templates. Only the two validated contracts are published. Run project again to replace older version 1 plans. Check the frozen requirement register against the brief before spending model turns on implementation.

Run `node scripts/playtest.mjs <file>` to check a playtest's schema, evidence coverage, and verbatim cross-milestone criteria. Projection stages the same command and also checks the plan against the design and asset manifest before publication. Set `maxProjectRepairs` in gca.config.json to allow 0–3 validation repairs after the initial draft (default 2). Each repair receives the validator’s error in the same workspace. On terminal failure, find the staged drafts under `qa_shots/project-failed-<timestamp>-<suffix>/contracts/` and the diagnostic in the archive’s `error.txt`.

Each run starts with a builder pass (unless `--from-gates` skips Round 0 to verify existing `src/` directly). The runner checks both frozen contracts after every builder invocation and restores them if a builder edited them. It then runs typecheck, build, check:arch and verify in order. A failed gate records its command and output. After the gates pass, the critic receives the active requirements, including shared IDs that apply to this milestone, along with the brief, optional art specification, report, rendered screenshots and reference photos. The runner accepts a JSON object with an optional Markdown fence or surrounding prose and validates the complete rubric. A score below 0.7 on any axis prevents shipping. A rejected verdict routes blockers by owner when the repair budget permits. Invalid judgments and exhausted retries leave a checkpoint for recovery.

Place ground-truth photos in `docs/references/` as `.jpg`, `.jpeg`, `.png`, or `.webp` files. The evidence sandbox keeps their relative paths and lists them as `referenceImages` in `review_index.json`. The `shots` list identifies rendered frames. A critic with attachment support receives both lists as direct visual inputs and compares the relevant frames and photos side by side. The critic also checks visible motion and attachment against the replay state. All roles use native image viewing first.

## Run from chat or automation

When asked to run the workflow in chat, the orchestrator collects role choices and presents the projected requirements for approval. After each milestone review or polish command it reports the critic's five scores, any blockers, and the screenshot paths. It invites a 30-second hands-on playtest with `npm run dev`, converts the user's notes into a feedback file, and runs polish for the current milestone. It uses `tee` to keep a timestamped command log in `qa_shots/logs/` and waits for approval before advancing. The configured builder owns all game source edits. [Orchestrator skill](../.agents/skills/gca-orchestrator/SKILL.md)

```sh
node tools/gca-runner.mjs detect
node tools/gca-runner.mjs configure --projector "$PROJECTOR" --builder "$BUILDER" --critic "$CRITIC"
```

`detect` emits one JSON object with a `clis` availability map and a `bwrap` boolean from a sandbox launch probe. Set the three shell variables to the chosen `harness:model` pairs, or use a bare harness name to select its CLI default. The presets are codex, agy, opencode and dsh. Model slugs may contain colons. Optional flags are `--critic-isolation bwrap|tmpdir`, `--max-gate-repairs N`, `--max-critic-repairs N`, `--max-role-retries N`, `--idle-timeout-ms MS`, `--max-wall-clock-ms MS`, `--max-polish-repairs N`, `--polish-idle-timeout-ms MS`, and `--polish-max-wall-clock-ms MS`. Both subcommands run without reading stdin. With no config, unattended commands that launch roles exit with setup instructions.

Run `node tools/gca-runner.mjs doctor critic` to exercise the configured critic, model and isolation with independent text and image markers. Each attempt prints four stage checks (`process_start`, `text_read`, `image_recognition`, `json_parse`).

Run `node tools/gca-runner.mjs review M1` (or M2–M4) to review the current evidence again. This command checks the report and PNGs against the last gate archive, reuses its frozen documents and reference photos when available, and writes a fresh numbered round. Archives that predate document snapshots use the current documents. It exits nonzero on a blocked verdict or an execution error.

## Inspect, resume, or run one stage

Pass these arguments to `node tools/gca-runner.mjs`.

| Arguments | Action |
| --- | --- |
| `status` | List saved runs, their current stages, and the active runner. Works while a command is running. |
| `report M4` | Show run status, failure class, the reviewed round and five scores, blockers, feedback results, screenshots, changed files since run start, and a playtest checklist. |
| `resume M4` | Continue the saved stage with the same run ID and repair counts. A failed Critic invocation reuses its gate checkpoint and archived round. |
| `retry M4 --from critic` | Execute only the specified stage. Accepts `builder`, `gates`, or `critic`. A new judgment of previously judged evidence gets the next round number. |
| `build M4` | Invoke the Builder once, with role retries if needed, then checkpoint `gates`. |
| `gates M4` | Typecheck, build, check architecture, run the M4 replay, and checkpoint `critic`. |
| `critic M4` | Judge one verified evidence set. Use `resume` to continue an eligible repair or `retry` to rejudge. |
| `regression M4` | Run the build checks once and replay M1 through M4 against the same build. Reports go under `qa_shots/M4/regression/<id>/`. |

A current Critic checkpoint binds the source, build, and evidence digests. If source or build changed, refresh the checkpoint with `gates <Mx>`. A historical review or rejudge identifies the captured build in its report. An interrupted runner with a recorded owner can be reclaimed on the same host. For an older lock without an owner record, check the process before clearing `.runner-lock`.

## Polish after a playtest

Run `node tools/gca-runner.mjs polish M1 <feedback.json>` for the current milestone. The orchestrator creates one file from all the plain-language notes. Each item has a unique `id` such as `FB-01`, a `note`, and an `expected` result. It can also include `repro` and an `evidence` object with `shots` (PNG filenames) or `assertionSteps` (replay step numbers).

Set `updateContract: true` on each feedback item that changes an acceptance requirement. Polish gives those items and the current contracts to the Projector, checks and publishes the two updated files, then sends the whole batch to the Builder. `resume` picks up from the saved step and uses any validated Projector output already saved for that batch.

Append `--from-gates` to apply any requested contract updates, run gates on the current source, and judge the feedback. Append `--rejudge` to judge feedback against saved evidence and its recorded requirements. Both paths leave Builder repairs to a subsequent explicit command.

Polish runs the same gates and continues the round numbering in `qa_shots/<Mx>/`. Verification refreshes the top-level report and screenshots. Critic uses the resulting milestone and shared requirements together with the full feedback batch. Each Critic round archives its feedback as `round_N/feedback.json` and writes its verdict to `critic_round_N.json`. When feedback cites replay evidence, Critic can compare it with the previous archived round in the isolated evidence directory. `review <Mx>` reuses the feedback from the latest polish archive.

The verdict keeps the five milestone scores and adds a `feedback` result for each FB ID. Gate failures and evidenced defects use the repair budget. Items marked `needs_playtest` get a manual retest and return to the user. The orchestrator presents the result and waits for the next feedback batch or milestone approval.

All roles (`projector`, `builder`, and `critic`) stream compact progress lines and periodic heartbeats to stderr and keep a bounded log tail for failure diagnostics. Each role invocation has an inactivity timer that resets on stdout or stderr and a separate wall-clock cap that runs from launch. The runner also stops a role after five consecutive network or quota error lines across stdout and stderr. Blank lines, retry messages, and stack frames do not reset the count. Healthy output resets it. Limit expiry or fast-fail terminates the process group on POSIX. Network failures report `fast-fail: repeated network/quota errors` and record the reason in `qa_shots/telemetry.json`. Codex uses a per-review JSON schema with the active requirement IDs. The same verdict validator runs for all harnesses.

## Configuration

Set each role's command and args independently in gca.config.json. Use a capable reasoning model for projection, a less expensive coding model for implementation and a vision-capable model for review. The example uses Codex for all three roles. Add the provider's model argument in the role you want to pin. An argument is passed as one string directly to the executable. Use stdin set to true or a single {prompt} argument. For attachments, `{images}` repeats the configured `imageFlag` and a relative path for each image.

| Harness | Role configuration example |
| --- | --- |
| Codex projector | See the example projector object. Insert `"-m", "MODEL"` after `"exec"`. The staging directory needs `--skip-git-repo-check`. [CLI reference](https://developers.openai.com/codex/cli/reference/) |
| Antigravity builder | `{"command":"agy","args":["--model","MODEL","-p","{prompt}"]}`. Choose a slug from `agy models`. For vision review select tmpdir and a model/tool that can open the supplied PNG paths. The short option -i starts an interactive prompt. [Headless mode](https://antigravity.google/docs/cli/headless/) |
| OpenCode critic | `{"command":"opencode","args":["--standalone","run","-m","provider/model","{images}","{prompt}"],"imageFlag":"-f","isolation":"tmpdir"}`. Select a model that accepts images. [CLI documentation](https://opencode.ai/docs/cli/) |
| DeepSeek Harness builder | `{"command":"dsh","args":["--profile","headless","--permission-mode","workspace-write","-"],"stdin":true}`. With a model selection, init configures a temporary `--patch` overlay. Enter `provider/model` to select the route, or a bare slug for the deepseek-official provider. [Headless startup](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/src/startup.ts) |

For a custom CLI, enter its executable and arguments as a JSON string array. If you set a model, include its flag and a separate `{model}` argument. Supply `{prompt}` to pass the prompt on the command line, or omit it to read from stdin.

**Isolation.** The Codex preset defaults to bwrap. Other presets default to tmpdir. The bwrap mode mounts a read-only evidence tree, a CLI executable and system runtime files in a separate filesystem and PID namespace. Codex can read its auth file. Keep the repository outside the system runtime paths. Select tmpdir explicitly for home-installed runtimes or OAuth clients. It starts a new CLI process inside a fresh evidence-only working directory with the host environment. That process retains host filesystem access through absolute paths. A failed bwrap review stops the run.

**Budgets and timeouts.** `maxGateRepairs` defaults to 2 and accepts integers from 0 through 5. `maxCriticRepairs` defaults to 1 and accepts 0 through 3. Each `run` is also capped at `maxTotalRounds = maxGateRepairs + maxCriticRepairs + 1` rounds. Counters apply across the entire milestone invocation. The initial implementation is free. Zero permits the initial assessment and stops at the first failure of that class. Both budgets survive a failure of the other class.

`maxRoleRetries` defaults to 1 and accepts 0 through 3. During a run or polish, a provider rejection, network fast-fail, or role timeout retries the current role in a new process. The role reads a handoff with the task, last error, and evidence paths. Role retries use their own budget. POSIX process groups are stopped on exit as well as on timeout, and Linux recovery also reclaims processes marked with the previous runner's ownership token.

`idleTimeoutMs` defaults to `600000` (10 minutes). `maxWallClockMs` defaults to `2700000` (45 minutes) per role invocation, even while output continues. Both accept integer milliseconds from `0` through `2147483647`. Set either to `0` to disable that timer. Network fast-fail still applies when both timers are disabled.

Polish uses `polish.idleTimeoutMs` and `polish.maxWallClockMs` per role invocation. An omitted value is half the corresponding regular timeout, rounded up to a millisecond. With standard settings these are `300000` (5 minutes) and `1350000` (22 minutes 30 seconds). `polish.maxRepairs` defaults to 1 and accepts 0 through 5. Gate and Critic repairs share this allowance and still respect their respective budgets.

## Contracts and evidence

- `AGENTS.md` records repository-wide routing, artifact ownership, and shared workflow rules. `tools/prompts/` contains the three role instructions, including source ownership in `tools/prompts/builder.md`. `gca.config.json` selects the role commands and budgets.
- `contracts/templates/` supplies the design outline and version 2 playtest syntax. Project generates `contracts/DESIGN_CONTRACT.md` and `contracts/playtest.json`. Each asset binding copies id, path and the complete bounds object from its manifest entry. Use an empty assets array for a wholly procedural project.
- `scripts/playtest.mjs` validates each milestone's ID-to-criterion map, evidence coverage, assertions and distinct capture views. Input steps use down, up and advance. An assertion identifies a requirement and a dotted snapshot path. eq checks a JSON value, gt and lt compare numbers, and changed compares against cold-start state. Each shot names its file and the requirements it illustrates.
- `scripts/check-arch.mjs` inspects TypeScript imports and DOM access. `scripts/verify.mjs` serves the build, runs the replay and records observed state, named views, JS/WebGL errors and screenshots. To replay one milestone manually, run `npm run build && npm run verify -- M1`.
- `tools/gca-runner.mjs` dispatches roles, gates and repairs. `tools/critic-sandbox.mjs` prepares the evidence directory. `tools/verdict.mjs` checks the critic response, including scores, owners and requirement IDs.
- `qa_shots/Mx/run.json` is the active checkpoint. `runs/<run-id>/` keeps frozen inputs, the latest handoff, and the previous manifest when a new run takes its place.
- `qa_shots/Mx/report.json` and PNGs describe the latest verification. Each review preserves its report, screenshots, review index and reference photos under `round_R/` alongside `critic_round_R.json`. A new `run <Mx>` archives the previous milestone directory with a timestamp.
- `qa_shots/telemetry.json` records each invocation's duration, gate failures, consumed repair budgets, isolation mode, build digests, verdicts and outcome. Polish rows also identify the run, baseline and feedback digest. Each role stopped by a process limit adds a `role_terminated` record with its role, reason and diagnostic.
