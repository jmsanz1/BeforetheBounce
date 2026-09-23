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
- Preserves the shooter as a balance player in automatic selection. Manual role selection can assign any attacker to rebound (up to four), hold position or get back for transition cover.
- Uses tracked matchup identifiers when available and a one-to-one spatial fallback when they are missing or duplicated.
- Provides a responsive React/Canvas interface, served by FastAPI, with selectors for shot sample, game, missed shot and number of crashers.
- Replays 3.2 seconds of real tracking before release, then continues directly to the observed rebound without recommended movement or a tactical pause. Playback supports 0.25×, 0.5×, 0.75×, 1×, 1.25× and 1.5× controls. The displayed 1× uses a 0.75 base rate (the previous 0.75× pace).
- Compares static observed attacker paths from release to rebound with static recommended routes in two supporting diagrams.
- Separates the selected-play replay from a probabilistic laboratory in which every run samples a new landing point and rebound winner.
- Caps each simulated defender's travel by the distance covered at the speed of the matched attacker. A defender may therefore fail to reach the projected closure point.
- Prevents the simulated top-down ball path from crossing the physical segment occupied by the backboard.
- Includes leave-one-game-out validation and unit tests.

The positioning recommendation is explicitly a **model-estimated local counterfactual**, not a causal claim. The selected-play video contains observed tracking only; static observed and suggested maps are shown separately. The probabilistic section is simulated. Transition cover is an illustrative, reachable movement towards half court in separate lanes; transition points conceded are not estimated.

## Interface flow

The web app keeps the complete exploration workflow in one page:

1. **Select the sample and event.** Filter to three-pointers or all shots, choose a game labelled home team – away team, and a missed shot. Team names come from the public dataset match metadata bundled in `backend/matches.json`.
2. **Watch the real play.** Tracking runs continuously from 3.2 seconds before release through the actual rebound. Pause, slow motion and restart controls remain available. The recommendation never moves players in this video.
3. **Compare actual and suggested positions.** Two compact, printed-style maps are stacked to the right of the video, with observed movement above recommended positioning. Actual arrows follow each attacker's measured path, clipped and interpolated at release and rebound; missing tracking is labelled rather than replaced with recommendations. Suggested arrows connect release positions to assigned target zones. Colours and numbered player keys match across the maps.
4. **Experiment in the larger simulation lab below.** Set each player to Rebound, Hold or Get back in the recommended map, or select an automatic group of one to four crashers in the laboratory. Manual selections can include zero rebounders. The optimizer assigns zones to exactly the selected rebounders; Get back uses a travel-budget-limited half-court cover heuristic, and Hold stays at release. The recommendation and simulation update without restarting the observed video. The simulation first reveals the heatmap, then routes, demonstrates movement and returns to release; after a brief pause it runs the sampled rebound race.

On narrow screens, the video sits above the two supporting diagrams. Canvas rendering follows display pixel density and preserves the same horizontal and vertical coordinate scale.

Broadcast tracking measures player centres rather than feet. For classified threes close to the line, the shooter marker has a small, explicitly labelled presentation offset. A white anchor retains the measured position. Model inputs, recommendations, tracking and outcome data are unchanged.

Frontend presentation checks (Node 24+): `node --test frontend/tests/presentation.test.mjs`.

An explicit empty `rebounders=` selection means nobody crashes. Without that parameter the model chooses the specified number automatically. Manual selection takes precedence over the count.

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

The React/FastAPI app is the only competition interface.

## API

The browser consumes two read-only endpoints:

```text
GET /api/catalog
GET /api/analysis/{shot_id}?crashers=0..4
GET /api/analysis/{shot_id}?rebounders=player_id,player_id&retreat=player_id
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
src/beforethebounce/data.py   SkillCorner ingestion and leakage-safe features
src/beforethebounce/landing.py landing surface, zone assignment and defence
src/beforethebounce/model.py  conditional softmax choice model
src/beforethebounce/optimize.py constrained local optimizer
scripts/prepare_web_data.py   choice-set and full-play tracking cache builder
scripts/validate.py           leave-one-game-out evaluation
tests/                        synthetic unit tests
```

## Responsible interpretation

The public tracking sample contains ten games, so uncertainty and game-level validation matter more than model complexity. Recommendations are hypotheses under stated assumptions. They should not be described as causal improvements until validated on additional held-out games or through designed coaching experiments. The ball animation is a top-down explanatory path rather than a fitted three-dimensional flight model. The current release does not yet optimize the positions of balance players for transition defence; that is the planned second iteration.

## License and attribution

Code is released under the MIT License. Data is not redistributed. Credit: SkillCorner Open Data — Basketball and PySport Analytics Cup 2.0.
