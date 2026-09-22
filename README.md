# Before the Bounce

At shot release, every player already has a different chance of winning a possible miss. **Before the Bounce** estimates where the ball is likely to land, assigns distinct and reachable offensive-rebound zones, and models how matched defenders can close those routes without sending every attacker to the rim.

This repository is a reproducible interactive entry for the PySport Analytics Cup 2.0 basketball challenge. It uses only the open SkillCorner Liga Endesa ACB 2025/26 dataset.

## What works now

- Builds one 12-option choice set per eligible missed field goal: ten players, offensive team rebound and defensive team rebound.
- Uses only information available at release. Future `rimLoc` and `reboundLoc` values are never model features.
- Fits a transparent regularised softmax choice model implemented with NumPy.
- Produces coherent probabilities that sum to one across all rebound outcomes.
- Estimates each attacker's probability and the team's total offensive-rebound probability.
- Conditions an empirical landing surface on shot location, shot type, region and three-point status while excluding the selected shot from its own estimate.
- Assigns one to four non-shooting attackers to distinct landing zones, balancing coverage, travel time, spacing and defensive friction.
- Preserves the shooter as a balance player and lets the user choose how many other attackers crash the glass.
- Uses tracked matchup identifiers when available and a one-to-one spatial fallback when they are missing or duplicated.
- Provides a responsive React/Canvas interface, served by FastAPI, with selectors for shot sample, game, missed shot and number of crashers.
- Replays 3.2 seconds of real tracking before release, freezes to reveal the heatmap, recommended zones, travel distances and defensive closures, and then resumes the observed tracking through the real rebound.
- Separates the selected-play replay from a probabilistic laboratory in which every run samples a new landing point and rebound winner.
- Caps each simulated defender's travel by the distance covered at the speed of the matched attacker. A defender may therefore fail to reach the projected closure point.
- Prevents the simulated top-down ball path from crossing the physical segment occupied by the backboard.
- Includes leave-one-game-out validation and unit tests.

The positioning recommendation is explicitly a **model-estimated local counterfactual**, not a causal claim. The selected-play section distinguishes observed tracking from the recommendation shown during the tactical freeze. The probabilistic section is simulated. Transition defence after a rebound commitment is intentionally reserved for a later iteration.

## Interface flow

The web app keeps the complete exploration workflow in one page:

1. **Select the sample and event.** Filter to three-pointers or all shots, choose a game and missed shot, then choose between one and four crashers.
2. **Watch the selected possession.** The ten tracked players move for 3.2 seconds before the release.
3. **Read the tactical freeze.** At release, the court displays the shot-conditioned landing heatmap, one shaded target per active attacker, an arrow from the current position, required travel in metres, and the projected response of each matched defender.
4. **See the real outcome.** Tracking resumes until the observed rebound location and identifies the real rebounder.
5. **Inspect the static decision map.** The same recommendation remains available without animation for closer comparison.
6. **Run probabilistic scenarios.** Each click samples another miss location and winner. Attackers move toward their assigned zones while defenders attempt to close at matched movement speed.

The default showcase is Patty Mills' missed right-corner three in game `184439`, with four crashers. All controls remain editable.

## Data

Do not add the competition data to this repository. Clone it separately:

```bash
git clone https://github.com/SkillCorner/opendata-basketball.git
```

Point the project to the cloned repository's `data` directory:

```powershell
$env:BEFORE_THE_BOUNCE_DATA="C:\path\to\opendata-basketball\data"
```

If this repository sits beside `BasketAnalyticsCup`, the local clone is detected automatically.

## Install and run the web app

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -e ".[dev]"
npm --prefix frontend install
npm --prefix frontend run build
.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
```

Open `http://127.0.0.1:8000`. During interface development, run `npm --prefix frontend run dev` in a second terminal; Vite proxies `/api` to FastAPI.

On Windows, the build-and-run steps are also wrapped by:

