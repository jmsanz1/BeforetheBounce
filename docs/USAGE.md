# Usage

Everything a reviewer needs beyond the one-command start in the [README](../README.md).

## Prerequisites

| Path | Needs |
|---|---|
| Docker | Docker only |
| `python run.py` | Python 3.11+, Node 24+, Git with Git LFS |

The dataset is about 400 MB of Git LFS tracking files. `run.py` clones it into `data/opendata-basketball`, which Git ignores. Nothing in this repository redistributes competition data.

## One command

```bash
python run.py
```

Steps, each skipped when already satisfied:

1. `pip install -e .`
2. clone [SkillCorner/opendata-basketball](https://github.com/SkillCorner/opendata-basketball) into `data/`
3. build the compact caches in `prepared_data/`
4. `npm ci && npm run build` in `frontend/`
5. serve FastAPI on <http://127.0.0.1:8000>

Useful flags:

```bash
python run.py --data-root /path/to/opendata-basketball/data   # reuse an existing clone
python run.py --port 8080 --reload                            # different port, API autoreload
python run.py --setup-only                                    # prepare everything, do not serve
python run.py --skip-install --skip-frontend                  # fastest restart during development
```

`BEFORE_THE_BOUNCE_DATA` is honoured as an alternative to `--data-root`.

## Docker

```bash
docker build -t before-the-bounce .
docker run --rm -p 8000:8000 before-the-bounce
```

The image builds the Vite bundle, clones the dataset with Git LFS, prepares the caches, removes the raw clone, and serves everything from one FastAPI process. A Dockerfile-compatible platform only needs to expose its injected `PORT`.

## Manual steps

```bash
python -m venv .venv
.venv/bin/python -m pip install -e ".[dev]"      # Windows: .venv\Scripts\python.exe
python scripts/prepare_web_data.py --data-root /path/to/opendata-basketball/data
npm --prefix frontend ci
npm --prefix frontend run build
python -m uvicorn backend.main:app --port 8000
```

For frontend development, `npm --prefix frontend run dev` in a second terminal. Vite proxies `/api` to FastAPI.

## Interface

1. Choose three-pointers or all shots, a game, and a missed shot.
2. **Real play** compares the observed possession and the recommended positioning on two synchronized courts. One shared `Still / Playback` control drives both: Still opens on completed player routes, Playback resets to the beginning. The five phase buttons seek both courts to the same frame — Build-up, Landing heatmap, Player routes, Heatmap coverage, Shot & rebound — and they work while the replay is running: the comparison jumps to that phase and keeps playing, with no need to stop first. Heatmap coverage is the one phase that shows its completed state immediately, because the plan is the point. At release both courts zoom to the attacking half. Route steps spotlight one attacker and, on the recommended side, the matched defender. The comparison opens full screen.
3. **Simulations** samples a random landing, or one you click on the court, and resolves a winner.
4. **Play designer** moves any player, applies a coaching profile, and re-simulates.
5. Override any attacker's role with **Rebound**, **Hold** or **Get back**. Roles are exclusive and all five attackers are eligible.
6. Click a player's name to inspect that route and its matched defensive response. Role edits recompute coverage and the metric cards without leaving the phase.

The recommendation always keeps the recorded shot and landing fixed. The modelled winner is reported separately from the real rebounder, and labelled as projected.

## Read-only API

```text
GET /api/health
GET /api/catalog
GET /api/validation
GET /api/analysis/{shot_id}?crashers=0..5
GET /api/analysis/{shot_id}?rebounders=id,id&retreat=id
GET /api/designer/{shot_id}?x=-10.2&y=3.4&profile=balanced
GET /api/designer/{shot_id}?x=-10.2&y=3.4&positions=id:x:y;id:x:y
```

`profile` accepts `aggressive`, `balanced` or `defensive`. Explicit manual roles take precedence over a profile. See [ARCHITECTURE.md](ARCHITECTURE.md) for the request flow.

## Tests

```bash
python -m pytest                   # model, geometry, roles, designer, orientation
npm --prefix frontend test         # presentation and timeline invariants
npm --prefix frontend run build    # type check and production bundle
python scripts/validate.py         # leave-one-game-out evaluation
```

Unit tests use synthetic fixtures and need no dataset. `scripts/validate.py` needs the data.

## Opportunity report

```bash
python scripts/rebound_opportunities.py --profile balanced --summary
```

Estimates expected rebounds under the plan against a holding-at-release baseline, across observed defensive rebounds. Each evaluated game is excluded from the landing reference. These are modelled expectations, not proven conversions. `--limit` exists only for smoke tests and produces an explicitly incomplete report.

## Defensive realism check

```bash
python scripts/measure_defence_realism.py --api http://127.0.0.1:8000
```

Prints release speeds, the measured defensive reaction lag, and the observed
separation distribution against the one the model produces. These are the
numbers quoted in [MODEL_REVIEW.md](MODEL_REVIEW.md). The `--api` part is
optional; without it only the observed statistics are reported.

## Project map

```text
run.py                           one-command setup and server
backend/main.py                  FastAPI catalogue and analysis endpoints
frontend/src/App.tsx             page state and composition
frontend/src/ReboundCanvas.tsx   replay, coverage and probabilistic simulation
frontend/src/PlayDesigner.tsx    draggable counterfactual and profiles
src/beforethebounce/data.py      ingestion and leakage-safe features
src/beforethebounce/landing.py   landing surface, assignments, defender projection
src/beforethebounce/designer.py  expected value and defender translation
src/beforethebounce/model.py     conditional softmax choice model
scripts/prepare_web_data.py      compact cache builder
scripts/validate.py              leave-one-game-out evaluation
scripts/measure_defence_realism.py  defensive-response realism check
tests/                           synthetic unit tests
```
