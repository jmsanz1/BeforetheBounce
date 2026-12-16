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

The top bar switches between two screens. **Why it matters** opens first; **Decision lab** holds the three views below and has its own address, `/#lab`.

0. **Why it matters** is a one-screen dashboard of what the ten games say before any model: three cards, each a plain-language takeaway, two or three numbers and one small chart. **1 The opportunity**: defensive and offensive rebounds of a team's misses, contested or unchallenged, with the share of the unchallenged ones that fighting would win (a ceiling) carried over to the offensive bar. **2 How it is won**: match the defense where the ball comes down; the offensive-rebound rate by attackers minus defenders in the hot zone, where 75% of rebounds of that shot type and side land; its details compare four ways of counting bodies. **3 The risk**: worth chasing, keep one back against the break; the value of an offensive rebound against the rival's transition points by attackers back, with a worked example in its details. **Details** on a card opens the full evidence with intervals; Escape or a click outside closes it. Hover a bar for its exact value and sample. Nothing on this screen is a model output.
1. The lab fits one screen. Two views (Real play, Whiteboard) sit in a fixed bar above it; **How to use** walks through both. In Real play, filter by shot type (Threes, Mid-range, Close shots or All shots; close means a two from under 3m) and by who got the rebound (Defensive, Offensive or All rebounds), then choose a game and a miss at the top of the left column. It opens on threes the defense rebounded; all 655 misses are there, so the plays the attack won show how the plan compares when the real positioning worked, which also holds the plan's offensive-rebound chance and landing coverage, the plan in one sentence, any warning, the player roles and **+ Model details**, one dialog with three tabs: **Why this plan** (the reasoning, long rebounds, the full metrics), **Assignments** and **Model checks**. Escape or a click outside closes it. **How to use**, beside Data & method on the lab, is a ten-step guided tour, one step per control: it dims the screen, lights one control at a time (the play picker, the two courts and their phases, the top strip, the playback controls, the count buttons, the roles, Edit positions, dragging in Edit, then the Whiteboard panel and courts), switches to the view each step needs and says what to do there. Next, Back, the arrow keys or a click anywhere move through it; Skip or Escape closes it.
2. **Real play** compares the observed possession and the recommended positioning on two synchronized courts. Each court shows its team odds (Offense / Defense), and the line under the cards names the plan's most likely rebounder and why. The five phase buttons seek both courts to the same frame — Build-up, Landing heatmap, Player routes, Heatmap coverage, Shot & rebound — and they work while the replay is running: the comparison jumps to that phase and keeps playing, with no need to stop first. Player routes stops on every route at once, with names and no shares; ▶ carries on from there, and a role or spot changed while it is shown redraws the new routes in place. Heatmap coverage also shows its completed state immediately, because the plan is the point. At release both courts zoom to the attacking half, on whichever side the team really attacked, and the courts grow taller so the half court fills them. Once the players reach their spots, each carries their share of the rebound. Route steps spotlight one attacker and, on the recommended side, the matched defender. The comparison opens full screen.
3. **✎ Edit positions**, above the players, keeps both courts and freezes them on the complete player routes. Every attacker on the plan court carries a pencil: press one to see their limits, then drag them where they should be when the ball comes down. The shaded area is the ground their run can cover: they can go round a defender, not through one, so it is shorter behind them. Drag anywhere in it; the role follows the spot: Crash inside 4m of the rim, Long rebound between 4m and 6.75m, Get back beyond 6.75m. Two players fighting for the ball stay 1.5m apart. The matched defender answers as in the model's plan. The model's plan was already moved to the spots worth most under these same rules, so a drag should not beat it by more than a few tenths of a point. The rebound chance and net points update as you drag, with crashers and players back counted from where the players end, and each label shows how close the real player was to your spot. **▶ Play your plan** runs both courts with your spots, the rebounder drawn by the odds at the real landing, so the same plan can end differently; nobody can be moved while they play, and **✎ Still** freezes the routes again to keep editing. **Model spots** restores the plan; **Recommendation** goes back to the model's own plan and undoes any role or move.
4. **Whiteboard** has no real play. Two upright half courts sit side by side, rim at the top and half court at the bottom: your setup at the shot on the left, the ideal positioning when the ball reaches the rim on the right. **+ How it is modeled** opens the method in a dialog. A Sample card next to the plan numbers gives the count of real misses behind the heatmap: only those shot within 2.5m of the shot (the nearest 20 where fewer are there); the setup court shades where they were shot from, a dot each, stronger the closer it is, and draws the shot's flight to the rim with a lobbed arc from the rim to where each of those misses was rebounded. Place any shot, give the ball to any player where they stand (a new shooter brings back the model's roles), drag any attacker or defender, choose how many go to the rim (shooter included) or set each player's role, and read where each player should be, the offensive-rebound chance and the points scored after offensive rebounds and conceded in transition per 100 misses. Each count button reads net points per 100 misses · offensive-rebound chance; the recommendation is chosen on the net, as in Real play, and a line says why a count that scores more is not chosen.
5. In both views, choose how many go to the rebound and the model fills the roles, or override any attacker's role with **Crash** (inside 4m of the rim), **Long rebound** (4m to 6.75m) or **Get back** (beyond 6.75m); **Model plan** undoes your roles. Roles are exclusive and all five attackers are eligible. The automatic plan never sends more than three, the largest crash the ten games contain in number; four and five are outlined on **How many to send** and apply on click.
6. Click a player's name to inspect that route and its matched defensive response. Role edits recompute coverage and the metric cards without leaving the phase.

