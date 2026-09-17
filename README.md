# Before the Bounce

At shot release, every player already has a different chance of winning a possible miss. **Before the Bounce** estimates those probabilities from the spatial state and searches for a small, feasible offensive repositioning that improves second-chance probability without sending every player to the rim.

This repository is an early, reproducible MVP for the PySport Analytics Cup 2.0 basketball challenge. It uses only the open SkillCorner Liga Endesa ACB 2025/26 dataset.

## What works now

- Builds one 12-option choice set per eligible missed field goal: ten players, offensive team rebound and defensive team rebound.
- Uses only information available at release. Future `rimLoc` and `reboundLoc` values are never model features.
- Fits a transparent regularised softmax choice model implemented with NumPy.
- Produces coherent probabilities that sum to one across all rebound outcomes.
- Estimates each attacker's probability and the team's total offensive-rebound probability.
- Runs a constrained coordinate search while fixing the shooter and one transition-safety player.
- Provides a Streamlit comparison of observed and model-recommended positioning.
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

## Install and run

```bash
python -m venv .venv
.venv\Scripts\activate
python -m pip install -e ".[dev]"
streamlit run streamlit_app.py
```

Run the reproducible leave-one-game-out evaluation:

```bash
python scripts/validate.py
```

Run tests:

```bash
pytest
```

## Method in one paragraph

Each missed, non-fouled field goal with a reliable chance and rebound record becomes a choice set. Candidate features describe release-time geometry: distance and angle to the hoop, distance rank, nearest-opponent separation, matchup separation, inside position, local crowding, shooter status and shot context. A regularised conditional softmax assigns one probability distribution to the ten players plus two team-rebound outcomes. The optimizer moves non-shooting attackers over a small court grid, respects spacing and court boundaries, keeps the farthest attacker as transition safety, and maximizes predicted team offensive-rebound probability with a movement penalty.

## Project structure

```text
streamlit_app.py              interactive observed-vs-recommended demo
src/beforethebounce/data.py   SkillCorner ingestion and leakage-safe features
src/beforethebounce/model.py  conditional softmax choice model
src/beforethebounce/optimize.py constrained local optimizer
src/beforethebounce/viz.py    reusable half-court visualization
scripts/validate.py           leave-one-game-out evaluation
tests/                        synthetic unit tests
```

## Responsible interpretation

The public tracking sample contains ten games, so uncertainty and game-level validation matter more than model complexity. Recommendations are hypotheses under stated assumptions. They should not be described as causal improvements until validated on additional held-out games or through designed coaching experiments.

## License and attribution

Code is released under the MIT License. Data is not redistributed. Credit: SkillCorner Open Data — Basketball and PySport Analytics Cup 2.0.
