# SUNSET COAST — Technical & Game Design Plan

## 1. Visual Craft & Atmosphere
- **Reference Targets**: Blend sunny South Beach Art Deco geometry (`ref_art_deco.jpg`), golden-hour lifeguard beach (`ref_beach_sunset.jpg`), and twilight neon café ambience (`ref_boulevard.jpg`) into a unified golden-to-dusk Miami South Beach sandbox.
- **Color Palette**:
  - Sky & Sun: Zenith `#415274` → Mid `#c97b74` → Horizon `#ffb48a`, sun disc/halo `#ffe6a8`, golden-hour water `#1f6f78`→`#0e3b49` with `#ffd59e` specular path.
  - Art Deco Facades: Warm ivory `#f6f1e7`, seafoam mint `#a8d8c9`, buttercream `#f4dc8d`, coral peach `#ef9b86`, powder blue `#a8d5e5`.
  - Neon & Accents: Hot coral neon `#ff2e63`, cyan `#38f2e6`, warm café windows `#ffcf77`, yellow road curb `#e6b83a`, bike-lane green `#4a7c59`.
- **Lighting, IBL & Post-Processing**:
  - `THREE.ACESFilmicToneMapping` (exposure `1.05`), `PMREMGenerator` from `/env/sunset.hdr` (`envMapIntensity = 0.85`).
  - Low-angle directional sunset key (`#ffbb7a`, intensity `2.6`, `2048×2048` PCFSoft shadows covering camera frustum) + hemisphere fill (`#8fa8d6` sky / `#6b5046` ground, `0.65`) + localized emissive neon/window glow (`UnrealBloomPass`: threshold `0.88`, strength `0.42`, radius `0.35`).
  - Dynamic **Golden-to-Dusk cycle** (optional slow drift or twilight shift on high wanted level): warm café windows and neon marquees intensify as ambient cools.
- **Silhouette, Proportion & Material Rules** (`1 unit = 1m`, `+Y` up):
  - Player `player.glb` (`1.75m` tall) sets human scale; cars `4.3–4.6m × 1.96–2.51m`.
  - Art Deco buildings (`2–5` floors, `8–20m` tall): rounded corner chamfers, horizontal eyebrow sunshades (`0.7m` overhang per floor), stepped central parapet fins, recessed ground arcades with striped café awnings/umbrellas, rooftop neon signs & porthole cutouts.
  - Lifeguard towers (`5.2m` tall on `1.8m` stilts): white cabin, multi-gable roof, colorful geometric Bauhaus panels.
  - Ground/wall PBR from `/textures/{asphalt_01,cobblestone_01,aerial_beach_03,blue_plaster_wall}/*_1k.jpg` (`anisotropy = 8`, tiled `10m` per repeat).
- **Quality Targets**: `60 FPS` desktop WebGL2, `< 120` draw calls via instanced palms/streetlights/props and merged static block geometry, crisp silhouettes against the sunset horizon.

---

## 2. Spatial Layout & Landmarks
World spans **`480m (X) × 480m (Z)`** (`X ∈ [-240, 240]`, `Z ∈ [-240, 240]`), centered at the Palm Roundabout `(0, 0)`:

| Zone | Coordinates | Key Features & Clearances |
|---|---|---|
| **Art Deco West District** | `X ∈ [-210, -18]`, `Z ∈ [-190, 190]` | `3×3` city grid of `10m`-wide avenues (`2` lanes) + `4m` raised sidewalks (`+0.16m`); Art Deco hotels (*The Carlyle*, *Crescent*, *Ocean Plaza*) with outdoor cafés & neon marquees; alleyways (`6m` clear). |
| **Central Palm Roundabout** | Center `(0, 0)`, `R_inner=12m`, `R_outer=26m` | `14m`-wide circular roadway, palm-crowned island fountain monument; connects West main boulevard (`Z=0`), North-South Ocean Drive (`X=36`), and East Beach Ramp. |
| **Ocean Drive Boulevard** | `X ∈ [28, 44]`, `Z ∈ [-210, 210]` | Winding `14m`-wide 2-lane coastal avenue (`X` curves `34→46→34`), yellow curbs, `2.5m` green bike lane, `5m` palm-lined promenade. |
| **Seawall & Beach Park** | `X ∈ [48, 74]`, `Z ∈ [-210, 210]` | Coastal grass park with cobblestone plaza, café kiosks, and **3 wide driveable seawall ramps** (`14m` wide, `1:10` slope at `Z = -110, 0, +110`) descending from `Y=1.2m` down to sand `Y=0.0m`. |
| **Open White Sand Beach** | `X ∈ [74, 155]`, `Z ∈ [-220, 220]` | `80m`-wide obstacle-free sand drift zone; **3 colorful Lifeguard Towers** (`X=112, Z=-125 / 0 / +125`) spaced cleanly for high-speed slaloms. |
| **Sunset Ocean & Horizon** | `X > 155` (shoreline) | Animated custom-shader ocean (`Y = -0.35m`) with rolling foam waves along `X ≈ 152–158`, buoys/shallow-water pushback at `X=158`, distant skyline silhouettes to the North/West. |
| **World Boundaries** | `X=-215`, `Z=±215`, `X=158` | Low seawalls/guardrails/building blocks on W/N/S; shallow surf bounce-back on East (`X=158`) so players never fall off-world. |