Under **Why this plan**, two lines state the recommendation in plain language: the instruction, then the one constraint or margin that decided it. They are generated from the plan itself, so they always agree with the numbers below them, and they appear only for the automatic Real play recommendation, not for a plan you built yourself.

The recommendation always keeps the recorded shot and landing fixed. The modeled winner is reported separately from the real rebounder, and labeled as projected.

## Read-only API

```text
GET /api/health
GET /api/catalog
GET /api/validation
GET /api/insights
GET /api/analysis/{shot_id}?crashers=0..5
GET /api/release-advice/{shot_id}?rebounders=id,id&retreat=id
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
python scripts/validate_positioning.py  # landing surface and contest against real outcomes, out of game
python scripts/fit_contest.py --check   # refit the contest and compare with the hand-set race
```

Unit tests use synthetic fixtures and need no dataset. `scripts/validate.py` needs the data.

## Opportunity report

```bash
python scripts/rebound_opportunities.py --profile balanced --summary
```

Estimates expected rebounds under the plan against a holding-at-release baseline, across observed defensive rebounds. Each evaluated game is excluded from the landing reference. These are modeled expectations, not proven conversions. `--limit` exists only for smoke tests and produces an explicitly incomplete report.

## Findings from the observed rebounds

```bash
python scripts/rebound_insights.py           # readable report
python scripts/rebound_insights.py --json    # machine-readable
python scripts/rebound_insights.py --output backend/insights.json   # refresh the evidence screen
```

Reads only the Dynamic Events and runs in about half a minute. Every number in [INSIGHTS.md](INSIGHTS.md) comes from it, with game-cluster bootstrap intervals and a leave-one-game-out stability count.

## Plan diagnostics

```bash
python scripts/plan_diagnostics.py --shots 120
```

Rebounder-count distribution, the accumulation curve, and the like-for-like separation check of planned rebounders against real crashers. No API needed.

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
backend/main.py                  FastAPI catalog and analysis endpoints
frontend/src/App.tsx             page state and composition
frontend/src/ReboundCanvas.tsx   replay, coverage and probabilistic simulation
frontend/src/planEdit.ts         Edit recommendation: reach, role zones, defender answer, pricing
src/beforethebounce/refine.py    moves every plan to the spots worth most net points, under the edit's rules
src/beforethebounce/data.py      ingestion and leakage-safe features
src/beforethebounce/landing.py   landing surface, assignments, defender projection
src/beforethebounce/designer.py  expected value and defender translation
src/beforethebounce/model.py     conditional softmax choice model
src/beforethebounce/explain.py   two-line recommendation summary
src/beforethebounce/contest.py   fitted rebound contest
src/beforethebounce/kinematics.py  release velocity, momentum-aware reach, pursuit
src/beforethebounce/insights.py  descriptive rebound findings
frontend/src/DecisionCurve.tsx   rebounders against expected offensive rebound
scripts/prepare_web_data.py      compact cache builder
scripts/validate.py              leave-one-game-out evaluation
scripts/measure_defence_realism.py  defensive-response realism check
scripts/rebound_insights.py      descriptive findings with uncertainty
scripts/fit_contest.py           fit and evaluate the rebound contest
scripts/validate_positioning.py  out-of-game check of surface and contest
scripts/plan_diagnostics.py      plan distribution and separation check
tests/                           synthetic unit tests
```
