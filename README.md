# Stick City — NPC & Unique City Blocks Build

Contains the complete offline Stick City build (`game.js`, `player3d-refinement.js`, `p5.min.js`, `index.html`) plus clean per-update unified patches in `patches/` for merging directly into your main Stick City repository.

## Included Updates (on top of `03-lighting-merge` baseline)
1. **Update #1 (`patches/01-update01.patch`)**: 28-day month / 12-month (336-day, 4 seasons × 3 months) + 7-day cyclical week clock (`worldCalendar()`), 3 street gangs (Gang 1 Purple/Yellow, Gang 2 Black/Red, Gang 3 Olive/Tan), Block #23 (*Parkside Soccer & Dining Commons* at chunk `4, 6`), and first 3 unique NPCs.
2. **Update #2 (`patches/02-update02.patch`)**: Block #24 (*Weekend Night Market & Domino Courtyard* at chunk `-5, 6`), 3 new unique NPCs, weekend night-check radius scaling, summer/gang gun-draw modulation, and gang-branded night-check HUD.
3. **Update #3 (`patches/03-3d-npcs.patch`)**: 9 procedural 3D WebGL NPC meshes (`npc_cap_fitted`, `npc_beanie`, `npc_shades`, `npc_bandana_neck`, `npc_chain`, `npc_apron`, `npc_hair_afro`, `npc_hair_braids`, `npc_hair_fade`) and `appendNpcDetailParts()` in `player3d-refinement.js` + `game.js`.

## Quick Merge / Push
```bash
# Push this repo straight to your new GitHub repository:
git remote add origin https://github.com/<your-user>/stick-city-npc-blocks.git
git push -u origin main

# Or apply all NPC + Block changes onto your existing Stick City checkout:
git apply patches/all-updates-from-baseline.patch
```
