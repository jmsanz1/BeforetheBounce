# What the observed rebounds say

Descriptive findings from the ten public ACB games. They are the evidence
behind the product's premise, and they are deliberately kept separate from it:
nothing here is a model output.

The document has two parts. **Why it matters** argues that the offensive
rebound deserves a tool: how often it happens, what it is worth, who is there
to contest it and what it costs. **How it is won** describes what separates
the misses the offence wins from the ones it loses.

The app's opening screen, "Why it matters", charts the same findings from the
same report.

Reproduce every number with `python scripts/rebound_insights.py` (add `--json`
for the machine-readable report, or `--min-quality 0` to include the 39
low-quality chances; every finding keeps its direction and size). It reads only
the Dynamic Events, so it runs without the prepared caches.

## How to read them

- **Associations, not effects.** Teams do not crash at random. Where a finding
  could be driven by shot type, it is also reported holding shot type and
  distance fixed.
- **Two samples.** Game-level figures (A and the points per chance in B) use
  all 2,055 chances. Everything else uses the 655 missed field goals the choice
  model is validated on: non-fouled misses with a rebound record, ten located
  players and a usable chance.
- **Intervals are 95% game-cluster bootstrap intervals** (2,000 draws,
  resampling whole games), because shots inside a game are not independent.
  Ten clusters is few, so treat the intervals as indicative.
- **Stability** is how many of the ten leave-one-game-out samples keep the
  sign. A finding carried by one game would fail it.
- **Rim time** is SkillCorner's `rimLoc`, each player's position when the ball
  reaches the rim. **Release** is `shotLoc`. The rebound location is where the
  rebound was secured, not where the ball first bounced.
- **The rebounding zone** is the area within 3 m of the rim.
- **Who won the rebound** is the rebounding team, not the `defensive` flag. On
  13 team rebounds the flag says offensive although the ball went out to the
  defence, which starts the next possession.

## Why it matters

### A. A third of the game ends in a rebound

**35.4% [33.2, 37.8]** of all chances end in a missed field goal: 71 rebound
opportunities per game. No other contested situation repeats as often.

Second-chance points, those scored on a chance that starts with an offensive
rebound, are 7.7 per team per game, **8.9% [7.6, 10.1]** of all points. The
median final margin in these games is 5.5 points, and the second-chance points
scored in a game exceed the final margin in **8 of 10 games**.

That is a statement about scale, not about who wins. The team with the higher
offensive-rebound rate won only 4 of the 10 games: rebounding is one of several
things that decide a game, and ten games cannot rank them.

### P. Ten of a team's 33 misses come back

Per team and game, on the 655 located misses: 32.8 missed field goals, of which
the offence wins back **10.3**. Of the other 22.5, 14.3 are lost with an
attacker within 2 m of the rebounder, **6.3 are taken by the defence with no
attacker that near**, and 1.8 go out of play to the defence. The 6.3 are the
rebounds a team could contest and does not.

### B. An offensive rebound is a full new possession, in three seconds

| Chance | Points per chance | Median length | Shooting foul | Chances |
|---|---:|---:|---:|---:|
| After an offensive rebound | 0.84 | 2.9 s | 11.9% | 168 |
| Half court, first chance | 0.84 | 14.3 s | 7.2% | 1,408 |
| Transition | 0.85 | 5.8 s | 5.7% | 335 |

A second chance is worth exactly what a fresh half-court chance is worth,
difference 0.00 [−0.15, +0.16], and it takes a fifth of the time. On 35% of
offensive rebounds the shot goes up within 2 s, and those are worth 1.10
points; half of all shots after an offensive rebound come from the restricted
area. Counting further rebounds on the same possession, an offensive rebound is
followed by 1.17 points (finding 1).

A defensive rebound does not hand the opponent a better possession than usual:
possessions that start with one score 1.02 points against 1.10 for all
possessions. The transition it allows is not, on average, a bonus.

### H. Each teammate in the zone adds ten points of offensive rebound

The rebounding zone depends on the shot. It is the circle around the rim that
holds three in four secured rebounds of that type: 2 m for shots from under
3 m (75% within 1.8 m), 3 m for mid-range twos and for threes (75% within
3.0 m). The shooter is left out of the count, because on a missed layup they
are under the rim whether or not anyone chose to crash: they take 21% of the
offensive rebounds on close shots, 15% on mid-range twos and 6% on threes.

| Teammates of the shooter in the zone when the ball arrives | 0 | 1 | 2+ |
|---|---:|---:|---:|
| Close shots, 2 m zone | 24.8% (101) | 40.2% (117) | 46.2% (13) |
| Mid-range twos, 3 m zone | 30.0% (20) | 37.5% (72) | 30.8% (26) |
| Threes, 3 m zone | 13.1% (61) | 27.9% (154) | 39.6% (91) |
| All misses | 21.4% (182) | 34.1% (343) | 38.5% (130) |

