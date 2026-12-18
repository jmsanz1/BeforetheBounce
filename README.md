# Before the Bounce

**The offensive rebound is decided while the ball is in the air.** It has a tremendous impact in basketball. It is usually thought of as a matter of effort, but it is more a matter of positioning. At the moment of the shot, every player has a chance to get the rebound, but during the seconds the shot gets to the rim, there is a lot of room to increase those probabilities.

This project is my entry for the PySport × SkillCorner Analytics Cup 2.0, using the basketball dataset with ten Liga Endesa open data games. Nothing is random: every number and recommendation is calculated and statistically modeled.

## What it does

The app has two parts.

**Why it matters** shows the evidence, the opportunity to increase the odds of getting the offensive rebound and the approaches to improve it. Better positioning on misses is worth about 4.6 points per game, and 4 of the 10 games were decided by less than that. Almost a third of the defensive rebounds come with no attacker nearby. Every number is explained in *See the evidence* and in *Data & method*.

**Decision Lab** turns the statistics into a coaching decision.

- **Real play:** Every missed shot with all the defensive rebounds. The objective is to analyze how we could turn defensive rebounds into offensive ones, or at least optimize positioning to increase the odds of grabbing them. Two courts in the center, on the left the real play, on the right, the recommended one. On the left, an edit panel to play with every possibility and see how it would work. You can edit players' roles and even drag players' positions. You will see the play step by step.
- **Whiteboard:** A free play where you can set up any shot and formation, and the system will recommend where each player should go. Again, apart from the recommendation, you can play and try how the heatmap changes, how far every player can go, or design your own offensive rebound plans.

## Models

I used a few statistical models, all trained with the ten public games. The idea is to keep them simple, so a coach can understand them easily.

- **Where the ball lands.** With all the real misses, I built a heatmap that shows where a shot from a similar position usually falls. This is the base of everything.
- **Who gets the rebound.** A conditional softmax, which is like a logistic regression with many options. For every miss, it gives each player a probability, and all of them add up to 100%. It only uses the information at the moment of the shot, so it can't cheat with what happened later.
- **Who wins the ball where it lands.** A second model looks at where the players are when the ball reaches the rim and decides who wins it at each spot.
- **Who should go where.** The plan sends each rebounder to a different zone they can reach in time, looking at how much of the heatmap falls there, the distance and the defenders in the way. Defenders follow their man with a small delay (0.125 seconds), so the plan has to beat a real opponent.
- **How much we can trust the numbers.** With only ten games, I used bootstrap: resampling whole games thousands of times to see how much every number could change.

### Does it work?

I tested it leave-one-game-out: train with nine games, test with the other one, and repeat it ten times (655 missed shots).

| Metric | Model | Baseline |
|---|---:|---:|
| Choice log loss (lower is better) | 2.249 | 2.485 (random) |
| Picks the right rebounder | 16.5% | 8.3% (random) |
| Team offensive-rebound Brier (lower is better) | 0.209 | 0.216 (average rate) |

The improvement is small, but with only ten games the model is better than the simple baselines.

## Limitations

With only ten games, the models are limited. Some data is also missing, such as player height or playing position, which limits them too. The recommendations are modeled scenarios, not proof that a different position would have won the rebound.

## Open-source and future potential

For a team or a coach, this could be a concrete plan, with who is going to attack the rebound, where, and who stays back, seeing the risks. They can test any possession and generate their own heatmaps using their own data. The room for growth is to include videos as an input that the algorithm would transform into the data.


# Run it

**New computer? Follow [docs/INSTALL.md](docs/INSTALL.md)**, step by step.

With Docker only:

```bash
docker build -t before-the-bounce .
docker run --rm -p 8000:8000 before-the-bounce
```

Without Docker (Python 3.11+, Node 24+, Git with Git LFS):

```bash
git clone https://github.com/jmsanz1/BeforetheBounce.git
cd BeforetheBounce
python run.py
```

Then open <http://127.0.0.1:8000>. The first start downloads the public dataset and builds the app, which takes several minutes. [docs/USAGE.md](docs/USAGE.md) covers the interface, scripts and API.

## Data and license

Code released under the MIT License ([LICENSE.md](LICENSE.md)).

**The competition data is not shared here.** run.py and the Dockerfile clone it from SkillCorner/opendata-basketball (https://github.com/SkillCorner/opendata-basketball) into `data/`.

## Documentation

- [Usage, interface and API](docs/USAGE.md)
- [Methodology and limitations](docs/METHODOLOGY.md)
- [Model review and roadmap](docs/MODEL_REVIEW.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Competition submission checklist](docs/COMPETITION.md)
- [Decision log](docs/DECISIONS.md) · [Changelog](CHANGELOG.md)