# SUNSET COAST — Design & Build Plan

`Vite + TypeScript + Three.js r174` · 1 unit = 1 m · `+X` = east/ocean, `+Z` = south, `−Z` = north. Baseline: `src/main.ts` is a placeholder; `src/viewer.ts` + `asset-viewer.html` are the asset/showroom acceptance page and must keep building.

## 1. Visual Craft & Atmosphere

**Reference blend.** `ref_art_deco.jpg` → crisp white/cream Art Deco volumes, horizontal eyebrows, rounded corners, seafoam/butter/coral accents, palm silhouettes and a wide boulevard. `ref_beach_sunset.jpg` → low backlit sun over teal water, peach/gold cloud layers, white lifeguard-tower silhouette, pale sand. `ref_boulevard.jpg` → violet dusk, magenta neon marquee, warm café glow, umbrella rows, red taillights. Ship a fixed **golden hour** (sun 8–10° above the ocean) with a **6 s dusk boost** during a 3★ pursuit.

**Palette**

| Role | Values |
|---|---|
| Sky | Zenith `#2E4A7C`, mid `#C98478`, horizon `#FFB98A`, sun core `#FFF0C2`, lit cloud `#F2A47E`, cloud shadow `#A9666E` |
| Water | Deep `#0C3646`, mid `#1B6B76`, shallow `#4FA79A`, foam `#F7EFE0` |
| Sand | Dry `#EAD7B6`, wet `#C6A983`, asphalt `#3A3D42` |
| Facades | Ivory `#F7F1E4`, seafoam `#A6D7C7`, butter `#F3D98C`, coral `#EE9A85`, powder blue `#A8D4E4`, blush `#F2C3BD`, trim `#FBF8EF` |
| Accents | Neon magenta `#FF3B6B`, cyan `#35E6D0`, warm window `#FFC873`, curb yellow `#E4B93F`, bike-lane green `#4D7F5A`, palm green `#2F5B40` |
| Dusk boost | `#453A66` → `#A86F8C` → `#F4A07C`; neon ×1.5, windows ×1.7 |

**Lighting, IBL & post.** `ACESFilmicToneMapping` exposure `0.90`, sRGB output, `PCFSoftShadowMap` 2048. `PMREMGenerator` from `/env/sunset.hdr`; `environmentIntensity 0.72`. Sun: directional `#FFC07A` intensity `2.35`, direction `(0.94, 0.14, 0.31)` — low over the ocean, long shadows toward the city and a specular path on the water. Shadow frustum ±90 m following the player, far `260`, bias `-0.0002`, normalBias `0.02`. Hemisphere fill `#8FA8D6` / `#6B5046` at `0.55`. `FogExp2(#E8A07F, 0.0017)`. Bloom threshold `1.05`, strength `0.20`, radius `0.4`. In golden hour, facades stay non-emissive: warm windows `~0.03`, storefronts `~0.06`, neon signs `~0.75`, streetlight bulbs `~0.20`; the `T` dusk blend raises them smoothly to the bright night values.

**Silhouette & proportion rules.** Player `1.75 m`; doors `2.1 m`; windows `1.2 × 1.6 m`, recessed `0.15 m`; cars `4.3–4.6 m × 1.96–2.51 m` from the manifest. Hotels `3–5` floors, `12–18 m`: ground floor `4.2 m`, upper floors `3.2 m`, eyebrows projecting `0.6–0.8 m`, rounded corner chamfers `1.5–2.5 m`, central stepped parapet fin `1.5–3 m` wide. Lifeguard towers `5.2 m` overall (`1.8 m` stilts + `2.2 m` cabin + `1.2 m` gable), `4 × 4 m` deck. Palms `9–12 m`, `7–9` fronds, canopy `4–6 m`, planted every `10 m` on the promenade. Streetlights `4.5 m`; café umbrellas `2.6 m` diameter; beach umbrellas no taller than `2.2 m`.

**Materials & quality.** `asphalt_01` on roads (repeat every `8 m`), `cobblestone_01` on sidewalks (every `4 m`), `aerial_beach_03` on sand (every `14 m`), `blue_plaster_wall` as a tinted accent on select facades (every `6 m`); anisotropy `8`, normalScale `0.7`. Plaster roughness `0.75`, metalness `0`; glass roughness `0.12`, metalness `0.25`. Merge each block’s shell by material, instance palms/streetlights/umbrellas, pool particles; render through `WebGLRenderer` with `antialias: true`, `powerPreference: 'high-performance'`, cap DPR at `1.75`. Targets: **60 FPS at 1920×1080** (GTX 1660 / M1), `≤ 180` draw calls, `≤ 700k` triangles. At spawn, a reference-faithful screenshot must show hotel eyebrow shadows, palm framing, ocean specular and a lifeguard silhouette.

