# SUNSET COAST — Design Contract

## 1. Requirement register

Covers `docs/GAME_BRIEF.md` (§1–§3), references (`docs/references/ref_art_deco.jpg`, `ref_beach_sunset.jpg`, `ref_boulevard.jpg`), and `public/models/manifest.json`. `[Creative+]` marks 3 low-risk enhancements.

| ID | Source | Observable acceptance criterion | Milestone | Owner | Evidence |
| --- | --- | --- | --- | --- | --- |
| REQ-01 | §1 东侧海岸, `ref_beach_sunset.jpg` | East strip (`X > 14`) renders palm park, three `12m` seawall ramps, drivable sand beach, three stilt lifeguard towers, and sunset ocean under `sunset.hdr`. | M1 | `CoastBuilder` | `m1_beach_tower`, `m1_aerial_layout` |
| REQ-02 | §1 西侧城区, `ref_art_deco.jpg` | West grid (`X < 14`) renders Ocean Drive, avenues, western loop, Central Palm Roundabout, pastel Art Deco blocks, and skyline. | M1 | `CityBuilder` | `m1_facade_detail`, `m1_aerial_layout` |
| REQ-03 | §2 相机相对步行, `player.glb` | `WASD` moves/turns `player.glb` along camera ground forward/right axes (before/after yaw turn), blending `Idle/Walk/Run` grounded (`supportError < 0.08m`). | M1 | `PlayerController` | `player.x/z`, `camForwardDot`, `m1_follow_*` |
| REQ-04 | §2 自由驾驶, `car_*` | `F` within `3.2m` enters/exits vehicles (`WASD` drive/steer); `car_sport`, `car_sedan`, `car_suv`, `car_police` differ in speed/grip and pitch/roll tilt. | M2 | `VehicleSystem` | `player.mode`, `vehicle.activeId`, `m2_entered_car` |
| REQ-05 | §2 手刹漂移与冲滩 | `Space` + steer triggers drift smoke and skid marks; vehicles drive down seawall ramps onto open white-sand beach. | M2 | `DriftFX` | `vehicle.driftActive`, `vehicle.onSand`, `m2_beach_drift` |
| REQ-06 | §2 抢车与市民反应 | Cruising traffic and strolling peds populate streets; `F` near a moving car ejects a fleeing driver and raises Wanted; sirens/speed panic peds. | M3 | `TrafficAndPeds` | `carjack.ejectedCount`, `peds.panickingCount`, `m3_after_chaos` |
| REQ-07 | §2 破坏道具与通缉 | Hitting `prop_hydrant` or `prop_crate` launches props physically with debris and escalates Wanted stars (`1-3`). | M3 | `DestructibleProps` | `props.destroyedCount`, `wanted.stars`, `m3_after_chaos` |
| REQ-08 | §2 警车追逐拦截 | Wanted stars dispatch `car_police` cruisers with sirens that steer around blocks to measurably close separation and flank the player. | M3 | `PolicePursuit` | `police.nearestDistance`, `m3_pursuit_*` |
| REQ-09 | §2 逃脱与逮捕结算 | Outrunning police `> 75m` clears Wanted; staying `< 2.0 m/s` within `12m` triggers Arrest (`被捕`), deducting a fine and respawning on foot (`0` stars). | M3 | `WantedSystem` | `wanted.arrestCount`, `player.cash`, `m3_busted_recovery` |
| REQ-10 | §2 限时送达任务 | `E` inside the Ocean Drive mission ring starts a `45s` delivery with glowing beacon; reaching roundabout drop-off awards `$500`. | M4 | `MissionSystem` | `mission.active`, `player.cash`, `m4_delivery_complete` |
| REQ-11 | §2 全中文 HUD | Chinese HUD shows top-right minimap, top-left cash & Wanted stars, bottom-center `[F]`/`[E]` prompts, and status banners. | M4 | `HudOverlay` | `hud.minimapVisible`, `hud.language`, `m4_hud_initial` |
| REQ-12 | §2 音效, `public/audio/` | Combines `bgm_sunset`, `sfx_engine`, `sfx_siren`, `sfx_crash` with Web Audio tire screech, surf ambience, footsteps, and `H` horn. | M4 | `AudioManager` | `audio.engineActive`, `audio.hornCount` |
| REQ-13 | §1-2 范围与降级 | Excludes firearms, swimming, interiors, multiplayer; clamps bounds (`X <= 100`) and replaces failed loads with same-volume proxies. | M4 | `AssetLoader` | `bounds.outOfWorldCount`, `m4_final_overview` |
| REQ-14 | 回放与回归 | At `?gcaTest=1` (seed `42`, `dt = 1/60s`), `window.__GAME_DEBUG__.advance(frames)` deterministically replays M1-M4 and preserves M1-M3 invariants. | M4 | `DebugBridge` | `replay.deterministic`, `m4_delivery_complete` |
| REQ-15 | `[Creative+]` §1 亮窗, `ref_boulevard.jpg` | Ocean Drive facades project lime pilaster uplights, neon marquees (`CRESCENT`, `CARLYLE`) bouncing onto canopies, and staggered lit windows. | M1 | `CityBuilder` | `m1_follow_before`, `m1_facade_detail` |
| REQ-16 | `[Creative+]` §1 浪花, `ref_beach_sunset.jpg` | Beach driving emits sand spray beside animated surf foam (`X ~ 96`), and knocking `prop_hydrant` triggers a vertical water-geyser jet. | M2 | `DriftFX` | `vehicle.sandSprayCount`, `m2_beach_drift` |
| REQ-17 | `[Creative+]` §2 车灯, `ref_boulevard.jpg` | Occupied cars cast headlight cones and red brake glow (`S`/`Space`); pursuing `car_police` project alternating red/blue flashes onto asphalt. | M2 | `VehicleLights` | `vehicle.headlightsOn`, `m2_entered_car`, `m3_pursuit_closing` |

