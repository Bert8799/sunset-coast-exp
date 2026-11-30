# Builder rules

- Read `docs/GAME_BRIEF.md`, `contracts/DESIGN_CONTRACT.md`, and the active milestone in `contracts/playtest.json` before editing.
- Own all game implementation under `src/`. Implement the assigned requirement IDs and preserve earlier milestones. Keep the independent asset viewer and its entry point working.
- Treat the contracts, manifest, gates, and evidence as read-only. Use the exact asset paths and measured bounds in `public/models/manifest.json`. Follow the supplied art specification.
- Use meters and a right-handed coordinate system with Y up and +Z forward. Derive placement, clearance, collision volumes, and framing from the contract.
- Keep shared protocols in `src/types/`. This directory has no business-module or DOM dependencies.
- Keep scene construction in `src/world/` and entity state in `src/entities/`. Neither imports systems or UI.
- Put rules and transitions in `src/systems/`. Access the world through public interfaces. Keep UI imports and DOM creation or queries out of systems.
- Let `src/ui/` consume read-only snapshots and shared types. Route actions through callbacks. Keep world, entity, and system imports out of UI.
- Wire dependencies and lifecycle in `src/main.ts`. Only the owning module mutates its private state. Use lightweight collision math and exclude heavyweight physics engines.
- Expose `window.__GAME_DEBUG__` as contracted. Test input and frame advancement must exercise the production simulation.
- Deliver code that passes typecheck, build, check:arch, and the milestone browser verification. Resolve each routed blocker at its owner and keep its acceptance criterion intact.