## 2. Spatial Layout & Landmarks

World: `X ∈ [−220, 160]`, `Z ∈ [−220, 220]`; drivable/playable area ends at `X = 156`.

| Zone | Bounds / Coordinates | Content & Clearances |
|---|---|---|
| **Art Deco West District** | `X ∈ [−210, 18]`, `Z ∈ [−200, 200]` | 3 × 4 city blocks. N–S avenues at `X = −150, −90` (12 m); E–W avenues at `Z = −130, 0, +130` (14 m); 4 m sidewalks with `0.16 m` curbs; 6 m alleys. Hotels front Ocean Drive at `X = 19`. |
| **Palm Roundabout** | Center `(0, 0)`, island `R = 10`, outer `R = 26` | 16 m ring road, fountain and 7-palm crown; joins the 16 m west boulevard and Ocean Drive at `Z = 0`. The plaza replaces that intersection: blocks/sidewalks keep 8 m clear of the outer ring. |
| **Ocean Drive** | Centerline `X = 34 + 2.0·sin(Z/85)`, width `16 m`, `Z ∈ [−210, 210]` | 2 × 3.5 m lanes + 2.5 m green bike lane + 4 m parking/gutter; yellow curb; 4 m west sidewalk and 4 m east promenade. |
| **Seawall & Beach Park** | `X ∈ [48, 72]`, `Z ∈ [−200, 200]`, `Y = 0` | Grass, cobblestone plaza, café kiosks, palm rows; **3 drivable ramps** at `Z = −110, 0, +110`, `16 m` wide, `12 m` long, `1:10` down to sand. |
| **White Sand Beach** | `X ∈ [72, 148]`, `Z ∈ [−205, 205]`, `Y = −1.2` | 76 m open drift zone; 3 lifeguard towers at `Z = −120, 0, +120`, `10 m` clear radius. |
| **Sunset Ocean** | `X > 148`, water `Y = −1.45` | Animated shore foam `X = 148–156`; shallow-water pushback at `X = 156`; visual ocean continues to the horizon. |
| **World Boundaries** | `X = −212`, `Z = ±212`, `X = 156` | Building walls/guardrails west and north/south; dune berms at beach ends; east pushback in surf. No fall-off. |

**Landmarks.** *The Carlyle* at facade `(19, 60)`, `32 × 20 m`, 4 floors `15.2 m`, ivory/seafoam, stepped central fin, magenta roof neon, 8 white café umbrellas at `X = 20–26`. *The Crescent* at `(19, −62)`, `30 × 18 m`, 3 floors `11.8 m`, seafoam/butter, rounded corner and portholes. *Ocean Plaza* at `(19, 128)`, `36 × 24 m`, 5 floors `18.2 m`, coral/ivory with cyan neon. *Roundabout monument* at `(0, 0)`: fountain, neon “SUNSET COAST” arch, 7 palms. *Lifeguard towers* at `(110, −120)`, `(110, 0)`, `(110, 120)`: coral/cream, mint/white, pink/yellow, each with a ramp and flag. *Beach bar* at `(86, 58)`: kiosk, crates, hydrant, delivery pickup. Distant low-poly skyline `30–70 m` tall beyond `X = −160` and `Z > 180`, faded by fog.

**Clearances.** 3.5 m travel lanes, 3 m park paths, 6 m alleys, 6 m intersection corner radius, 1.5 m minimum building setback, 10 m lifeguard keep-out, 6 m clear at intersections, streetlights every `22 m`, ramp shoulders `1 m`. Keep a continuous hotel street frontage with 2–4 m alleys; no 10 m+ blank frontage along Ocean Drive or the west avenues. No building over `20 m` within `120 m` of the shoreline; the beach horizon stays open.

## 3. Core Mechanics & UX

**On foot & camera.** Spawn `(24, 0, 86)` facing `−Z`, hotels left and beach right. Camera-relative `WASD`; walk `3.0 m/s`, `Shift` run `6.4 m/s`, acceleration `20 m/s²`, capsule `r = 0.35 m`, `h = 1.75 m`, max step `0.35 m`. `Idle / Walk / Run` crossfade `0.15 s`; footstep every `0.45 s` walking / `0.30 s` running. Orbit camera with mouse drag or pointer lock; distance `4.5 m`, height `2.1 m`, collision spherecast; smooth auto-recenter behind movement after `0.8 s`; wheel zoom. `Esc` releases pointer lock without pausing or opening a modal; clicking the canvas re-locks.