---

## 2. Visual grammar from references

- **Silhouette and structure**
  - `docs/references/ref_art_deco.jpg` & `docs/references/ref_boulevard.jpg` (Ocean Drive / Roundabout):
    - 3-4 story stepped stucco blocks with curved corners (avoid untextured boxes).
    - Horizontal corner-wrapping eyebrow ledges (`0.9m` projection) at upper floors.
    - Three fluted vertical pilasters rising into stepped parapets + flagpole spires.
    - Triple porthole reliefs, sunburst frieze discs, raised marquees (`CRESCENT`, `CARLYLE`) on canopies, pill-cutout terrace balustrades.
  - `docs/references/ref_beach_sunset.jpg` (East Beach):
    - Lifeguard towers (`4.5 x 4.5m` deck at `Y = +2.4m`) on red X-braced timber stilts.
    - Multi-gabled pitched roofs, teal/yellow/red slat railings, porthole, geometric color panels.
- **Materials and surfaces**
  - Matte pastel stucco (cream, mint, coral, yellow, sky-blue; roughness `0.85`) vs glossy dark glass (`0.12`) and chrome lettering (`0.25`).
  - Worn asphalt (`0.78`) with diagonal parking stalls & green bike lane vs beige sidewalks (`0.82`), soft sand (`0.95`), and wet surf (`0.15`).
  - Vehicle clearcoat (`0.18`) reflects `sunset.hdr`.
- **Lighting and shadows**
  - `public/env/sunset.hdr` (`PMREMGenerator`) with warm sun (`azimuth 125°`, `elevation 11°`, `#ffaa55`) and cool violet sky (`#4b3b75`).
  - Soft PCF shadows (`2048x2048`) cast WNW across Ocean Drive.
  - Ground contact-shadow discs (`groundY + 0.02m`) sit beneath every character, vehicle, and prop.
- **Landmarks and sightlines**
  - Looking East from spawn (`X = -4`) frames palms, ramp gap, central lifeguard tower (`+62, 0`), and sunset horizon (`m1_follow_before`).
  - Looking West along Sunset Cross St (`Z = 0`) frames `CARLYLE` marquee and Central Palm Roundabout (`-56, 0`) rising above blocks (`m4_delivery_complete`).

