# Before the Bounce

At shot release, every player already has a different chance of winning a possible miss. **Before the Bounce** turns that moment into a coaching decision: where is the rebound likely to land, who should attack it, and who should protect the transition?

This repository is a reproducible interactive entry for the PySport Analytics Cup 2.0. It uses only the public SkillCorner Liga Endesa ACB 2025/26 dataset and presents all recommendations as model-estimated counterfactuals, not causal claims.

## What the application does

- Presents actual and recommended movement on two aligned courts, with one shared still/playback presentation, synchronized playback, and selectable phase snapshots.
- Replays the real possession from 3.2 seconds before release through the observed rebound, with the release-time heatmap and observed routes revealed before the outcome.
- Estimates a shot-conditioned landing surface without using future rebound information.
- Assigns distinct, reachable offensive-rebound zones while accounting for travel, spacing, defenders, and transition safety.
- Compares plans with zero through five rebounders in Real play, then recommends the fewest players whose expected rebound probability is within one percentage point of the maximum.
- Compares expected possession value with and without the modelled offensive-rebound continuation.
- Gives offensive-rebound probability the same prominence as expected points.
- Simulates a random rebound or lets the user choose where the ball will land.
- Provides a Play Designer in which every player can be dragged and matched defenders respond automatically.
- Recalculates the plan under three coaching profiles:
  - **Aggressive:** all five attackers rebound.
  - **Balanced:** two rebounders, two players getting back, and one holding.
  - **Defensive:** one rebounder and four players getting back.
- Keeps the observed replay separate from every recommendation and simulation.

## Interface

1. Select three-pointers or all shots, a game, and a missed shot.
2. Use **Real play** to compare the observed possession and recommended positioning side by side. One shared `Still / Playback` selector controls both courts. Still opens the complete Player routes snapshot; Playback resets both courts to the beginning. When paused or in Still, every central phase button shows that phase's first frame. Only entering Still defaults to the final Player routes overview, with all routes visible. At release, both views focus on the active half court and isolate one assigned mover at a time while everyone else fades into the background. The comparison can also be opened full screen. The recommendation keeps the recorded shot and landing fixed while projecting attacker and defender movement, then identifies the modelled winner of that counterfactual race separately from the real rebounder.
3. Use **Simulations** to sample a random or chosen rebound landing and winner.
4. Use **Play designer** to move players, select a coaching profile, and simulate the redesigned possession.
5. Override any attacker's role with **Rebound**, **Hold**, or **Get back**. Roles are mutually exclusive and any of the five attackers may rebound.

## Method in brief

Each eligible miss becomes a 12-option choice set: ten players plus offensive and defensive team rebounds. A regularised conditional softmax estimates the rebound winner from release-time geometry. A shot-conditioned empirical surface estimates landing probability. The assignment layer selects distinct reachable zones and balances landing mass, travel, overlap, and defensive friction.

Play Designer evaluates free pointer coordinates through 0.75 m spatial cells and rebuilds the release geometry after manual moves. `Get back` players cover the most dangerous release-time outlet lanes. Expected points are:

```text
P(make) × shot value
+ P(miss) × P(OREB | miss) × observed points after an offensive rebound
```

See [methodology](docs/METHODOLOGY.md) for assumptions, leakage controls, defender movement, and limitations.

## Validation

The checked-in leave-one-game-out evaluation covers 655 shots across 10 held-out games:

| Metric | Model | Baseline |
|---|---:|---:|
| Choice log loss | 2.242 | 2.485 uniform |
| Top-one rebound winner | 16.5% | 8.3% uniform |
| Team-OREB Brier score | 0.217 | 0.223 prevalence |

These are modest out-of-game gains on a small public sample, not production-level validation. Player height and external player data are deliberately excluded. Player-specific rebounding talent is postponed because ten games with mostly different teams cannot separate ability from opportunity and role credibly.

## Data

Do not add competition data to this repository. Clone it separately:

