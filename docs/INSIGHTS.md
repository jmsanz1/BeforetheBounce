# What the observed rebounds say

Descriptive findings from the 655 missed field goals in the ten public ACB
games, the same cohort the choice model is validated on. They are the evidence
behind the product's premise, and they are deliberately kept separate from it:
nothing here is a model output.

Reproduce every number with `python scripts/rebound_insights.py` (add `--json`
for the machine-readable report, or `--min-quality 0` to include the 39
low-quality chances; every finding keeps its direction and size). It reads only
the Dynamic Events, so it runs without the prepared caches.

## How to read them

- **Associations, not effects.** Teams do not crash at random. Where a finding
  could be driven by shot type, it is also reported holding shot type and
  distance fixed.
- **Intervals are 95% game-cluster bootstrap intervals** (2,000 draws,
  resampling whole games), because shots inside a game are not independent.
  Ten clusters is few, so treat the intervals as indicative.
- **Stability** is how many of the ten leave-one-game-out samples keep the
  sign. A finding carried by one game would fail it.
- **Rim time** is SkillCorner's `rimLoc`, each player's position when the ball
  reaches the rim. **Release** is `shotLoc`. The rebound location is where the
  rebound was secured, not where the ball first bounced.

## The findings

### 1. A miss is a 2.2-point swing

An offensive rebound is followed by 1.15 points on the rest of the possession;
a defensive one gives the opponent 1.03 on theirs. Winning a miss rather than
losing it is therefore worth **2.18 points [1.91, 2.46]**. With 32.8 eligible
misses per team-game, ten percentage points of offensive-rebound rate is about
**7 points per game** in bookkeeping terms. The offence won 33.4% [31.3, 35.8]
of these misses.

### 2. Bodies at the rim pay, counted when the ball arrives

| Attackers within 3 m of the rim when the ball reaches it | 0 | 1 | 2 | 3+ |
|---|---:|---:|---:|---:|
| Offensive-rebound rate | 20.3% | 30.3% | 38.7% | 47.8% |
| Shots | 79 | 287 | 243 | 46 |

Each extra attacker multiplies the odds of the offensive rebound by **1.64
[1.22, 2.17]**, holding shot type and distance fixed, and the effect is
positive in 10 of 10 leave-one-game-out samples. Counting the same thing at
release gives a much weaker gradient (odds ratio 1.24; 32%, 30%, 35%, 47%).
Where players stand when the ball is released matters less than where they are
when it arrives.

### 3. Crashing costs transition, but not points, in this sample

| Attackers within 4 m of the rim at rim time | 0–1 | 2 | 3+ |
|---|---:|---:|---:|
| Offensive-rebound rate | 23.6% | 36.0% | 44.5% |
| Opponent's next chance is a transition | 28.4% | 46.5% | 55.7% |
| Opponent's points on that possession | 1.12 | 0.92 | 1.11 |

Each extra crasher adds **+10.0 pp [5.6, 14.8]** of offensive rebound and
**+14.7 pp [11.6, 17.4]** of opponent transition, but the opponent's points
after a defensive rebound do not measurably rise: **−0.04 [−0.17, +0.12]** per
crasher. Net of both, an extra crasher is worth **+0.18 points per miss
[0.04, 0.35]**, +0.18 [0.02, 0.35] holding shot type and distance fixed, and
positive in 10 of 10 leave-one-game-out samples.

This is the finding that most needs its caveat. It is observational, the
transition flag is SkillCorner's, and conceded points are noisy at this sample
size. It does not say transition is free; it says that in these games the
rebounds gained outweighed the transition conceded, which is why the app prices
transition explicitly instead of assuming crashing is reckless.

### 4. Owning the inside of your matchup

| Attackers nearer the rim than their own matchup at rim time | 0 | 1 | 2+ |
|---|---:|---:|---:|
| Offensive-rebound rate | 27.4% | 39.4% | 55.9% |
| Shots | 372 | 249 | 34 |

"Inside" means at least 0.35 m nearer the rim than the matched defender and
within 3.5 m of it. Odds ratio per attacker **1.78 [1.44, 2.20]**, adjusted,
positive in 10 of 10.

### 5. The rebound is won during the flight

The team of the player nearest the spot where the rebound is secured wins it
**67.4% [63.0, 71.5]** of the time measured at release and **82.0% [77.3,
86.3]** measured when the ball reaches the rim. The nearest player personally
secures it 35% of the time at release and 65% at the rim. A median 1.1 s of
flight separates the two (shot `endFrame` minus `startFrame` on misses), and in
that time the rebounder is the nearest player 30 percentage points more often:
rebounds go to whoever got nearest while the ball was in the air. That second is the
window Before the Bounce plans.

The rim-time figure is partly mechanical, because the rebounder has to be near
the rebound spot shortly before securing it. The release-time figure has no such
help, which is why the gap between the two is the honest reading.

### 6. The weak-side maxim does not hold here

Coaching folklore says misses from the side come off to the weak side. Of 233
side shots (more than 2.5 m off the centre line) whose rebound was secured away
from the centre line, **50.2% [41.7, 56.3]** were secured on the opposite side:
a coin toss. Threes 53%, twos 38%, corner shots 47% (64 shots). Neither side is
safe to leave empty, which is why the app plans on a shot-conditioned landing
surface rather than a rule of thumb.

### 7. Long shots do not mean long rebounds

Three-point misses are secured a median 2.06 m from the rim, two-point misses
1.34 m. Three in four three-point misses (75%) are secured within 3 m of the
rim and only 14% beyond 4 m. A guard staged at the arc waiting for the long
rebound is waiting for one miss in seven.

### 8. Smaller supporting facts

- **The shooter** secures 13.2% of the offence's player rebounds (167). Sending
  the shooter is a real option, not a reflex to forbid, which is why the app
  models the shooter's delayed start rather than excluding them.
- **Team style.** Across 17 teams, the mean number of crashers correlates with
  offensive-rebound rate at **0.68 [0.46, 0.86]**. Barcelona (52%, 23 misses)
  and Valencia (47%, 30) lead; Girona (19%) and Tenerife (20%) trail. Per-team
  samples are 23 to 61 misses, so this is a style signal, not a ranking.

## What this means for the product

| Finding | Product consequence |
|---|---|
| A miss is worth 2.2 points | Offensive rebounding is worth planning, not hoping for |
| Bodies at the rim, counted at arrival | The plan targets positions at rim time, not at release |
| Crashing pays net, but costs transition | The rebounder count is a priced trade-off the coach chooses |
| Inside position | The defender contest is modelled pair by pair |
| Won during the flight | The flight is the decision window the app animates |
| No weak-side rule | Landing is a shot-conditioned surface, not a heuristic |
| Short rebounds even from three | Staging is concentrated within 3 m, outside the dead space |

## Limits

Ten games, mostly different teams, 655 misses. No player height or external
data. The rebound location is the rebounder's, not the ball's first bounce.
Everything here is consistent with the rebound being decided before the bounce;
none of it proves that moving a particular player would have changed a
particular rebound.
