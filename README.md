# VOIDSTRIKE

a tiny first-person shooter i built from scratch in vanilla HTML/CSS/JS. no game engine, no build step, no downloaded assets — open it and it runs.

play it here: https://the-sparsh-shukla.github.io/voidstrike/

## how it works (the short version)

- the arena is a grid of cells in `game.js`. `#` is a wall, `.` is open floor.
- the 3D view is classic raycasting: for every column of pixels the game casts a ray across the grid until it hits a wall. how far the ray travelled decides how tall that wall slice is — near walls are tall, far walls sink toward the horizon. that one trick is the whole "3D".
- wall textures (bricks, metal panels, hazard stripes, purple stone) are 64x64 canvases painted pixel by pixel in code on load. distance shading darkens far walls so they fade into the dark.
- enemies and pickups are billboard sprites — flat pictures that always face you — also painted in code with canvas shapes. a red chaser with horns, a bigger purple brute from wave 2. two walk frames each, swapped as they move.
- every sound is synthesized with WebAudio (oscillators + noise bursts): shots, hits, pickups, wave jingles. no audio files anywhere.
- enemies hunt properly now: blocked by a wall, they pathfind around it with A* over the same grid (see the navigation section in `game.js`), cutting corners only where the way is genuinely clear, and re-route as you move. if they can see you, they skip the route and charge.

so the whole game is three files: `index.html`, `style.css`, `game.js`. comments in `game.js` walk through the raycaster if you want to poke at it.

## controls

| keys | what |
| --- | --- |
| `W` / `↑` | walk forward |
| `S` / `↓` | walk backward |
| `A` / `D` (or `Q` / `E`) | strafe left / right |
| `←` / `→` | turn |
| mouse | click the view to grab pointer-lock look, move mouse to aim |
| click or `Space` | shoot |
| `Shift` | sprint |
| `P` or `Esc` | pause |
| `M` | mute |

on touch screens: left thumb stick moves, drag on the right side of the screen to look, big red button shoots, arrow buttons turn.

no mouse? no problem — arrows turn and `Space` shoots, so it plays fine with keyboard only.

## stuff in the game

- waves of enemies that get faster and tankier the longer you last. wave 2+ adds purple brutes.
- health (+30, red cross boxes) and ammo (+12, yellow boxes) pickups lying around the arena.
- HUD with health bar, ammo, score and wave, a minimap (top right) with you, enemies and pickups, and a hitmarker when a shot lands.
- shooting one enemy twice kills it (chaser = 100 pts, brute = 250). 25 damage a hit.
- enemies genuinely come around your corners now (watch them on the minimap) instead of shoving a wall forever.
- enemies hurt you when they get close, the screen edges flash red, and dying shows your final score with a restart button.

## running it locally

no build step. either open `index.html`, or serve the folder:

```
python3 -m http.server 8000
# then visit http://localhost:8000
```

## notes

this is a from-scratch learning project, not a real game engine thing — the "engine" is maybe 150 lines of raycasting in one file, written to understand how old-school FPS games like Wolfenstein 3D actually drew a 3D world. it will never have multiplayer or fancy graphics, and that's kind of the point.
