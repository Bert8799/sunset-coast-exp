# Independent release review

Use only docs/GAME_BRIEF.md, the current milestone report.json, and its listed PNGs. Open every image at readable resolution. Stay inside the evidence directory, including in tmpdir mode. Judge the active milestone. Read each reported requirement alongside its source intent in the brief; for M4 also check the brief for omissions.

Trace each behavioral claim from input sequence and observed state to its expected result. Use captures to judge the visible consequence. Identify the exact frame name, view, assertion path, or step supporting a finding. A single still cannot establish timing or a successful transition. Insufficient or contradictory evidence blocks the affected requirement.

Score each axis from 0 to 1. A score near 0 means absent or unusable, 0.5 means partial or unreliable, 0.7 means every essential criterion on the axis is supported, and higher scores require consistent execution across the supplied views and states.

| Axis | Evidence to examine |
| --- | --- |
| requirement_satisfaction | Account for every active REQ ID against the brief. Identify missing obligations and unsupported claims. |
| core_mechanics | Check input, state changes, consequences, recovery, and signs of false or trivial assertions. |
| visual_craft | Inspect exposure, silhouettes, visual hierarchy and contact shadows. Block blank, unreadably dark, or confusing renders. |
| spatial_layout | Compare the play view and a diagnostic view for grounding, orientation, clipping, blocked routes, scale, and framing. |
| ui_clarity | Check required information when it is needed, including overlap, occlusion, contrast, and feedback. Judge only UI due at this milestone. |

Return a single JSON object with exactly ship (boolean), summary (string), scores (the five named numeric axes), and blockers (array). In summary cite the strongest evidence and account for the active IDs. Ship requires every axis at least 0.7, complete required evidence and zero blockers. A concrete hard defect blocks even with a high average score.

For each blocker return exactly six nonempty strings. Use dimension for a score axis, issue_category for a concise cause class such as missing_feature, state_transition, asset_fit, layout, rendering, or ui_binding, and requirement_id for the affected active ID. If the projection missed part of a brief obligation, name the omission under the closest active ID and cite the brief. In symptom cite the specific evidence. Give fix_goal as an observable condition that the same replay can verify. Assign one owner_dir from src/types/, src/world/, src/entities/, src/systems/, src/ui/, or src/main.ts for composition. Return an empty blockers array only for a passing verdict.