---

## 3. Core Mechanics & UX
- **On-Foot & Camera**:
  - Camera-relative `WASD` movement (`Walk 3.2 m/s`, `Shift` `Run 6.8 m/s`), smooth yaw slerp toward movement vector, `AnimationMixer` crossfade (`0.18s`) between `Idle`, `Walk`, `Run` on `/models/player.glb` (shirt tinted `#ff6b6b` or random citizen palette for NPCs).
  - Mouse-drag / pointer-lock or smooth auto-behind third-person orbit camera (`distance 4.5m` on foot, `7.5–9.0m` driving with speed-based FOV `58°→70°` and spring lag).
- **Vehicle Physics, Drift & Carjacking**:
  - Loads `/models/{car_sport,car_sedan,car_suv,car_police}.glb` using wheel node metadata from `manifest.json` (`wheel_fl/fr/rl/rr`) for steering angle, rolling rotation, and ground contact.
  - Distinct tuning per class: `sport` (top `38 m/s`, high grip/oversteer drift), `sedan` (`28 m/s`, balanced), `suv` (`26 m/s`, heavier suspension roll, stronger sand traction), `police` (`34 m/s`, high acceleration & ram mass).
  - 2D arcade-sim chassis dynamics: longitudinal accel/brake, Ackermann steering, `Space` handbrake reducing rear lateral friction for controllable drifts, chassis pitch/roll spring, persistent tire skidmarks + billboard drift smoke particles, surface drag differences (asphalt vs. beach sand spray).
  - **Entry & Carjacking (`F`)**: Within `3.2m` of any vehicle, `F` enters parked cars or **carjacks moving traffic**—stopping the car briefly, ejecting the AI driver who sprints away in panic, and triggering `+1★` Wanted.
- **Living City, Police Chase & Missions**:
  - **Traffic & Pedestrians**: `12–16` waypoint-following road cars (yield at intersections/roundabout) and `20–30` sidewalk pedestrians (`player.glb` clones with randomized `Shirt` tints) who flee perpendicular to fast approaching cars or sirens.
  - **Destructible Props**: Instanced/pooled `prop_hydrant.glb` (bursts water-spray particles on impact) and `prop_crate.glb` scattered near curbs/alleys; rigid impulse knock-away on hit + `+Wanted` heat.
  - **Active Police Pursuit (`1★–3★`)**: Spawn `car_police` units ahead/flanking on road graph; active pursuit steering uses **lead-point interception + multi-unit pincer flanking** (left/right offset approaches) plus off-road sand chase capability, flashing red/blue lightbars, and pit-maneuver ramming. Escape by breaking line-of-sight and staying outside pursuit radius (`110m`) until cooldown clears; **Busted** triggers if pinned at `< 1.5 m/s` for `3.0s` while surrounded (`< 7m`).
  - **Timed Delivery Jobs**: Golden beacon zones at iconic cafés/lifeguard towers; press `E` to accept a `45–75s` timed drop-off across town for `$250–$600` reward.
- **HUD & Hybrid Audio (All Chinese UI)**:
  - Top-right: `★` Wanted Stars (pulsing red/blue when chased), `$` Cash counter, active mission timer/objective.
  - Bottom-left: **Live rotating/north-up canvas Minimap** showing roads, beach, player arrow, delivery marker, and flashing police blips.
  - Bottom-right / Center-bottom: Speedometer (`km/h`) + gear/drift indicator when driving; contextual `[F] 上车 / 抢车`, `[E] 接取送达任务` prompts; Busted/Escaped/Mission banner overlay.
  - Audio: `/audio/bgm_sunset.mp3` (looping chill synthwave), `/audio/sfx_engine.mp3` (pitch-modulated by RPM/speed), `/audio/sfx_siren.mp3` (3D distance-attenuated police pursuit), `/audio/sfx_crash.mp3` (impact velocity scaled) + **Web Audio API** procedural tire screech (filtered noise on slip angle), ocean surf (low-passed LFO pink noise near `X > 90`), footsteps, and `H` car horn.

