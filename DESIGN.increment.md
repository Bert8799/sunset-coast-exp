# Sunset Coast — Increment after S4

## Implementation audit

- `src/main.ts` coordinates gameplay and photo mode. `ui/S1Hud.ts` owns the Chinese HUD, prompts and radar. Extend these actual files throughout. Keep the existing camera, audio, lighting, controls and asset viewer.
- `entities/PlayerController.ts` follows terrain each step. The manifest supplies a 1.75 m skinned player with Idle/Walk/Run and tintable Shirt, four wheeled cars and two props. Jump, combat poses, equipment and officer details need original authored or procedural work.
- `entities/PedestrianManager.ts` handles fleeing, collision and vehicle hits. `ai/PoliceDirector.ts` manages pursuit cars. Neither provides persistent foot patrols or loot. `gameplay/WantedSystem.ts` already owns heat, cash and fines.
- `gameplay/DeliveryMission.ts` consumes E at the current focus, including the driven car. The driving HUD hides that option. Purchases and vehicle destruction are new.
- `world/Ocean.ts` already displaces a 130 × 160 grid over 640 × 1280 m with four waves and shades foam. Near-shore sampling and coherent crest motion need improvement.

**Every stage** — Run `npm run typecheck && npm run build`, smoke-test the viewer and replay walk → carjack → pursuit → escape/bust → delivery. Target 60 FPS at 1080p on the base design hardware in each stage’s busiest case. Keep prompts and feedback Chinese. Photo mode must freeze gameplay, suppress actions and restore controls without replaying queued inputs.

### `S5` — Jump, health and combat

**Scope** — Extend `core/Input.ts`, PlayerController and S1Hud. Add `gameplay/Combat.ts` for shared health, attack timing and damage events carrying source and target. In PedestrianManager expose live targets and a single downed transition. Author blended skeletal takeoff, landing, attack, hit and collapse poses. Attach crafted, distinct equipment silhouettes to the hand and match them with vector HUD icons.

**Acceptance** — Space jumps once per grounded press while retaining momentum. Land cleanly on sidewalks, ramps and sand, suppress airborne steps and block midair boarding. In cars Space still drifts. On foot 1/2/3 select rifle/pistol/unarmed. Show the selected icon and 100-point health bar. While pointer-locked, left click attacks toward the center reticle, with held repeat for rifle, single presses for pistol and close punches for fists. First click to lock and unlocked camera drags never attack. Walls block hits. A struck civilian reacts, raises player heat once per incident and stops blocking when down. At zero player health cancel delivery, clear pursuit and respawn healthy at the existing spawn once, without simultaneous arrest. Test repeated attacks in a crowd with bounded effects.

**Existing systems** — Layer poses over the existing mixer and preserve horizontal collision, camera-relative movement and F entry. Reuse civilian vehicle-hit reporting for attribution and WantedSystem for consequences. S6 supplies hostile return damage.

### `S6` — Street patrols and cash drops

**Scope** — Add `ai/FootPatrol.ts` and `gameplay/Pickups.ts`. Share civilian rig cloning, locomotion and sidewalk routes. Place four uniformed officers with tailored caps and badges around the boulevard and west district. Feed sight and distance into the existing wanted update in main. Add radar markers and pooled, illustrated cash bundles.

**Acceptance** — At zero stars patrols walk continuously and leave the player alone. With heat, nearby officers pursue on foot around obstacles, return fire when attacked with clear sight, and break contact behind buildings. Returning to a car preserves pursuit. Officers resume patrol after escape, arrest or respawn. Attacking an officer escalates heat. Each downed civilian or officer, including vehicle casualties, drops one $25 bundle. Walk within 1.5 m to collect once with a Chinese cash toast. Expire after 30 s, cap at 24 and replenish downed agents out of sight. Test a three-star chase with all patrols active and repeated pickups.

**Existing systems** — Keep PoliceDirector’s vehicle quotas and routing. Combine visual contact for escape, preserve vehicle arrest rules and use S5 damage for both sides. Award via `addCash`. Replace main’s cash-delta mission sound inference with explicit delivery outcomes so a pickup cannot turn a timeout into a success cue.

### `S7` — Vehicle damage and roadside services

**Scope** — Extend `vehicles/{InteractionController,VehiclePhysics,VehicleVisuals}.ts`, TrafficManager and PoliceDirector with shared vehicle durability and wreck cleanup. Add `gameplay/Services.ts` and dress two existing accessible `world/ArtDeco.ts` frontages with rounded awnings, neon signage and radar symbols. Place a café counter on Ocean Drive and a garage with a clear west-side pull-in away from mission triggers.

**Acceptance** — Show driving durability. Hard impacts and S5 attacks damage parked, traffic, driven and police cars. Resting contact cannot drain durability. Smoke below 30%. At zero play one pooled flash, burst and crash cue, apply nearby damage once, release any driver to safe ground and route lethal damage through S5. Disable wreck entry, R recovery, lights, sirens and AI immediately. Clear wrecks after 10 s. Test successive explosions during pursuit without stale markers, runaway effects or lost control.

On foot E buys full health for $50 at the café. In a stopped car E restores durability for $100 at the garage. Show action and price before purchase, reject insufficient funds or full meters without charging, and debit once per press. At delivery pickups show and honor E in either mode. Resolve one visible action per press, prioritizing delivery over services. Keep F exit, automatic drop-off and photo Q/E intact.

**Existing systems** — Keep durability on the shared vehicle entity through ownership changes. Reuse manifest models, collision events, S6 attribution, existing cash balance and delivery eligibility. R repositions without healing. Recycle effects and allow normal traffic and police replacement.

### `S8` — Rolling sunset surf

**Scope** — Refine `world/Ocean.ts` with a denser shoreline grid grading smoothly to coarse offshore spacing. Combine shoreward swells and angled chop with horizontal crest displacement, shallow-water attenuation and normals derived from the displaced surface. Drive foam breakup and fading wash from crest steepness and shore depth.

**Acceptance** — From sand level watch several distinct crests travel west, steepen, break and recede. In low-angle photo views verify changing silhouettes, teal troughs and a broken gold reflection like `ref_beach_sunset.jpg`. Toggle T and drive along the surf. No seams, flicker, exposed mesh edges, flooded dry beach or changed vehicle limits. Keep displacement on the GPU and check 1080p performance facing down the entire coastline during pursuit.

**Existing systems** — Retain the ocean update interface, sun, twilight and fog uniforms, shoreline constants, surf audio and collision pushback. Replace coarse sampling within the existing surface and preserve the open horizon.