---

## 3. Asset and space contract

- **Coordinate frame**:
  - Right-handed meters (`1 unit = 1m`), `+Y` Up, `+X` East (Park -> Beach -> Ocean), `-X` West (City), `+Z` South, `-Z` North.
- **Origin & heading**:
  - Manifest `.glb` models use `bottom-center` (`minY = 0.0`) and `+Z` forward.
  - `forward = (sin(yaw), 0, cos(yaw))` (`yaw = 0` -> `+Z` South; `yaw = +PI/2` -> `+X` East).
  - `right = forward × up = (-cos(yaw), 0, sin(yaw))`.
- **District extents & heights**:
  - Playable area: `X ∈ [-130, +100]`, `Z ∈ [-130, +130]`.
  - Road `Y = 0.00m`; sidewalks, park & roundabout island `Y = +0.15m`.
  - Three seawall ramps (`Z = -48, 0, +48`, `X = +14..+34`, `12m` wide): `5%` (`2.86°`) slope `+0.15m` -> `-0.35m`.
  - Beach `Y = -0.35m` (`X ∈ [+34, +96]`); ocean `Y = -0.45m ± 0.18m` (`X > +96`).

### Manifest model bindings (scale `1.0`, pivot `bottom-center`)

- `player` — `/models/player.glb`
  - Bounds: `{ width: 1.733, height: 1.75, length: 0.315, minY: -0.0 }`, clips `Idle/Walk/Run`, `tintableMaterial: "Shirt"`.
  - Support: `groundY` (`+0.15m`); capsule `r = 0.42m` (`0.84m` dia; `1.733m` is T-pose span). Cloned for peds.
  - Fallback: tinted humanoid capsule (`1.733 x 1.75 x 0.315m`).
- `car_sport` — `/models/car_sport.glb`
  - Bounds: `{ width: 2.509, height: 1.134, length: 4.3, minY: 0.0 }`, wheels `r = 0.381m`.
  - Support: `groundY = 0.0m`, footprint `2.509 x 4.300m`; parked at `(-0.8, 0.0, +4.0)` (`yaw = 0`).
  - Fallback: wedge hull + 4 wheel cylinders (`2.509 x 1.134 x 4.3m`).
- `car_sedan` — `/models/car_sedan.glb`
  - Bounds: `{ width: 1.959, height: 1.411, length: 4.5, minY: 0.0 }`, wheels `r = 0.312m`.
  - Support: `groundY = 0.0m`, footprint `1.959 x 4.500m`; traffic + M4 parked at `(-6.0, 0.0, 0.0)` (`yaw = -1.5708`).
  - Fallback: 3-box sedan + 4 wheels (`1.959 x 1.411 x 4.5m`).
- `car_suv` — `/models/car_suv.glb`
  - Bounds: `{ width: 2.118, height: 1.785, length: 4.6, minY: 0.0 }`, wheels `r = 0.357m`.
  - Support: `groundY = 0.0m`, footprint `2.118 x 4.600m`; traffic & beach-parked at `(+45, -0.35, +62)`.
  - Fallback: 2-box SUV + 4 wheels (`2.118 x 1.785 x 4.6m`).
- `car_police` — `/models/car_police.glb`
  - Bounds: `{ width: 2.166, height: 1.832, length: 4.55, minY: 0.0 }`, wheels `r = 0.36m`.
  - Support: `groundY = 0.0m`, footprint `2.166 x 4.550m`; patrols at `(+4, 0, +75)` & `(-56, 0, +40)`.
  - Fallback: B&W cruiser + lightbar + 4 wheels (`2.166 x 1.832 x 4.55m`).
- `prop_hydrant` — `/models/prop_hydrant.glb`
  - Bounds: `{ width: 0.6, height: 0.9, length: 0.465, minY: 0.0 }`.
  - Support: `sidewalkY = +0.15m`, footprint `0.600 x 0.465m`; curb incl. `(-2.2, 0.15, +12.0)`.
  - Fallback: red cylinder + side nozzles (`0.6 x 0.9 x 0.465m`).