**Vehicles.** Read manifest wheel nodes/radii and align all four GLBs (`origin: bottom-center`, `+Z` forward). Arcade bicycle model with longitudinal acceleration, Ackermann steering, lateral slip, suspension pitch/roll, brake/headlights, `Space` handbrake. Surface grip: asphalt `1.0`, cobblestone `0.92`, grass `0.85`, sand `0.55` (top speed ×0.65, sand spray). Skidmarks `256` pooled segments, drift smoke `120` pooled billboards.

| Class | Top speed | Accel | Lateral grip | Handbrake grip | Feel |
|---|---|---|---|---|---|
| `car_sport` | 18 m/s (65 km/h) | 6.4 | 8.8 | 0.68 | sharp turn-in, controllable oversteer |
| `car_sedan` | 15 m/s (54 km/h) | 5.2 | 7.4 | 0.84 | balanced all-rounder |
| `car_suv` | 14 m/s (50 km/h) | 4.8 | 6.8 | 0.94 | heavy roll, best sand traction |
| `car_police` | 17 m/s (61 km/h) | 6.0 | 8.2 | 0.76 | high grip, heavy ram mass |

**Interaction & carjacking.** `F` within `3.2 m` enters the nearest vehicle, swaps camera (`8.2 m`, FOV `58°→70°` with speed). A moving target above `2 m/s` is a **carjack**: retain its momentum, eject a tinted `player.glb` driver who flees for `6 s`, and add `+1★`. `R` resets a flipped/stuck car to the nearest road; `H` horn.

**Living city.** 12 waypoint traffic cars with lane offsets and roundabout yielding; 24 sidewalk pedestrians (`SkeletonUtils.clone` of `player.glb`, randomized `Shirt` tint) who flee fast cars and sirens. 24 crates + 12 hydrants: impulse knock-away, hydrant water burst, `+0.5★` per destroyed prop. Delivery: 3 pickup beacons (Carlyle café, middle lifeguard tower, beach bar); `E` accepts, `45–75 s` timer, drop-off beacon, `$250–600`. **Police:** 1★ = 1 unit, 2★ = 3, 3★ = 4 + one flanker. Spawn `80–140 m` ahead; lead-point interception plus `±7 m` pincer offsets, PIT ramming, red/blue lightbars and positional siren. Escape after breaking line-of-sight and staying beyond `120 m` for `8 s`; **Busted** when speed `<1.5 m/s` and a police car is within `6 m` for `3 s`.

**HUD (all Chinese).** Compact navy-glass HUD with thin gold rules (`#F4C96B`) and small condensed type (`"DIN Condensed", "Bebas Neue", "PingFang SC", "Microsoft YaHei", sans-serif`). Top-right: one slim row with three wanted stars (`☆☆☆`) and `$ 0`; below it a single zone/mode row (`海洋大道 · 南滩` / `☀ 黄金落日` / `☾ 霓虹暮色`). Bottom-left: 156–170 px circular north-up minimap with a 1px gold ring, dark navy map, fine road/beach lines, small player arrow and a few landmark dots. Bottom-center: one-line translucent prompt strip (`[F] 上车 / 抢车`, `[E] 接取送达任务`, `[T] 氛围切换`); center banners are slim split-flap strips (`被通缉`, `已甩开`, `送达成功`, `被逮捕`). Full controls live on the loading/pause card, not in a permanent legend. Panels `#0E1626E6`, gold `#F4C96B`, coral `#FF6B7A`, cyan `#39E6D0`.

**Sunset photo mode.** `P` enters a free-camera photo mode from on foot or behind the wheel: gameplay pauses, the HUD fades to a minimal postcard frame, and the camera detaches into a smooth orbit (mouse/pointer lock, wheel zoom, `Q/E` height). `T` switches the current golden-hour/neon-dusk atmosphere for the shot, `Enter` captures the frame to a downloadable PNG via the WebGL canvas, and `P`/`Esc` returns to play. Vehicles keep their lights and hazards; the player character holds the current pose.

**Audio hooks.** `bgm_sunset` loop at `0.45` (ducked to `0.22` in pursuit); `sfx_engine` loop pitched `0.7–1.6` by speed/RPM; `sfx_siren` as 3D `PositionalAudio` on the nearest police car; `sfx_crash` velocity-scaled one-shot; Web Audio procedural tire screech (band-passed noise on slip), ocean surf (low-passed LFO noise, louder near the beach), footsteps and horn. Unlock audio on first click/keypress.

