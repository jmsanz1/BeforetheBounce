# Before the Bounce

**The offensive rebound is decided before the ball comes down.** At the moment of release, every player already holds a different claim on a possible miss — and that claim is geometry, not effort. Before the Bounce reads that instant from broadcast tracking and turns it into a coaching decision: where is the miss likely to land, who should attack it, and who has to protect the transition instead.

Entry for the PySport × SkillCorner Analytics Cup 2.0, basketball track. It uses only the public SkillCorner Liga Endesa ACB 2025/26 open data, and it presents every recommendation as a modelled counterfactual, never as a causal claim.

## What it does

Pick any missed shot from the ten public games. The app then shows, side by side on two synchronized courts, **what actually happened** and **what the model would have asked for** — against the same recorded miss, the same ball flight and the same landing point, so the only thing that changes is positioning.

- A **shot-conditioned landing surface** estimates where the miss is likely to come down, using release-time information only.
- An **assignment layer** sends rebounders to distinct reachable staging zones, trading landing mass against travel, spacing, transition risk and defensive friction, with reach starting from each player's release velocity.
- **Projected defenders** pursue their matched attacker, reacting a measured 0.125 s later, so a plan has to beat a body and an attacker who moves first can win the inside.
- A **fitted rebound contest** decides who wins a ball at each spot.
- **How many to send** is a curve the coach clicks, not a verdict, with transition-unsafe plans marked.
- **Heatmap coverage** measures how much landing probability each team controls when the ball reaches the rim.
- A **Play Designer** lets you drag any player, pick a risk profile and watch defenders, rebound probability and expected possession value respond.

The question it answers for a coach is not "who is a good rebounder" but: **for a shot from here, which positions are worth occupying when the ball reaches the rim, which of these five can own each one, and what does sending them cost in transition.** The attack is never left outnumbered — defenders already positioned to run are counted, and at least that many players get back.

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

It installs the package, clones the dataset into `data/`, builds the caches and the React bundle, and starts the API, skipping finished steps. Then open <http://127.0.0.1:8000>. [docs/USAGE.md](docs/USAGE.md) covers the interface, every script and the API.

## What the data says

Before any model, on the app's opening screen, from the ten public games ([docs/INSIGHTS.md](docs/INSIGHTS.md), game-cluster bootstrap intervals):

- **35% of chances end in a missed field goal**, and winning the rebound is worth **1.1 points** [0.9, 1.4]. Second-chance points exceed the margin in 8/10 games.
- Each extra attacker within 3 m **when the ball reaches the rim** multiplies offensive-rebound odds by 1.66 [1.22, 2.23]; counted at release, only 1.26.
- Each extra crasher nets **+0.12 points per miss** [0.01, 0.22]. Quick baskets conceded depend on who stays back, not how many crash: 21% with nobody beyond the arc, 8% with one.
- The **weak-side maxim fails**: side misses are secured on the opposite side 50% [42, 56].

## Validation

Leave-one-game-out evaluation of the rebound-winner choice model, 655 shots across 10 held-out games:

| Metric | Model | Baseline |
|---|---:|---:|
| Choice log loss | 2.249 | 2.485 uniform |
| Top-one rebound winner | 16.5% | 8.3% uniform |
| Team-OREB Brier score | 0.209 | 0.216 prevalence |

Reproduce with `python scripts/validate.py` (add `--json` for the machine-readable report).

Modest gains on a small sample. The positioning layer is checked separately (`python scripts/validate_positioning.py`): with each game held out of both the landing surface and the fitted contest, real rim-time positions predict the outcome with Brier 0.204 against 0.216, calibrated from 16% to 44%, and the offence wins 18% of misses in the lowest quartile of attack coverage against 42% in the highest. The quantities the plan optimises track real rebounds; that does not prove a recommended move would have won one.

## Method, in one paragraph

Each eligible miss becomes a 12-option choice set: ten players plus two team rebounds. A regularised conditional softmax estimates the winner from release-time geometry alone. A shot-conditioned empirical surface estimates the landing distribution. The assignment layer optimises staging jointly; the defence pursues; a conditional logit fitted on rim-time positions decides each landing cell. Expected points are `P(make) × shot value + P(miss) × P(OREB | miss) × observed points after an offensive rebound`.

Full assumptions, leakage controls, defender geometry and limitations: [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Deliberate limitations

The defence pursues rather than mirrors, and it is checked against real tracking without being tuned to it: real attackers who crash gain a mean 1.08 m of inside position on their man, planned rebounders 1.29 m. The spread is still narrower than real, because the model has no losing duels; [docs/MODEL_REVIEW.md](docs/MODEL_REVIEW.md) records the measurements.

No player height, external data or player-specific talent: ten games with mostly different teams cannot separate ability from role. Transition is a hard constraint, not a fitted cost. Broadcast tracking detects roughly 76–83% of player positions, and coverage radii are stated conventions.

## Data and licence

**The competition data is not redistributed here.** `run.py` and the Dockerfile clone it from [SkillCorner/opendata-basketball](https://github.com/SkillCorner/opendata-basketball) into `data/`, which Git ignores.

Code is released under the MIT License ([LICENSE.md](LICENSE.md)). Credit: SkillCorner Open Data — Basketball, and the PySport × SkillCorner Analytics Cup.

## Documentation

- [Usage, interface and API](docs/USAGE.md)
- [Methodology and limitations](docs/METHODOLOGY.md)
- [Model review and roadmap](docs/MODEL_REVIEW.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Competition submission checklist](docs/COMPETITION.md)
- [Decision log](docs/DECISIONS.md) · [Lessons learned](docs/LESSONS.md) · [Changelog](CHANGELOG.md)