---

## 4. Build Stages (`S1–S4`)

### `S1` — Sunset World, Art Deco District & On-Foot Exploration
- **Scope**:
  - `src/core/{Engine.ts,AssetLoader.ts,Input.ts}`: WebGLRenderer, ACES tone mapping, `sunset.hdr` IBL, sky dome, directional sun + shadows, resize/loop.
  - `src/world/{TerrainBuilder.ts,OceanShader.ts,ArtDecoBuilder.ts,Landmarks.ts}`: road network + roundabout + seawall ramps + beach sand + animated ocean + Art Deco pastel blocks with neon signs/awnings + 3 lifeguard towers + instanced palms/streetlights.
  - `src/entities/PlayerController.ts` & `src/physics/WorldCollider.ts`: `player.glb` camera-relative `WASD`/`Shift` movement, `Idle/Walk/Run` blending, third-person orbit camera, `three-mesh-bvh` / AABB building & seawall collisions.
- **Acceptance**: `npm run build` clean; player walks/runs smoothly across Ocean Drive, roundabout, ramps, and beach at `60 FPS` with sunset HDRI reflections, animated waves, and zero clipping through buildings/walls.

### `S2` — Vehicles, Carjacking & Drift Physics
- **Scope**:
  - `src/vehicles/{VehicleCatalog.ts,VehiclePhysics.ts,VehicleVisuals.ts,SkidAndSmoke.ts}`: load all 4 car GLBs with manifest wheel alignment, suspension pitch/roll, headlights/brake lights, handbrake drift mechanics, sand vs. asphalt grip, skidmarks & smoke pool.
  - `src/core/InteractionController.ts`: `F` enter/exit nearest vehicle, camera zoom/FOV transition, vehicle-to-building/prop impulse collisions.
- **Acceptance**: All 4 vehicle types drive with noticeably distinct handling; drifting leaves tire marks and smoke; driving down seawall ramps onto the white sand beach kicks up sand drag/spray; `F` smoothly swaps between on-foot and driving.

### `S3` — Living City, Destructibles, Police Pursuit & Delivery Missions
- **Scope**:
  - `src/ai/{RoadGraph.ts,TrafficManager.ts,PedestrianManager.ts,PoliceDirector.ts}`: cruising traffic (carjackable with driver ejection + `+1★`), fleeing/strolling pedestrians, `car_police` active interception + flanking + lightbars + Escape/Busted state machine.
  - `src/world/DestructibleProps.ts`: `prop_hydrant` (with water burst) & `prop_crate` knockback physics.
  - `src/gameplay/{WantedSystem.ts,DeliveryMission.ts}`: wanted escalation/cooldown, timed delivery pickup/dropoff beacons & cash rewards.
- **Acceptance**: Carjacking a moving sedan ejects the NPC and triggers `1★`; 2+ police units actively close distance, flank, and can pin/bust the player or be outrun; hitting hydrants/crates sends them flying; completing a delivery awards cash.

### `S4` — Chinese HUD, Live Minimap, Hybrid Audio & Visual Polish
- **Scope**:
  - `src/ui/{HudOverlay.ts,Minimap.ts}`: full Chinese HUD (cash, wanted stars, speedometer, context prompts, mission/busted banners) + live canvas minimap rendering roads, beach, player, delivery target, and police blips.
  - `src/audio/AudioManager.ts`: MP3 playback (`bgm_sunset`, `sfx_engine`, `sfx_siren`, `sfx_crash`) + Web Audio procedural tire screech, ocean waves, footsteps, and `H` horn with safe browser autoplay unlock.
  - `src/core/PostProcess.ts`: `EffectComposer` + `UnrealBloomPass` tuning for sunset neon/taillights and final draw-call/FPS optimization.
- **Acceptance**: Complete Chinese UI & minimap update in real time; engine pitch, drift screech, sirens, surf, and BGM respond dynamically to gameplay; `npm run typecheck && npm run build` passes with zero errors and visually matches `docs/references/`.