- `prop_crate` — `/models/prop_crate.glb`
  - Bounds: `{ width: 0.8, height: 0.8, length: 0.8, minY: 0.0 }`.
  - Support: `sidewalkY = +0.15m`, footprint `0.800 x 0.800m`; curb incl. `(-2.2, 0.15, +16.0)`.
  - Fallback: bevel-trimmed box (`0.8 x 0.8 x 0.8m`).

### Shared & procedural resources

- **Shared non-model assets**:
  - `public/env/sunset.hdr` (procedural sunset sky dome fallback).
  - `public/textures/` (4 sets of 1K PBR maps; `CanvasTexture` fallback).
  - `public/audio/` (`bgm_sunset`, `sfx_engine`, `sfx_siren`, `sfx_crash`; Web Audio synth fallback).
- **Procedural geometry**:
  - Multi-zone ground (`320 x 320m`), `14m` avenues, `3.5m` sidewalks, Central Palm Roundabout (`(-56, 0)`, island `R = 9m`, outer `R = 20m`, `11m` lane).
  - Western loop (`X = -110`), `3` seawall ramps (`12 x 10m`), `3` lifeguard towers (`Z = -60, 0, +60`).
  - Art Deco blocks (`18 x 14 x 11-18m`), skyline (`X < -145`), palms (`r = 0.35m`), umbrellas, surf shader, particles, skid decals.
- **Clearance & reachability**:
  - Widest car (`car_sport`, `2.509m`) clears `14m` roads (`5.5x`), `11m` roundabout (`4.3x`), `12m` ramps (`4.7x`, `5%` grade), and `14-18m` palm gaps.
  - Sidewalks (`3.5m` minus `1.8m` terrace = `1.7m` clear) fit `0.84m` capsule; entry (`3.2m`) & mission (`3.5m`) radii overlap walkable paths.

---

## 4. Simulation and presentation

- **Cold-launch state (`?gcaTest=1`, seed `42`)**:
  - Player at `(-4.0, 0.15, 0.0)`, `yaw = 1.5708` (East), `mode = 'foot'`, `anim = 'Idle'`, `cash = 1000`, `wanted.stars = 0`.
  - Camera `view = 'follow'`, `yaw = 1.5708` (`forward = (1, 0, 0)`), `pitch = -0.18`.
  - Moving `car_sedan` cruises south on Ocean Drive from `(+1.8, 0.0, -6.5)` at `3.8 m/s`.
  - M4 mission pickup at `(-4.0, 0.15, -5.0)`; drop-off at `(-56.0, 0.0, -14.0)`.
- **Input bindings**:
  - `WASD`: camera-relative move on foot / throttle-brake-steer driving.
  - `ShiftLeft`: sprint; `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown` & mouse: camera orbit.
  - `Space`: handbrake drift; `F`: enter/exit/carjack; `E`: accept mission; `H`: car horn.
- **Sole writers & transitions**:
  - `PlayerController`: `player.{x,y,z,yaw,speed,anim,mode}`.
  - `VehicleSystem`: `vehicle.*`, `carjack.*`.
  - `WantedSystem`: `wanted.*` & arrest fines.
  - `MissionSystem`: `mission.*` & delivery rewards.
  - `HudOverlay` & `AudioManager`: read-only consumers.
  - **Exit & recovery**:
    - `F` while driving exits beside left door (`groundY` snapped).
    - Arrest (`speed < 2.0` & `police.nearestDistance < 12` for `3.0s`): `wanted.stars = 0`, deduct `$200`, respawn at `(-4.0, 0.15, 0.0)`.
    - Ocean edge (`X > 100`): rebound velocity west with splash.
