# Operating GCA-Lite 3D

The projector translates the brief into acceptance criteria before production. The builder owns the game code. A browser exercises the built game, then a fresh critic judges the evidence. Each role has its own CLI configuration.

## What carries over from GCA

| Paper and upstream implementation | Adaptation in this repository |
| --- | --- |
| A multimodal GDD ties mechanics to screen concepts, detections and crops. Scaffold derives interaction, layout, objective and test contracts. | The projector uses the brief, art specification and measured model manifest. Each milestone links requirement IDs to state assertions and named views. Asset bindings are checked against the manifest. |
| Shared scene code has a serial writer. Independent asset batches write sidecars. A reducer joins the completed batches into one manifest before integration. | A workspace lock serializes production. The builder writes game source within directory ownership rules. The supplied manifest already serves as the asset inventory. |
| The verify DAG binds browser tests, play, layout and visual evidence to a build. Full release adds recording and performance evidence. | Playwright drives a seeded, fixed-step simulation against the Vite production build. A report identifies the build by digest and links inputs, assertions and captures to the milestone. Multiple views expose footprint, clearance and occlusion. |
| The internal critic scores visual quality, mechanics, completeness, polish and asset fitness. Its issue category and blocking issues join the gate findings for owner-routed repair. | Five 3D review axes cover requirement satisfaction, core mechanics, visual craft, spatial layout and UI clarity. Each blocker names a requirement, observable defect, source owner and retest goal. |
| The orchestrator tracks iteration and visual comparison budgets. The MCP control plane owns leases, receipts, manifests and recovery. | An inexpensive deterministic failure returns directly to the builder. An independent budget pays for fixes requested by the critic. Local JSON, subprocesses and a run lock carry the handoffs. |