## 4. Build Stages

### `S1` — Sunset World, Art Deco District & On-Foot
**Scope:** `src/core/{Engine,Input,AssetLoader}.ts`; `src/world/{World,Terrain,ArtDeco,Landmarks,Vegetation,Ocean,CollisionWorld}.ts`; `src/entities/PlayerController.ts`; `src/camera/ThirdPersonCamera.ts`; `src/main.ts`; loading overlay in `index.html`. Leave `src/viewer.ts` untouched.
**Acceptance:** `npm run typecheck && npm run build` clean; asset-viewer still works. Spawn at `(50.6, 0, 98.0)`; walk/run the loop Ocean Drive → roundabout → park ramp → beach; capsule blocks buildings/seawall and descends ramps smoothly; `T` toggles golden-hour / neon-dusk atmosphere while `F` remains landmark interaction; normal golden-hour facades stay non-emissive with only low, readable neon; hotel frontage is continuous with no 10 m+ gaps; 3 lifeguard towers, neon signs, animated surf and sunset IBL/shadows visible; 60 FPS at 1080p; no console errors or terrain holes.

### `S2` — Vehicles, Carjacking & Drift
**Scope:** `src/vehicles/{VehicleCatalog,VehiclePhysics,VehicleVisuals,SkidAndSmoke}.ts`; `src/core/InteractionController.ts`; dynamic-obstacle hook in `src/entities/PlayerController.ts`; HUD/speedometer additions in `index.html` and `src/main.ts`.
**Acceptance:** all 4 cars load with manifest-correct wheels and visibly different handling; top speeds stay in the 14–18 m/s range; `F` swaps on foot ↔ driving with smooth camera/FOV; dual headlight beams fade over ~11.5 m and never clip through terrain; brake lights glow red on all cars; the sport car's baked front-wheel steering angle is removed so wheels point straight at `steer = 0`; mouse look uses ~0.0018 yaw / 0.0014 pitch sensitivity with clamped pointer deltas; `W + Space + steer` sustains a real power-slide with skidmarks and tire smoke; sport car can run the boulevard and all classes descend a ramp onto sand with grip/spray change; carjacking a moving sedan ejects a fleeing driver; `R` recovers a flipped car; no chassis jitter at 60 FPS.

### `S3` — Living City, Destruction, Police & Deliveries
**Scope:** `src/ai/{RoadGraph,TrafficManager,PedestrianManager,PoliceDirector}.ts`; `src/world/DestructibleProps.ts`; `src/gameplay/{WantedSystem,DeliveryMission}.ts`; dynamic spawning/hit reporting in `src/core/InteractionController.ts`; HUD additions in `src/ui/S1Hud.ts` / `index.html` / `src/main.ts`.
**Acceptance:** about 14 traffic cars and 26 pedestrians circulate without gridlock; the on-foot player cannot walk through pedestrians; carjacking a moving car raises `1★` and police arrive within `3 s`; police use 2/3/4 units at 1/2/3★ with visible flanking, road-graph routing and close-range box-in; police ramming damps impact momentum instead of bulldozing; escaped and Busted both resolve correctly; hydrants/crates react physically with collision and settling; deliveries use 3 randomized pickup landmarks and a ≥95 m drop-off, accept with `E`, time out in 45–75 s and pay $250–600; only player-aggressor impacts raise wanted heat; 3★ chase holds 60 FPS.

### `S4` — Chinese HUD, Minimap, Photo Mode, Audio & Polish
**Scope:** `src/ui/{Hud,Minimap,PhotoMode}.ts`; `src/audio/AudioManager.ts`; `src/core/{PostProcess,Ambience}.ts`; final tuning of the S1–S3 systems.
**Acceptance:** all player-facing labels, prompts and banners are Chinese (only `$`, `km/h` and gear `D/R` stay as standard symbols); the HiDPI minimap tracks player, roads, beach, delivery target, vehicles and police in real time, with `[N]` radar mode and `[M]` mute feedback; `P` opens the sunset photo mode with free orbit, `T` atmosphere toggle, PNG capture and clean return; audio unlocks on the first gesture and BGM/engine/siren/crash/surf/footsteps/horn/mission cues respond to gameplay; post-processing uses the HDR sanitizer and guards against NaN/Inf black blocks while daytime lights stay low and dusk bloom/neon read like `ref_boulevard.jpg`; `npm run typecheck && npm run build` passes with zero errors; the full loop (walk → carjack → chase → escape/bust → delivery → photo mode) is playable at 60 FPS.