- **HUD & camera limits**:
  - Top-left: cash & Wanted stars; top-right: circular minimap (`160px`).
  - Bottom-center: `[F]`/`[E]` prompt & banner; top-center: mission timer.
  - Pitch clamped `[-0.65, +0.25]` rad; spring-arm pulls inward against building AABBs.
- **Assumptions**:
  - `player.glb` clips drive both player and pedestrians via `SkeletonUtils.clone` + `Shirt` tinting.
  - Missing HDR/textures/MP3s in offline runs use deterministic procedural fallbacks without blocking ready state.

---

## 5. Replay interface

At `?gcaTest=1`:
- Seed `42`; auto-`rAF` pauses and steps only via `await window.__GAME_DEBUG__.advance(frames)` (`dt = 1 / 60` s/frame), rendering before resolving.
- `window.__GAME_DEBUG__.setView(name)` snaps synchronously to `"follow"`, `"aerial_overview"`, `"ocean_drive"`, `"beach_ramp"`, `"roundabout"`, or `"pursuit_overhead"`.
- `window.__GAME_DEBUG__.snapshot()` returns dotted JSON fields:
  - `player.{x, y, z, yaw, speed, anim, mode, cash, supportError, camForwardDot, camRightDot}` (m, rad, m/s)
  - `camera.{viewName, yaw, pitch, forwardX, forwardZ}` (rad, unit vector)
  - `vehicle.{activeId, x, y, z, speed, pitch, roll, driftActive, skidMarkCount, smokeCount, sandSprayCount, onSand, headlightsOn, brakeLightsOn, wheelContactError}`
  - `carjack.{ejectedCount}`, `peds.{panickingCount}`, `props.{destroyedCount}`
  - `wanted.{stars, arrestCount, evadeCount}`, `police.{activePursuers, nearestDistance}` (m)
  - `mission.{active, timeLeft, completedCount}`, `hud.{minimapVisible, language, missionLabel}`
  - `audio.{engineActive, hornCount}`, `bounds.{outOfWorldCount}`, `replay.{seed, deterministic}`

---

## 6. Milestone acceptance

- **M1 (Environment & Camera-Relative Movement)** — `REQ-01, REQ-02, REQ-03, REQ-15`
  - Inspect `follow`, `ocean_drive`, `beach_ramp`, `aerial_overview`; walk East (`KeyW`), turn North (`ArrowLeft`), walk North (`KeyW`), strafe East (`KeyD`).
  - Failure: inverted camera axes, floating meshes, or untextured blocks.
- **M2 (Driving, Drift, Beach & Lights)** — `REQ-04, REQ-05, REQ-16, REQ-17`
  - Walk to `car_sport` (`KeyD`, `KeyW`), enter (`KeyF`), drive South (`KeyW`), handbrake-drift left (`Space`+`KeyA`) onto `Z = +48` ramp and sand (`X > 36`).
  - Failure: ramp scrape, missing skid/smoke/sand spray, or unlit lights.
- **M3 (Traffic, Carjacking, Props, Pursuit & Arrest)** — `REQ-06, REQ-07, REQ-08, REQ-09` (+ `REQ-04, REQ-16, REQ-17`)
  - Walk onto Ocean Drive (`KeyW`), carjack moving `car_sedan` (`KeyF`), smash `prop_hydrant` & `prop_crate`, brake so `police.nearestDistance` drops (`> 25m` -> `< 18m`) in `pursuit_overhead`, wait `180` frames for Arrest (`wanted.stars = 0`, `player.cash < 1000`).
  - Failure: passive police, missing ejection, or broken arrest reset.
- **M4 (Mission, Chinese HUD, Audio & Regression)** — `REQ-10, REQ-11, REQ-12, REQ-13, REQ-14` (+ `REQ-03, REQ-04`)
  - Turn North (`ArrowLeft`), walk to pickup (`KeyW`), accept (`KeyE`), enter M4 `car_sedan` (`KeyS`, `KeyF`), honk (`KeyH`), drive West along Sunset Cross St to roundabout drop-off (`(-56, 0, -14)`), verifying `$1500` cash, Chinese HUD, audio, bounds, and determinism.