Each teammate adds **+10.2 pp [5.2, 15.1]** of offensive-rebound rate, shot
type held fixed, positive in 10 of 10. Close shots (+12.3) and threes (+11.9)
carry it; mid-range twos show no gradient on 118 shots. The app goes one step
further than a radius and plans on each shot's own landing surface.

### C. The attack is outnumbered where the ball comes down

| Within 3 m of the rim | At release | When the ball arrives |
|---|---:|---:|
| Attackers | 1.02 | 1.39 |
| Defenders | 1.59 | 2.36 |

The defence adds 0.77 bodies to the zone during the flight and the attack 0.37.
When the ball arrives the defence has more players in the zone on **66.3%
[62.5, 70.1]** of misses, and the attack has nobody there on 12% and one player
on 44%.

| Attackers in the zone relative to defenders | 3+ fewer | 2 fewer | 1 fewer | Level | More |
|---|---:|---:|---:|---:|---:|
| Offensive-rebound rate | 18.4% | 32.9% | 25.8% | 37.1% | 63.2% |
| Shots | 38 | 140 | 256 | 202 | 19 |

Each body of balance multiplies the odds of the offensive rebound by **1.32
[1.06, 1.74]**, holding shot type and distance fixed, positive in 10 of 10. The
steps are uneven and the last column is 19 shots; the direction is the finding.

### D. The quick basket depends on who stays back, not on how many crash

Does sending bodies to the rim hand the opponent a quick basket when the
defence rebounds? A quick strike here is an opponent shot within 8 s of the
defensive rebound; 445 defensive rebounds.

| Crashers (within 4 m at rim time) | 0–1 | 2 | 3+ |
|---|---:|---:|---:|
| Opponent's next chance is a transition | 28.0% | 45.7% | 54.8% |
| Opponent shoots within 8 s | 16.5% | 22.4% | 27.4% |
| Opponent scores on that quick shot | 8.5% | 9.1% | 11.3% |
| Quick points conceded per defensive rebound | 0.20 | 0.21 | 0.21 |

| Attackers back (beyond the top of the arc at rim time) | 0 | 1 | 2+ |
|---|---:|---:|---:|
| Opponent shoots within 8 s | 32.0% | 22.6% | 12.1% |
| Opponent scores on that quick shot | 21.3% | 8.3% | 4.3% |
| Quick points conceded per defensive rebound | 0.48 | 0.19 | 0.09 |
| Defensive rebounds | 75 | 230 | 140 |

More crashers mean the opponent runs and shoots early more often, but the quick
points conceded do not move. What moves them is whether anyone is back. With
both in the same regression, an extra attacker back changes the quick-score
rate by **−8.2 pp [−13.2, −3.1]**, negative in 10 of 10, and an extra crasher
by −1.4 pp [−6.7, +4.4].

Who and where, in more detail:

| Quick-score rate, crashers (rows) by attackers back | 0 back | 1 back | 2+ back |
|---|---:|---:|---:|
| 0–1 crashers | 12.5% (16) | 11.0% (73) | 5.3% (75) |
| 2 crashers | 27.0% (37) | 6.7% (120) | 3.2% (62) |
| 3+ crashers | 18.2% (22) | 8.1% (37) | 0.0% (3) |

- **Who is back.** With exactly one attacker back, the opponent scores quickly
  on 7.3% when it is a teammate (193) and 13.5% when it is the shooter left at
  the arc (37, indicative).
- **Against the runners.** Counting attackers back minus defenders already
  beyond the arc: level or fewer 15.6% (128), one more 7.4% (230), two or more
  4.6% (87).
- **How deep.** Deepest attacker inside the arc 21.3% (75), between the arc and
  9 m 7.3% (219), beyond 9 m 6.0% (151). Being beyond the arc is what matters;
  retreating further adds little.

"Back" is a position 6.75 m or more from the hoop along the court. This is why
the app treats transition as a cover rule, never outnumbered and nobody left
alone behind a runner, rather than as a cap on rebounders.

### E. A third of defensive rebounds are taken unchallenged

On **31.1% [25.6, 37.6]** of the 409 defensive rebounds secured by a player, no
attacker is within 2 m of the rebounder when they secure it. The reverse almost
never happens: only 6.7% of offensive rebounds are secured with no defender
that near.

It depends on the miss. By shot type: close shots 28.7% (143), mid-range twos
45.2% (73), threes 27.5% (193). By where the rebound is secured: under 1.5 m
from the rim 19.0% (174), 1.5 to 3 m 32.5% (160), 3 to 5 m 56.5% (62). The
longer the rebound, the more often nobody from the attack is there.

It is not for lack of time. During the 1.1 s flight, 61% of attackers close
less than half a metre on the rim and only 26% close more than a metre. Each
miss has 0.76 non-shooting attackers standing 3 to 6 m from the rim at release,
a few strides from the zone, and fewer than half of them (46%) are in it when
the ball comes down.

## How it is won

### 1. An offensive rebound is worth about 1.1 points

