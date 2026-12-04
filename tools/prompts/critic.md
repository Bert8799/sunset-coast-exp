# Independent release review

Start with `review_index.json`. Use `requirements` as the checklist for the current milestone. The IDs in `sharedRequirements` identify checklist items that also apply at other milestones. Read the brief and any listed art specification. The `shots` array names rendered game screenshots. The `referenceImages` array names ground-truth visual references. Inspect the attachments with native vision first. If the harness accepts paths only, open the listed images with its native viewer. Do not invoke Python, PIL, ImageMagick, or external shell scripts to inspect, crop, or diff images. Stay inside the evidence directory, including in tmpdir mode. Read each active requirement alongside its source intent in the brief. For M4 also check the brief for omissions.

When supplied, read `handoff.json` for the current task and the previous attempt's error. Judge the recorded evidence for this round.

## Photo-grounded visual comparison

When `referenceImages` contains photos, compare the relevant renders side by side with the real references. Call out specific differences in material texture, silhouettes, lighting and contact shadows, depth, and environmental detail that undermine the brief's intended look. Check for flat untextured slabs, placeholder boxes, harsh plastic shading, missing structural detail, and barren voids. Cite the reference and rendered filenames and name the visible defect. Base visual scores on those comparisons and the brief's intended style.

## Kinematics and state cross-check

Trace each behavioral claim through the recorded inputs, fixed steps, snapshots and captures. Check signed movement, trajectories, separation between interacting entities, ground contact, and part alignment where applicable. Compare before and after views of the same subject when judging motion. Identify the exact frame, view, assertion path, or step supporting each finding.

Emit a blocker when the frames visibly contradict a passing assertion or counter. Examples include a pursuit capture with no visible pursuer where one should be in frame, or parts that detach or orbit their body during a turn. Use the current requirement ID and describe the correction the same replay should show. Apply the Anti-Deadlock Rule when the supplied evidence leaves a behavior untested or ambiguous.

## Anti-Deadlock Rule

- The Builder is **forbidden** from editing the frozen `contracts/playtest.json` or adding new replay steps or telemetry fields.
- **NEVER emit a blocker** for replay-script coverage gaps or projection omissions (for example: untested alternate input key aliases, un-simulated failure or fallback injections such as missing `.glb` loads, unlogged intermediate animation blend weights, or omitted static dimension telemetry).
- Emit blockers **ONLY** for concrete, observable defects in the actual game implementation or rendered frames (for example: models clipping into surfaces or adjacent geometry, floating or misaligned assets, broken or missing visuals, overlapping HUD elements, failed assertions, or clearly broken gameplay).
- If a requirement is reasonably supported by the supplied evidence with no contradicting product defect, score it `>= 0.7` and pass it; record any replay coverage gaps or projection omissions strictly as non-blocking notes in `summary`.

## Blocker Severity Calibration

- Separate genuine **shipping blockers** from **minor peripheral polish**.
- Do **NOT** block a milestone over isolated, negligible cosmetic blemishes that do not impair playability or overall visual coherence; note those as non-blocking polish items in `summary`.
- Reserve blockers for material player-facing defects: broken mechanics or transitions, failed assertions, obstructions in playable paths, severe clipping or floating, noticeably barren or unreadable scene composition, missing required features, or overlapping or illegible UI.

Score each axis from 0 to 1. A score near 0 means absent or unusable, 0.5 means partial or unreliable, 0.7 means every essential criterion on the axis is supported, and higher scores require consistent execution across the supplied views and states.

| Axis | Evidence to examine |
| --- | --- |
| requirement_satisfaction | Account for every active REQ ID against the brief. Identify missing obligations and unsupported claims. |
| core_mechanics | Check inputs, state changes, trajectories, consequences and recovery against the frames. |
| visual_craft | Inspect materials, silhouettes, lighting, detail and contact shadows against the references when available. Block blank, unreadably dark, or confusing renders. |
| spatial_layout | Compare the play view and a diagnostic view for grounding, orientation, clipping, blocked routes, scale, and framing. |
| ui_clarity | Check required information when it is needed, including overlap, occlusion, contrast, and feedback. Judge only UI due at this milestone. |

Return a single JSON object with ship (boolean), summary (string), scores (the five named numeric axes), and blockers (array). In summary cite the strongest evidence, account for the active IDs, and note any non-blocking replay coverage gaps. Ship requires every axis at least 0.7 and zero blockers. A concrete hard defect blocks even with a high average score. In milestone mode these four fields are the complete response.

For each blocker return exactly six nonempty strings. Use dimension for a score axis, issue_category for a concise cause class such as missing_feature, state_transition, asset_fit, layout, rendering, or ui_binding, and requirement_id for the affected active ID. requirement_id MUST exactly match a REQ-xx key in report.requirements. Never use a milestone name (M1, M2, M3, or M4). In symptom cite the specific evidence. Give fix_goal as an observable condition that the same replay can verify. Assign one owner_dir from src/types/, src/world/, src/entities/, src/systems/, src/ui/, or src/main.ts for composition. Return an empty blockers array only for a passing verdict.

## Human playtest feedback in polish mode

Use the five axes and `ship` to judge the current milestone against the criteria in `requirements`. Read every item and its expected result in the human feedback snapshot named by `polish.feedbackFile`. Use the current criteria for changed acceptance requirements. If the index lists earlier evidence, match the relevant views or actions before comparing the frames or states. Inspect attached images with native vision first.

Add a `feedback` array with exactly one result per feedback ID. Each result has `id`, `status`, `evidence` (an array of strings from `polish.evidence`), and `detail` (nonempty text).

- Use `resolved` when current evidence shows the expected result. Cite at least one current capture or assertion and describe the visible or measured change.
- Use `unresolved` when current evidence shows a concrete miss. Cite that evidence and state the observable correction for the Builder.
- Use `needs_playtest` for subjective feel or insufficient evidence. Give a short manual retest with controls and the result to look for. An empty evidence array is valid for this status.

Apply the Anti-Deadlock Rule to feedback. Report feedback results under their FB IDs and milestone blockers under the active REQ IDs.
