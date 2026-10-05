# Architecture

## Runtime

The production application is one FastAPI process serving a compiled Vite/React frontend and read-only JSON endpoints. During development, Vite serves the frontend and proxies `/api` to FastAPI.

```text
Browser
  ├─ selectors and view state ───────── frontend/src/App.tsx
  ├─ observed/simulated canvas ──────── frontend/src/ReboundCanvas.tsx
  ├─ positioning maps ───────────────── frontend/src/CourtOverview.tsx
  └─ draggable redesign ─────────────── frontend/src/PlayDesigner.tsx
                         │
                         ▼
FastAPI ─────────────────────────────── backend/main.py
  ├─ data and release features ──────── src/beforethebounce/data.py
  ├─ landing and assignments ────────── src/beforethebounce/landing.py
  ├─ designer transformations ───────── src/beforethebounce/designer.py
  └─ choice model ───────────────────── src/beforethebounce/model.py
```

## Endpoint families

- `GET /api/catalog`: selectable games and missed shots.
- `GET /api/validation`: checked-in leave-one-game-out report.
- `GET /api/analysis/{shot_id}`: observed release scenario, recommendation, tracking, and simulation payload.
- `GET /api/designer/{shot_id}`: counterfactual coordinates, defender responses, recommendation, and value estimates.

Analysis accepts either the default adaptive Real-play recommendation, an explicit `crashers=0..5` count, or explicit `rebounders` and `retreat` IDs. Designer also accepts `positions=id:x:y;...` and the profiles `aggressive`, `balanced`, or `defensive`. Explicit roles override the selected profile.

The analysis payload carries an `orientation` multiplier for observed tracking. Real play uses it for full-court playback, so a possession remains at its recorded basket. Recommended positioning keeps the model's normalized coordinates for every calculation, then mirrors them only for presentation and crops the SVG to the recorded left or right half-court.

## State flow

`App.tsx` owns shot selection, active mode, manual roles, coaching profile, and manual designer coordinates. API results remain immutable view payloads. Canvas components animate those payloads but do not modify the model or observed tracking.

When a designer coordinate changes:

1. The frontend stores the pointer position.
2. `/api/designer` applies the manual positions.
3. Release-time geometry is rebuilt.
4. Unmoved primary defenders are projected from their matched attacker.
5. Landing, roles, routes, expected rebound probability, and possession value are recalculated.
6. The frontend renders the returned coordinated plan.

## Generated data

`scripts/prepare_web_data.py` creates compact release choice sets and tracking windows in `prepared_data/`. The directory is generated, ignored by Git, and never treated as a source file. The raw SkillCorner repository remains outside this repository.

## Deployment

The Dockerfile compiles the frontend, obtains the public data with Git LFS, builds compact caches, removes the raw clone, and starts FastAPI on the platform-provided `PORT`.
