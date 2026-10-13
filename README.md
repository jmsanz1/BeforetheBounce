# Before the Bounce

**The offensive rebound is decided before the ball comes down.** At the moment of release, every player already holds a different claim on a possible miss — and that claim is geometry, not effort. Before the Bounce reads that instant from broadcast tracking and turns it into a coaching decision: where is the miss likely to land, who should attack it, and who has to protect the transition instead.

Entry for the PySport × SkillCorner Analytics Cup 2.0, basketball track. It uses only the public SkillCorner Liga Endesa ACB 2025/26 open data, and it presents every recommendation as a modelled counterfactual, never as a causal claim.

## What it does

Pick any missed shot from the ten public games. The app then shows, side by side on two synchronized courts, **what actually happened** and **what the model would have asked for** — against the same recorded miss, the same ball flight and the same landing point, so the only thing that changes is positioning.

- A **shot-conditioned landing surface** estimates where the miss is likely to come down, using release-time information only.
- An **assignment layer** sends the chosen rebounders to distinct reachable staging zones, trading landing mass against travel, spacing, transition risk and defensive friction — including the metres a hoop-side defender can deny inside the paint.
- **Projected defenders** follow their matched attacker and take the inside position, so a plan has to beat a body rather than empty floor. This response is geometric, and today it is too good: see the limitations below.
- **Heatmap coverage** quantifies how much landing probability each team actually controls when the ball reaches the rim.
- A **Play Designer** lets you drag any player, pick a risk profile (5 crash / 2 crash / 1 crash) and watch the matched defenders, the rebound probability and the expected possession value move with them.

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

It installs the package, clones the SkillCorner dataset into `data/`, builds the compact caches, builds the React bundle, and starts the API. Each step is skipped if it is already done, so rerunning it is cheap. Then open <http://127.0.0.1:8000>.

Already have the dataset? `python run.py --data-root /path/to/opendata-basketball/data`. See [docs/USAGE.md](docs/USAGE.md) for the interface walkthrough, the individual commands and the read-only API.

## Validation

Leave-one-game-out evaluation of the rebound-winner choice model, 655 shots across 10 held-out games:

| Metric | Model | Baseline |
|---|---:|---:|
| Choice log loss | 2.242 | 2.485 uniform |
| Top-one rebound winner | 16.5% | 8.3% uniform |
| Team-OREB Brier score | 0.217 | 0.223 prevalence |

Reproduce with `python scripts/validate.py` (add `--json` for the machine-readable report).

These are modest out-of-game gains on a small public sample, and they validate the choice model — not the geometric positioning policy, which is a deterministic counterfactual with no ground truth to score against. Read that honestly: the app is a decision-support instrument built on an explicit, inspectable model, not a predictor of what would have happened.

## Method, in one paragraph

Each eligible miss becomes a 12-option choice set — ten players plus an offensive and a defensive team rebound. A regularised conditional softmax estimates the winner from release-time geometry alone. A shot-conditioned empirical surface estimates the landing distribution. The assignment layer then optimises staging jointly across the selected rebounders, and the defence responds with the same close-out geometry everywhere in the app. Expected points are `P(make) × shot value + P(miss) × P(OREB | miss) × observed points after an offensive rebound`.

Full assumptions, leakage controls, defender geometry and limitations: [docs/METHODOLOGY.md](docs/METHODOLOGY.md).

## Deliberate limitations

The projected defence is derived from the attacker's destination, so it answers every route correctly. Measured on this data, real attackers win a metre of separation on their matchup in 27% of matchups; the model allows that in 0%. The recommendation can therefore say where to stand, but not how to beat a man, and [docs/MODEL_REVIEW.md](docs/MODEL_REVIEW.md) sets out the measurements and the fix.

No player height, no external player data, no player-specific rebounding talent: ten games with mostly different teams cannot separate ability from role and opportunity. Transition points conceded are not in the dataset, so the cost side of crashing is modelled geometrically rather than fitted. Broadcast tracking detects roughly 76–83% of player positions on screen per game, and coverage radii are stated conventions, not fitted catching radii.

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