```bash
git clone https://github.com/SkillCorner/opendata-basketball.git
```

Point the project to its `data` directory:

```powershell
$env:BEFORE_THE_BOUNCE_DATA="C:\path\to\opendata-basketball\data"
```

If this repository sits beside `BasketAnalyticsCup`, the local data clone is detected automatically.

## Install and run

Requirements: Python 3.11+ and Node.js 24+.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e ".[dev]"
npm --prefix frontend install
npm --prefix frontend run build
.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
```

Open `http://127.0.0.1:8000`.

For frontend development, run `npm --prefix frontend run dev` in another terminal. Vite proxies `/api` to FastAPI. Windows users can also use:

```powershell
.\scripts\run_web.ps1 -Python ".venv\Scripts\python.exe" -Port 8000
```

## API

```text
GET /api/catalog
GET /api/validation
GET /api/analysis/{shot_id}?crashers=0..5
GET /api/analysis/{shot_id}?rebounders=id,id&retreat=id
GET /api/designer/{shot_id}?x=-10.2&y=3.4&profile=balanced
GET /api/designer/{shot_id}?x=-10.2&y=3.4&positions=id:x:y;id:x:y
```

The API is read-only. `profile` accepts `aggressive`, `balanced`, or `defensive`. Explicit manual roles take precedence over a profile.

## Tests and reproducibility

```powershell
.venv\Scripts\python.exe -m pytest
node --test frontend/tests/presentation.test.mjs
npm --prefix frontend run build
.venv\Scripts\python.exe scripts\validate.py
```

Use `scripts/validate.py --json` for the machine-readable validation report.

The app now selects observed **defensive rebounds** as offensive-rebound opportunities. The shooter may crash after half the estimated ball flight; that estimate uses only shot distance and a fit from 485 valid local tracking trajectories. To estimate opportunities across the full defensive-rebound sample, run `python scripts/rebound_opportunities.py --profile balanced --summary` (also accepts `aggressive` and `defensive`). This reports expected rebounds under the plan and under a holding-at-release baseline, not proven conversions. Each evaluated game is excluded from the landing reference; all outcomes remain in training/reference data. Use `--limit 2` only for an explicitly incomplete smoke test. See [methodology](docs/METHODOLOGY.md).

```powershell
.venv\Scripts\python.exe scripts\prepare_web_data.py --data-root "C:\path\to\opendata-basketball\data"
```

The command above prepares the compact local cache. Generated caches live in `prepared_data/` and are ignored by Git.

## Deployment

The production `Dockerfile` builds the Vite frontend, downloads the public dataset with Git LFS, prepares compact caches, removes the raw clone, and serves the application from one FastAPI process. A Dockerfile-compatible platform only needs to expose its injected `PORT`.

## Project map

```text
backend/main.py                  FastAPI catalogue and analysis endpoints
frontend/src/App.tsx            page state and composition
frontend/src/ReboundCanvas.tsx  replay and probabilistic simulation
frontend/src/PlayDesigner.tsx   draggable counterfactual and profiles
src/beforethebounce/data.py     ingestion and leakage-safe features
src/beforethebounce/designer.py expected value and defender translation
src/beforethebounce/landing.py  landing surface and role assignments
src/beforethebounce/model.py    conditional softmax choice model
scripts/prepare_web_data.py     compact cache builder
scripts/validate.py             leave-one-game-out evaluation
tests/                          synthetic unit tests
```

## Documentation

- [Current project state](docs/PROJECT_STATE.md)
- [Architecture and API flow](docs/ARCHITECTURE.md)
- [Methodology and limitations](docs/METHODOLOGY.md)
- [Decision log](docs/DECISIONS.md)
- [Lessons learned](docs/LESSONS.md)
- [Competition criteria](docs/COMPETITION.md)
- [Changelog](CHANGELOG.md)

## License and attribution

Code is released under the MIT License. Competition data is not redistributed. Credit: SkillCorner Open Data — Basketball and PySport Analytics Cup 2.0.
