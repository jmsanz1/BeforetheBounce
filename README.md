# Before the Bounce

At shot release, every player already has a different chance of winning a possible miss. **Before the Bounce** estimates those probabilities from the spatial state and searches for a small, feasible offensive repositioning that improves second-chance probability without sending every player to the rim.

This repository is a reproducible interactive entry for the PySport Analytics Cup 2.0 basketball challenge. It uses only the open SkillCorner Liga Endesa ACB 2025/26 dataset.

## What works now

- Builds one 12-option choice set per eligible missed field goal: ten players, offensive team rebound and defensive team rebound.
- Uses only information available at release. Future `rimLoc` and `reboundLoc` values are never model features.
- Fits a transparent regularised softmax choice model implemented with NumPy.
- Produces coherent probabilities that sum to one across all rebound outcomes.
- Estimates each attacker's probability and the team's total offensive-rebound probability.
- Runs a constrained coordinate search while fixing the shooter and one transition-safety player.
- Provides a React/Canvas decision map and probabilistic replay, served by the Python model through FastAPI.
- Replays 3.2 seconds of real tracking, freezes at release, reveals the recommended routes and then samples a new landing point and rebound winner.
- Includes leave-one-game-out validation and unit tests.

The current optimizer is explicitly a **model-estimated local counterfactual**. It holds defenders fixed and is not a causal claim. Planned research layers include pre-release velocity, an empirical rebound-landing distribution and robust defender-response scenarios.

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

The original `streamlit_app.py` remains available as a temporary fallback.

## Fast shared deployment

The production `Dockerfile` builds the Vite frontend, downloads the public SkillCorner repository with Git LFS, precomputes compact choice and tracking caches, removes the raw clone and serves everything from one FastAPI process. The raw competition data is not committed to this repository.

Connect the GitHub repository to a Dockerfile-compatible host such as Railway and generate a public domain. The host only needs to expose its injected `PORT`; the image startup command already handles it.

For a faster local cold start, prepare the same cache once:

```powershell
.venv\Scripts\python.exe scripts\prepare_web_data.py --data-root "C:\path\to\opendata-basketball\data"
```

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

Each missed, non-fouled field goal with a reliable chance and rebound record becomes a choice set. Candidate features describe release-time geometry: distance and angle to the hoop, distance rank, nearest-opponent separation, matchup separation, inside position, local crowding, shooter status and shot context. A regularised conditional softmax assigns one probability distribution to the ten players plus two team-rebound outcomes. The optimizer moves non-shooting attackers over a small court grid, respects spacing and court boundaries, keeps the farthest attacker as transition safety, and maximizes predicted team offensive-rebound probability with a movement penalty.

## Project structure

```text
backend/main.py               FastAPI catalogue and shot-analysis endpoints
frontend/src/                 React interface and Canvas replay
streamlit_app.py              legacy fallback demo
src/beforethebounce/data.py   SkillCorner ingestion and leakage-safe features
src/beforethebounce/model.py  conditional softmax choice model
src/beforethebounce/optimize.py constrained local optimizer
src/beforethebounce/viz.py    reusable half-court visualization
scripts/prepare_web_data.py   compact deployment-cache builder
scripts/validate.py           leave-one-game-out evaluation
tests/                        synthetic unit tests
```

## Responsible interpretation

The public tracking sample contains ten games, so uncertainty and game-level validation matter more than model complexity. Recommendations are hypotheses under stated assumptions. They should not be described as causal improvements until validated on additional held-out games or through designed coaching experiments.

## License and attribution

Code is released under the MIT License. Data is not redistributed. Credit: SkillCorner Open Data — Basketball and PySport Analytics Cup 2.0.
