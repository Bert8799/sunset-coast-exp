# Design contract

Target at most 15 KB (roughly 200–300 lines). Group related obligations into 12–20 requirements. Keep one canonical criterion per ID and copy it verbatim into each milestone that uses it.

## Requirement register

| ID | Brief or art reference | Observable acceptance criterion | First milestone | Owning module | Assertion or capture |
| --- | --- | --- | --- | --- | --- |
| REQ-01 | <heading and obligation> | <what the player can see or do> | M1 | <owner> | <step or file> |

## Asset and space contract

Record the coordinate frame, units, origin and forward axis. For every bound asset list the exact manifest ID, runtime path, measured bounds, instance transform, resulting footprint and fallback. For procedural pieces state their purpose and dimensions. Show layout and camera formulas, clearance at constrained passages, support heights and reachable interaction volumes.

## Simulation and presentation

List initial state, bindings, transitions, prerequisites, exit and recovery behavior, owner and read-only consumers. Describe lighting and visual hierarchy, the limits of camera motion and how HUD regions share the viewport. Tie each choice to its source or label it as an assumption.

## Replay interface

At `?gcaTest=1`, fix the seed and advance simulation only through `window.__GAME_DEBUG__.advance(frames)`. Specify the fixed timestep, initial conditions, dotted JSON fields returned by snapshot(), and named camera poses accepted by setView(name). Make capture-ready state observable when these methods resolve.

## Milestone acceptance

For M1 through M4 list the due IDs, write owners, starting state, input sequence, state assertions and named views. Include contrasting outcomes and explain which evidence would reveal a failure. Use the same IDs and evidence names in playtest.json.