An offensive rebound is followed by 1.17 points on the rest of the possession.
Either way the opponent then gets the ball: straight away after a defensive
rebound (1.02 points on that possession), after the extra possession after an
offensive one (1.09). Net of the opponent's next possession in both cases,
winning the rebound is worth **1.12 points [0.88, 1.38]**, positive in 10 of
10. With 32.8 eligible misses per team-game, ten percentage points of
offensive-rebound rate is about **3.7 points per game**. The offence won 31.5%
[29.3, 33.8] of these misses.

An earlier version of this finding added the 1.17 and the 1.02 into a
"2.2-point swing". That counted the opponent's possession only when the rebound
was lost, although the opponent also gets one after the extra possession. The
figure above replaces it.

### 2. Bodies at the rim pay, counted when the ball arrives

| Attackers within 3 m of the rim when the ball reaches it | 0 | 1 | 2 | 3+ |
|---|---:|---:|---:|---:|
| Offensive-rebound rate | 16.5% | 28.6% | 37.4% | 43.5% |
| Shots | 79 | 287 | 243 | 46 |

Each extra attacker multiplies the odds of the offensive rebound by **1.66
[1.22, 2.23]**, holding shot type and distance fixed, and the effect is
positive in 10 of 10 leave-one-game-out samples. Counting the same thing at
release gives a much weaker gradient (odds ratio 1.26; 27%, 29%, 34%, 43%).
Where players stand when the ball is released matters less than where they are
when it arrives.

### 3. Crashing costs transition, but not points, in this sample

| Attackers within 4 m of the rim at rim time | 0–1 | 2 | 3+ |
|---|---:|---:|---:|
| Offensive-rebound rate | 22.6% | 33.3% | 42.7% |
| Opponent's next chance is a transition | 28.0% | 45.7% | 54.8% |
| Opponent's points on that possession | 1.12 | 0.93 | 1.06 |

Each extra crasher adds **+9.6 pp [4.9, 14.3]** of offensive rebound and
**+14.4 pp [11.7, 16.5]** of opponent transition, but the opponent's points
after a defensive rebound do not measurably rise: **−0.06 [−0.19, +0.10]** per
crasher. Net of both, and charging the opponent's next possession whichever
way the rebound goes (finding 1), an extra crasher is worth **+0.12 points per
miss [0.01, 0.22]**, +0.10 [−0.01, 0.21] holding shot type and distance fixed,
and positive in 10 of 10 leave-one-game-out samples.

This is the finding that most needs its caveat. It is observational, the
transition flag is SkillCorner's, and conceded points are noisy at this sample
size. It does not say transition is free; it says that in these games the
rebounds gained outweighed the transition conceded. Finding D says where the
transition cost actually sits.

### 4. Owning the inside of your matchup

| Attackers nearer the rim than their own matchup at rim time | 0 | 1 | 2+ |
|---|---:|---:|---:|
| Offensive-rebound rate | 24.2% | 39.0% | 55.9% |
| Shots | 372 | 249 | 34 |

"Inside" means at least 0.35 m nearer the rim than the matched defender and
within 3.5 m of it. Odds ratio per attacker **1.99 [1.58, 2.56]**, adjusted,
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
  offensive-rebound rate at **0.70 [0.46, 0.86]**. Barcelona (48%, 23 misses)
  and Granada (45%, 44) lead; Girona (19%) and Tenerife (20%) trail. Per-team
  samples are 23 to 61 misses, so this is a style signal, not a ranking.

## What this means for the product

| Finding | Product consequence |
|---|---|
| A third of chances end in a miss | The rebound is the most repeated contest in the game |
| Six rebounds a game given away | The plan names who should have been there |
| A teammate in the zone adds ten points | The zone is sized to the shot, then to its own landing surface |
| A second chance equals a fresh possession | Offensive rebounding is worth planning, not hoping for |
| The attack is outnumbered in the zone | The plan is about balance at the rim, pair by pair |
| Quick baskets follow nobody back | Transition is a cover rule, not a cap on rebounders |
| A third of defensive rebounds unchallenged | There is room to act inside the flight |
| An offensive rebound is worth 1.1 points | The trade-off is priced in points |
| Bodies at the rim, counted at arrival | The plan targets positions at rim time, not at release |
| Crashing pays net, but costs transition | The rebounder count is a priced trade-off the coach chooses |
| Inside position | The defender contest is modelled pair by pair |
| Won during the flight | The flight is the decision window the app animates |
| No weak-side rule | Landing is a shot-conditioned surface, not a heuristic |
| Short rebounds even from three | Staging is concentrated within 3 m, outside the dead space |

## Limits

Ten games, mostly different teams, 655 misses. No player height or external
data. The rebound location is the rebounder's, not the ball's first bounce.
Second-chance points are compared with the margin as a measure of size; the
better rebounding team won only four of the ten games. The quick-strike window, the
"back" line and the 2 m contest radius are conventions, stated where they are
used. Everything here is consistent with the rebound being decided before the
bounce; none of it proves that moving a particular player would have changed a
particular rebound.
