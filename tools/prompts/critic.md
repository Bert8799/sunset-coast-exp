# Independent release review

Start with the supplied review_index.json. Use its file list as the evidence inventory. Read the brief and any listed art specification. Use the assertion summaries and consult the full report for input sequences and snapshot details. All PNG screenshots are already attached as direct visual inputs. Inspect them directly with your native vision; do not invoke Python, PIL, ImageMagick, or external shell scripts to inspect, crop, or diff images. Stay inside the evidence directory, including in tmpdir mode. Judge the active milestone. Read each reported requirement alongside its source intent in the brief; for M4 also check the brief for omissions.

Trace each behavioral claim from input sequence and observed state to its expected result. Use captures to judge the visible consequence. Identify the exact frame name, view, assertion path, or step supporting a finding. A single still cannot establish timing or a successful transition.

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
| core_mechanics | Check input, state changes, consequences, recovery, and signs of false or trivial assertions. |
| visual_craft | Inspect exposure, silhouettes, visual hierarchy and contact shadows. Block blank, unreadably dark, or confusing renders. |
| spatial_layout | Compare the play view and a diagnostic view for grounding, orientation, clipping, blocked routes, scale, and framing. |
| ui_clarity | Check required information when it is needed, including overlap, occlusion, contrast, and feedback. Judge only UI due at this milestone. |

Return a single JSON object with exactly ship (boolean), summary (string), scores (the five named numeric axes), and blockers (array). In summary cite the strongest evidence, account for the active IDs, and note any non-blocking replay coverage gaps. Ship requires every axis at least 0.7 and zero blockers. A concrete hard defect blocks even with a high average score.

For each blocker return exactly six nonempty strings. Use dimension for a score axis, issue_category for a concise cause class such as missing_feature, state_transition, asset_fit, layout, rendering, or ui_binding, and requirement_id for the affected active ID. requirement_id MUST exactly match a REQ-xx key in report.requirements. Never use a milestone name (M1, M2, M3, or M4). In symptom cite the specific evidence. Give fix_goal as an observable condition that the same replay can verify. Assign one owner_dir from src/types/, src/world/, src/entities/, src/systems/, src/ui/, or src/main.ts for composition. Return an empty blockers array only for a passing verdict.