```powershell
.\scripts\run_web.ps1 -Python ".venv\Scripts\python.exe" -Port 8000
```

The original `streamlit_app.py` remains available as a legacy fallback. The React/FastAPI app is the primary competition interface.

## API

The browser consumes two read-only endpoints:

```text
GET /api/catalog
GET /api/analysis/{shot_id}?crashers=1..4
```

`/api/catalog` returns the selectable games and missed shots. `/api/analysis` returns the release-time landing surface, offensive assignments, defender projections, pre- and post-shot tracking, observed rebound information and metrics required by both animations.

## Fast shared deployment

The production `Dockerfile` builds the Vite frontend, downloads the public SkillCorner repository with Git LFS, precomputes compact choice and tracking caches, removes the raw clone and serves everything from one FastAPI process. The raw competition data is not committed to this repository.

Connect the GitHub repository to a Dockerfile-compatible host such as Railway and generate a public domain. The host only needs to expose its injected `PORT`; the image startup command already handles it.

For a faster local cold start, prepare the same cache once:

```powershell
.venv\Scripts\python.exe scripts\prepare_web_data.py --data-root "C:\path\to\opendata-basketball\data"
```

The preparation step stores release-time choice sets plus compact tracking windows from 3.2 seconds before each shot to 6 seconds afterwards. These generated files live in `prepared_data/`, are ignored by Git and do not duplicate the raw public repository.

Run the reproducible leave-one-game-out evaluation:

```bash
python scripts/validate.py
```

Run tests:

```bash
pytest
```

## Quality checks

GitHub Actions runs the Python test suite, compiles the backend modules and creates a clean React production build on every push and pull request to `main`. These checks do not download the SkillCorner dataset and therefore finish without committing or duplicating the competition data.

## Method in one paragraph

Each missed, non-fouled field goal with a reliable chance and rebound record becomes a choice set. Candidate features describe release-time geometry: distance and angle to the hoop, distance rank, nearest-opponent separation, matchup separation, inside position, local crowding, shooter status and shot context. A regularised conditional softmax assigns one probability distribution to the ten players plus two team-rebound outcomes. A leave-one-shot-out, shot-conditioned kernel surface estimates where the miss may fall. The assignment layer chooses distinct reachable zones for the requested number of non-shooting attackers, penalising travel, overlap and defensive contact. Defensive matchups come from tracking metadata when possible; otherwise a one-to-one minimum-cost spatial assignment is used. The simulated defender travels no faster than the attacker being closed.

## Project structure

```text
backend/main.py               FastAPI catalogue and shot-analysis endpoints
frontend/src/App.tsx          selectors and page composition
frontend/src/ReboundCanvas.tsx real replay and probabilistic simulation
frontend/src/CourtOverview.tsx static release-time decision map
streamlit_app.py              legacy fallback demo
src/beforethebounce/data.py   SkillCorner ingestion and leakage-safe features
src/beforethebounce/landing.py landing surface, zone assignment and defence
src/beforethebounce/model.py  conditional softmax choice model
src/beforethebounce/optimize.py constrained local optimizer
src/beforethebounce/viz.py    legacy Altair half-court visualization
scripts/prepare_web_data.py   choice-set and full-play tracking cache builder
scripts/validate.py           leave-one-game-out evaluation
tests/                        synthetic unit tests
```

## Responsible interpretation

The public tracking sample contains ten games, so uncertainty and game-level validation matter more than model complexity. Recommendations are hypotheses under stated assumptions. They should not be described as causal improvements until validated on additional held-out games or through designed coaching experiments. The ball animation is a top-down explanatory path rather than a fitted three-dimensional flight model. The current release does not yet optimize the positions of balance players for transition defence; that is the planned second iteration.

## License and attribution

Code is released under the MIT License. Data is not redistributed. Credit: SkillCorner Open Data — Basketball and PySport Analytics Cup 2.0.
