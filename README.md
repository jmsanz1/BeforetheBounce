# Before the Bounce

**The offensive rebound is decided before the ball comes down.** At the moment of release, every player already holds a different claim on a possible miss — and that claim is geometry, not effort. Before the Bounce reads that instant from broadcast tracking and turns it into a coaching decision: where is the miss likely to land, who should attack it, and who has to protect the transition instead.

Entry for the PySport × SkillCorner Analytics Cup 2.0, basketball track. It uses only the public SkillCorner Liga Endesa ACB 2025/26 open data, and it presents every recommendation as a modeled counterfactual, never as a causal claim.

## What it does

Pick any missed shot from the ten public games. The app has two parts.

**Why it matters** makes the case from the data, split into opportunity and risk, with an *Evidence* panel behind every number and a *Data & method* page.

**Decision Lab** turns it into a coaching decision:

- **Real plays.** Two synchronized courts show **what actually happened** and **what the model would have asked for**, against the same recorded miss and landing point, so only positioning changes. The recommendation reports offensive-rebound probability, net points and similarity to the real play.
- **Edit recommendation.** Drag where each attacker ends, within the ground their run can cover, and watch the metrics update.
- **Player Plan.** Replay the possession step by step at any speed, with every route over the landing heatmap and each player's chance of winning the rebound.
- **Whiteboard.** A free play: place any shot and setup, choose the shooter, see the real shots behind the heatmap and where they landed, and get the recommended position for each player.

**How many to send** is a curve the coach clicks, with transition-unsafe plans marked.

The question it answers is not "who is a good rebounder" but: **for a shot from here, which positions are worth occupying when the ball reaches the rim, who can own each one, and what does sending them cost in transition.**

## Run it

The fastest path needs only Docker. It builds the frontend, fetches the public dataset, prepares the caches and serves the app:

```bash
docker build -t before-the-bounce .
docker run --rm -p 8000:8000 before-the-bounce
```

Without Docker, one command does the same from a clean checkout (Python 3.11+, Node 24+, Git LFS):

```bash
python run.py
```

It installs the package, clones the dataset into `data/`, builds the caches and the React bundle, and starts the API. Then open <http://127.0.0.1:8000>. [docs/USAGE.md](docs/USAGE.md) covers the interface, every script and the API.

## What the data says

From the ten public games, on the app's opening screen ([docs/INSIGHTS.md](docs/INSIGHTS.md), game-cluster bootstrap intervals):

- Better positioning on misses is worth an estimated **+4.6 points a game**, and **4 of the 10 games** were decided by less. Winning a rebound is worth **1.12 points** [0.88, 1.38].
- **Fight the balls nobody is fighting for:** 31% of defensive rebounds come with no attacker near, worth about **2.2 extra rebounds** per team game.
- **Match their bodies in the hot zone:** each extra attacker within 3 m when the ball reaches the rim multiplies offensive-rebound odds by 1.66 [1.22, 2.23].
- **Crash, but keep one back:** transition baskets conceded fall from 26% with no attacker beyond the arc to 7% with one beyond 9 m.

## Validation

Leave-one-game-out evaluation of the rebound-winner choice model, 655 shots across 10 held-out games:

| Metric | Model | Baseline |
|---|---:|---:|
| Choice log loss | 2.249 | 2.485 uniform |
| Top-one rebound winner | 16.5% | 8.3% uniform |
| Team-OREB Brier score | 0.209 | 0.216 prevalence |

Reproduce with `python scripts/validate.py` (add `--json` for the machine-readable report).

Modest gains on a small sample. The positioning layer is checked separately (`python scripts/validate_positioning.py`): the offense wins 18% of misses in the lowest quartile of attack coverage against 42% in the highest. The quantities the plan optimizes track real rebounds; that does not prove a recommended move would have won one.

## Method, in one paragraph

Each eligible miss becomes a 12-option choice set: ten players plus two team rebounds. A regularized conditional softmax estimates the winner from release-time geometry alone. A shot-conditioned empirical surface estimates the landing distribution. The assignment layer optimizes staging jointly; the defense pursues; a conditional logit fitted on rim-time positions decides each landing cell. Expected points are `P(make) × shot value + P(miss) × P(OREB | miss) × observed points after an offensive rebound`.

Full assumptions, leakage controls, defender geometry and limitations: [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Deliberate limitations

The defense pursues rather than mirrors and is checked against real tracking without being tuned to it; it has no losing duels, so outcomes spread less than real ([docs/MODEL_REVIEW.md](docs/MODEL_REVIEW.md)).

No player height, external data or player-specific talent: ten games with mostly different teams cannot separate ability from role. Transition is a hard constraint, not a fitted cost. Broadcast tracking detects roughly 76–83% of player positions, and coverage radii are stated conventions.

## Implications and open-source potential

For a coach, the vague instruction "crash the glass" becomes a concrete plan: who goes, where, and who stays back, with the transition risk visible. Analysts can test any possession or shot before it happens.

Everything is open source (MIT), in readable Python with a reproducible build and a read-only API. The landing, assignment and contest layers are independent, so they could become a package that runs on any team's own tracking data.

## Data and license

**The competition data is not redistributed here.** `run.py` and the Dockerfile clone it from [SkillCorner/opendata-basketball](https://github.com/SkillCorner/opendata-basketball) into `data/`, which Git ignores.

Code is released under the MIT License ([LICENSE.md](LICENSE.md)). Credit: SkillCorner Open Data — Basketball, and the PySport × SkillCorner Analytics Cup.

## Documentation

- [Usage, interface and API](docs/USAGE.md)
- [Methodology and limitations](docs/METHODOLOGY.md)
- [Model review and roadmap](docs/MODEL_REVIEW.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Competition submission checklist](docs/COMPETITION.md)
- [Decision log](docs/DECISIONS.md) · [Lessons learned](docs/LESSONS.md) · [Changelog](CHANGELOG.md)