The paper compares complete pipelines on 20 matched prompts. Automated mean requirement satisfaction was 0.786 for GCA and 0.656 for OpenGame. Those measurements establish a system-level difference. The paper gives an engineering rationale for serial scene writes and manifest reduction, and reports no component-level ablation for either. Its external rendered-interface evaluator is separate from its internal release critic. [Paper §§3–5 and Appendix C](https://arxiv.org/html/2610.16776)

The adaptation omits sprite synthesis, matting, the remote MCP service and the full video verification DAG. Three-dimensional assets add pivot, footprint, viewing angle, depth and contact constraints. A state transition and a pair of composed views provide complementary evidence for those constraints. [Upstream dispatch and iteration rules](https://github.com/Tencent/Game-Creation-Agents/tree/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/skills/game-pipeline) · [Scaffold schemas](https://github.com/Tencent/Game-Creation-Agents/tree/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/skills/game-pipeline/references/scaffold/schemas) · [Critic specification](https://github.com/Tencent/Game-Creation-Agents/blob/ac0f18b9e3a362f4171e2b7d48c3337a0bdcf824/.claude/agents/critic-agent.md)

## Run an experiment

Use Node.js 22+, npm, Chromium and authenticated CLIs for the three roles. Critics using bwrap also need Linux with working Bubblewrap user namespaces and /usr/bin/bwrap.

```sh
node tools/gca-runner.mjs init
npm ci
npx playwright install chromium
npm run verify -- dryrun
node tools/gca-runner.mjs --dry-run
node tools/gca-runner.mjs project
node tools/gca-runner.mjs run M1 &&
node tools/gca-runner.mjs run M2 &&
node tools/gca-runner.mjs run M3 &&
node tools/gca-runner.mjs run M4
```

Setup lists available CLIs and asks for a harness and optional model per role, critic isolation and repair budgets. Press Enter at the model prompt to use the selected CLI’s default. The wizard prints the configuration and atomically saves it to the Git-ignored `gca.config.json`. Run init again to replace your selections. For unattended setup, use `configure` or copy and edit `gca.config.example.json`. Only runner dry-run can use the example directly.

Browser dryrun takes a real screenshot of the starter. Runner dry-run expands all role commands, exercises both isolation paths on supported hosts and parses wrapped model output with local probes. Neither needs a model turn.

Projection runs in a temporary directory containing the inputs and templates. Only the two validated contracts are published. Run project again to replace older version 1 plans. Check the frozen requirement register against the brief before spending model turns on implementation.

Run `node scripts/playtest.mjs <file>` to check a playtest's schema, evidence coverage, and verbatim cross-milestone criteria. Projection stages the same command and also checks the plan against the design and asset manifest before publication. Set `maxProjectRepairs` in gca.config.json to allow 0–3 validation repairs after the initial draft (default 2). Each repair receives the validator’s error in the same workspace. On terminal failure, find the staged drafts under `qa_shots/project-failed-<timestamp>-<suffix>/contracts/` and the diagnostic in the archive’s `error.txt`.

Each run starts with a builder pass (unless `--from-gates` skips Round 0 to verify existing `src/` directly). The runner checks both frozen contracts after every builder invocation and restores them if a builder edited them. It then runs typecheck, build, check:arch and verify in order. A failed gate returns its command and output. After the gates pass, the critic receives the brief, optional art specification, report, all listed PNGs and a compact review index. The runner accepts a JSON object with an optional Markdown fence or surrounding prose and validates the complete rubric. A score below 0.7 on any axis prevents shipping. A rejected verdict routes all blockers by owner and reruns the gates. Invalid judgments and CLI errors terminate the run.

## Run from chat or automation

When asked to run the workflow in chat, the [orchestrator skill](../.agents/skills/gca-orchestrator/SKILL.md) collects role choices, presents projected requirements for approval, and reports milestone screenshots, critic scores and telemetry. The configured builder owns all game source edits.

```sh
node tools/gca-runner.mjs detect
node tools/gca-runner.mjs configure --projector "$PROJECTOR" --builder "$BUILDER" --critic "$CRITIC"
```

`detect` emits one JSON object with a `clis` availability map and a `bwrap` boolean from a sandbox launch probe. Set the three shell variables to the chosen `harness:model` pairs, or use a bare harness name to select its CLI default. The presets are codex, agy, opencode and dsh. Model slugs may contain colons. Optional flags are `--critic-isolation bwrap|tmpdir`, `--max-gate-repairs N`, `--max-critic-repairs N`, and `--idle-timeout-ms MS`. Both subcommands run without reading stdin. With no config, unattended project and milestone runs exit with setup instructions.

Run `node tools/gca-runner.mjs doctor critic` to exercise the configured critic, model and isolation with independent text and image markers. Each attempt prints four stage checks (`process_start`, `text_read`, `image_recognition`, `json_parse`).

Run `node tools/gca-runner.mjs review M1` (or M2–M4) to review the current evidence again. This command checks the report and PNGs against the last gate archive, reuses its frozen documents when available, and writes a fresh numbered round. Older archives use the current documents. It exits nonzero on a blocked verdict or an execution error. Only the production run can schedule builder repairs.

All roles (`projector`, `builder`, and `critic`) stream compact progress lines and periodic heartbeats to stderr and retain only a bounded in-memory tail for failure diagnostics. A single `idleTimeoutMs` inactivity timeout (default `600000` ms, or `0` to disable) resets on every stdout/stderr chunk across all roles and terminates hung process groups cleanly. Codex uses a per-review JSON schema with the active requirement IDs. The same verdict validator runs for all harnesses.

## Configuration

Set each role's command and args independently in gca.config.json. Use a capable reasoning model for projection, a less expensive coding model for implementation and a vision-capable model for review. The example uses Codex for all three roles. Add the provider's model argument in the role you want to pin. An argument is passed as one string directly to the executable. Use stdin set to true or a single {prompt} argument. For attachments, {images} repeats the configured imageFlag and a relative PNG path for each image.

| Harness | Role configuration example |
| --- | --- |
| Codex projector | See the example projector object. Insert `"-m", "MODEL"` after `"exec"`. The staging directory needs `--skip-git-repo-check`. [CLI reference](https://developers.openai.com/codex/cli/reference/) |
| Antigravity builder | `{"command":"agy","args":["--mode","accept-edits","--model","MODEL","-p","{prompt}"]}`. Choose a slug from `agy models`. For vision review select tmpdir and a model/tool that can open the supplied PNG paths. The short option -i starts an interactive prompt. [Headless mode](https://antigravity.google/docs/cli/headless/) |
| OpenCode critic | `{"command":"opencode","args":["--standalone","run","-m","provider/model","{images}","{prompt}"],"imageFlag":"-f","isolation":"tmpdir"}`. Select a model that accepts images. [CLI documentation](https://opencode.ai/docs/cli/) |
| DeepSeek Harness builder | `{"command":"dsh","args":["--profile","headless","--permission-mode","workspace-write","-"],"stdin":true}`. With a model selection, init configures a temporary `--patch` overlay. Enter `provider/model` to select the route, or a bare slug for the deepseek-official provider. [Headless startup](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/headless/src/startup.ts) |

For a custom CLI, enter its executable and arguments as a JSON string array. If you set a model, include its flag and a separate `{model}` argument. Supply `{prompt}` to pass the prompt on the command line, or omit it to read from stdin.

**Isolation.** The Codex preset defaults to bwrap. Other presets default to tmpdir. The bwrap mode mounts a read-only evidence tree, a CLI executable and system runtime files in a separate filesystem and PID namespace. Codex can read its auth file. Keep the repository outside the system runtime paths. Select tmpdir explicitly for home-installed runtimes or OAuth clients. It starts a new CLI process inside a fresh evidence-only working directory with the host environment. That process retains host filesystem access through absolute paths. A failed bwrap review stops the run.

**Budgets & Timeouts.** `maxGateRepairs` defaults to 2 and accepts integers from 0 through 5. `maxCriticRepairs` defaults to 1 and accepts 0 through 3. Each `run` is also capped at `maxTotalRounds = maxGateRepairs + maxCriticRepairs + 1` rounds. Counters apply across the entire milestone invocation. The initial implementation is free. Zero permits the initial assessment and stops at the first failure of that class. Both budgets survive a failure of the other class. `idleTimeoutMs` defaults to `600000` (10 minutes) and accepts any non-negative integer (`0` disables the inactivity timeout).

## Contracts and evidence

- `AGENTS.md` defines builder ownership. `tools/prompts/` contains the three role instructions. `gca.config.json` selects their commands and budgets.
- `contracts/templates/` supplies the design outline and version 2 playtest syntax. Project generates `contracts/DESIGN_CONTRACT.md` and `contracts/playtest.json`. Each asset binding copies id, path and the complete bounds object from its manifest entry. Use an empty assets array for a wholly procedural project.
- `scripts/playtest.mjs` validates each milestone's ID-to-criterion map, evidence coverage, assertions and distinct capture views. Input steps use down, up and advance. An assertion identifies a requirement and a dotted snapshot path. eq checks a JSON value, gt and lt compare numbers, and changed compares against cold-start state. Each shot names its file and the requirements it illustrates.
- `scripts/check-arch.mjs` inspects TypeScript imports and DOM access. `scripts/verify.mjs` serves the build, runs the replay and records observed state, named views, JS/WebGL errors and screenshots. To replay one milestone manually, run `npm run build && npm run verify -- M1`.
- `tools/gca-runner.mjs` dispatches roles, gates and repairs. `tools/critic-sandbox.mjs` prepares the evidence directory. `tools/verdict.mjs` checks the critic response, including scores, owners and requirement IDs.
- `qa_shots/Mx/report.json` and PNGs describe the latest verification. Each review preserves its input report and images under `round_R/` alongside `critic_round_R.json`. A new invocation archives the previous milestone directory with a timestamp.
- `qa_shots/telemetry.json` appends one record per milestone loop with duration, gate failures, separate limits and consumed repairs, isolation mode, build digests, verdicts and final outcome. Existing historical rows retain their original fields. On interruption, confirm the process has stopped before clearing `qa_shots/.runner-lock`.
