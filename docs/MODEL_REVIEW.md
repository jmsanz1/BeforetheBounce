# Model review, 2026-10-13

A review of what the model actually does, where it is not realistic, and what
to change. Every number below was measured on the ten public ACB games in this
repository, and is reproducible with
`python scripts/measure_defence_realism.py --api http://127.0.0.1:8000`.

## 0. What the tool is for

Stated as a single objective: **for a shot taken from here, which positions are
worth occupying when the ball reaches the rim, which of these five players can
own each one, and what does sending them cost in transition.**

That has three layers, and they are useful to a coach in different ways:

1. **The zone map, which generalises.** Given the shot location and type, the
   landing surface implies two or three staging positions worth owning. This
   does not depend on the particular possession, so it is pattern knowledge
   that can be drilled: "corner three from the left, these are the two spots".
2. **The assignment, which is per possession.** Which of the five can actually
   own each spot from where they already stand at release, once reachability,
   the position contest with their matchup and the transition floor are
   applied.
3. **The trade-off, which belongs to the coach.** How many to send. The tool
   should present the curve of expected rebound and coverage against the number
   of rebounders, not a single answer chosen by an internal materiality rule.

One refinement matters more than it sounds. The final position is the model's
*output*, but it is not the *actionable* quantity: a player can only reach a
staging spot from where they already are when the ball is released, and the
release position is the only thing a coach controls in advance. So the
instruction a coach can use is often "start a step inside the elbow", not "run
to this spot". That is proposal C2, and it is the difference between a tool that
explains a possession afterwards and one that changes the next one.

## 1. The position contest, and what is still missing

### What was wrong, and what is now fixed

Until 2026-10-13 the projected defender was clamped hoop-side of the attacker's
target unconditionally, by 0.42 m, whatever the release geometry. The defence
therefore won the rebounding position in every matchup on every play, and no
route could create an advantage.

The contest is now decided by the release-time radial advantage, because the
pair fight for the basket side and whoever is already nearer the rim normally
wins it:

- the defender clearly nearer the rim keeps the inside;
- the attacker clearly nearer the rim keeps it, and the defender finishes
  behind them;
- within 0.35 m, neither owns the front and they finish **alongside** each
  other, with the whole body gap lateral.

The defender is placed in polar coordinates around the basket, so the radial
offset is purely who is in front and the angular offset is purely how far apart
they are shoulder to shoulder. Measured over the first 24 catalogue shots,
120 matchups:

| | At release | At the plan's endpoints |
|---|---:|---:|
| Defender owns the inside | 87.5% | 90.8% |
| Level, neither owns the front | 4.2% | 2.5% (finish alongside) |
| Attacker owns the inside | 8.3% | 8.3% |

A defender who starts inside keeps it in 100% of matchups; an attacker who
starts inside keeps it in 90%, losing it only where the travel cap or the court
clamp intervenes. Among the plan's rebounders, the attacker finishes with the
inside in 9 of 54 cases. The defence is no longer unbeatable, and the outcome
now depends on release-time position rather than on construction.

### What is still missing: separation

Who owns the inside is now right. How much space is won is not. Separation
between a matched pair, release to 1.4 s:

| Separation change, release → rim | Real tracking (3,224 pairs) | Model plan (120 pairs) |
|---|---:|---:|
| Mean | +0.02 m | −0.38 m |
| Standard deviation | 1.77 m | 0.80 m |
| Attacker gains ≥ 1.0 m | 27.4% | 0.0% |
| Changes by < 0.25 m | 15.0% | 60.0% |

Two honest caveats on that comparison. The real figure covers every attacker,
including those drifting away from the play, while the model figure covers plan
endpoints where rebounders converge on the basket, and converging mechanically
shrinks gaps. And the body gap is now scaled with that convergence rather than
preserved, which is geometrically motivated but is a modelling choice.

Even allowing for both, the model's distribution is far too narrow: an attacker
never wins a metre of space, which real attackers do in more than a quarter of
matchups. That spread is where offensive rebounds live, and closing it needs a
pursuit model with reaction time and turning cost, which is proposal P1 below
and is not implemented.

Reproduce with
`python scripts/measure_defence_realism.py --api http://127.0.0.1:8000`.

## 2. Supporting findings

### Release velocity is discarded

Reach is computed from rest: a 0.12 s reaction, 3.0 m/s² acceleration and a
5.4 m/s cap. In the data, players are already moving when the ball is released:
median speed 0.80 m/s for attackers and 0.90 m/s for defenders, upper quartile
1.40 and 1.50 m/s. A player already travelling toward the rim at 1.4 m/s has a
head start of well over a metre across a 1.4 s flight, and that velocity is
available at release, so using it breaks no leakage rule. Today two players at
the same spot with opposite momentum get identical reach.

### The measured defensive reaction lag is small but real

Time from release until a player's speed rises 0.5 m/s above its release value:
median 0.48 s for attackers and 0.56 s for defenders. Per matchup, the
defender's onset is later by a mean of 0.125 s, and later at all in 41% of
matchups. So a flat reaction penalty is defensible but small — it is worth
about a tenth of a second, not the metre of separation that real attackers win.
The spread comes from **where the defender is looking and which way they are
already moving**, not from a constant delay.

Same script as above; it prints the release speeds and onsets first.

### The contest layer is hand-set, not fitted

`simulated_offensive_rebound_probability` scores each player with
`-distance/0.82`, a temperature of 0.48, a flat `+0.32` for defenders, and
three attacking state offsets, `+0.10` for attacking the rebound, `-0.25` for
holding balance and `-2.50` for covering transition, minus `0.4 × contact_cost`.
Six free constants, none estimated. The three-state split is a structural
correction rather than tuning, because a player running back with their back to
the ball is not contesting anything, but the magnitudes are still assertions. Combined with a defence that is always 0.42 m
inside, the flat defensive bonus makes the defence win most cells near the rim
regardless of the plan. This is the weakest link for the Methodology criterion,
and it is the most fixable: the repository already contains a conditional-softmax
estimator (`model.py`) and the label needed to fit it (who actually got each
rebound, with everyone's position at rim time).

### Accumulation now pays, with diminishing returns

Mean expected offensive rebound by number of rebounders across the first 24
shots: 0.005 at zero, 0.160 at one, 0.219 at two, 0.230 at three, 0.227 at
four, 0.225 at five. It rises from zero to two in 88% of shots, and three beats
two in 58%. The zero case reaching essentially nil is itself a correction: while
every non-rebounder carried the same mild contest penalty, retreating players
won rebounds and sending nobody scored 15 to 23%, which made it the
recommendation in 10 of 60 catalogue shots. It is now 1. Attack coverage rises monotonically on average, 0.254 to 0.386,
because more bodies cover more ground. So crashing in numbers is rewarded up to
roughly two or three, after which zone overlap and denied paint entry cancel
the gain — which is the shape a coach would expect, and the reason the
trade-off curve belongs on screen (C1).

### Transition safety is now a hard constraint

A defender beyond the arc and on the midcourt side of the free-throw line
extended cannot contest this rebound, so they are counted as positioned to run.
Across 60 catalogue shots: 45 have none, 12 have one, 2 have two, 1 has three.
The plan is capped so that at least as many attackers get back as defenders are
running, which constrained the candidate set in 15 of those 60 shots and
changed the best-scoring count in 2. The attack is never left outnumbered.

Note the reading taken: "more attackers covering than defenders running" is
implemented as *never fewer*, because the worked example given was that a
single defender at midcourt requires at least one attacker back. A strict
two-for-one rule is a one-line change to `max_rebounders`.

### The dead space at the basket was reachable staging

Before 2026-10-13, 16.7% of rebounder targets and 12.5% of defender targets sat inside the restricted-area arc, and about 2% sat behind the rim inside the lane. Those are not rebounding positions: a player under the basket cannot react to a ball coming off at an angle, and from 1.25 m out the 1.35 m coverage radius still reaches everything under the rim. Staging is now constrained to legal positions at the candidate stage.

The cost is real and worth stating: about 29% of landing mass per shot lies inside that arc and about 17% behind the rim inside the lane, so excluding the dead space lowers modelled coverage. Two more plays out of 24 now report no coverage improvement over the observed positioning. That is the price of a constraint that makes the recommendation physically sensible, and it is also an argument for the pursuit model in P1: coverage measured at a staging point is a crude proxy for the ability to win a ball that is still in the air.

### Plan selection and the headline metric disagreed

Until today the plan was chosen on expected offensive rebound only, while the
interface headline compares *spatial coverage*. Those are different quantities,
and the materiality band is often wide enough that all six counts tie on
probability, which left coverage free to fall. On the first 24 catalogue shots
the recommended plan covered less landing mass than the observed positioning in
4 plays, and in one it covered less than standing still. Selection now breaks
probability ties on coverage, and the interface states plainly when no plan
improves on what the players already did.

Residual honest finding: in 4 of 24 plays the real players still cover more of
the landing distribution than any plan the model can build. That is partly the
defect in section 1 and partly a genuine credit to the players.

## 3. Proposals for realism

Ranked by value per unit of work. Each is release-time safe.

### P1 — Replace construction with pursuit (high impact, medium effort)

The position contest fixed *who* owns the inside; this fixes *how much* space
is won. Stop deriving the defender's target from the attacker's target at all.
Simulate both as point masses from their release position *and release
velocity*, under an acceleration limit, a turn penalty for changing direction,
and a defensive reaction delay drawn from the measured 0.125 s mean. The
defender pursues the attacker's predicted path; they keep the inside only if
they can get there in time. This produces a separation distribution with real
spread instead of the narrow one in section 1.

Validate it by comparing the modelled separation distribution with the table in
section 1 — that is a concrete, falsifiable target the project does not
currently have.

### P2 — Use release velocity in the reach envelope (high impact, low effort)

Start the acceleration profile from the measured release velocity, projected
onto the direction of travel, instead of from rest. One change in
`assign_attacker_zones`, and it immediately rewards the realistic skill of being
early and moving in the right direction — which is also the thing a coach can
actually coach.

### P3 — Fit the contest layer (high impact, medium effort)

Replace the five hand-set constants with a conditional logit over the 12-option
choice set, using at-rim features: distance to the landing point, a hoop-side
indicator, radial velocity toward the landing point, offence/defence, and
box-out contact. Train leave-one-game-out exactly as the existing choice model
does. This converts "transparent but arbitrary" into "estimated", and lets the
app report a calibration curve rather than an assertion.

### P4 — Turn and sight penalties (medium impact, low effort)

Charge the defender for the component of required displacement orthogonal to
their release velocity, and for having the ball between them and their matchup.
Both are computable from release-time tracking. This is what actually lets an
attacker beat a box-out, and it makes cuts *across* a defender's momentum pay,
as they do in reality.

### P5 — Report separation as an output (low effort, high clarity)

Per attacker, show modelled metres of separation gained or lost against the
matchup at the rim. Today it is negative almost everywhere, averaging −0.41 m,
which is precisely why it should be on screen: it exposes the model's own
limitation to its users instead of hiding it, and after P1 it becomes the single
most informative number in the app.

### P6 — Validate the positioning policy, not only the choice model (medium effort)

The 655-shot leave-one-game-out evaluation validates the rebound-winner model.
The counterfactual positioning layer has no validation at all. A cheap,
correlational check: for every real miss, measure whether attackers who ended
closer to the model's staging zones won more rebounds than those who did not.
It is not causal, and it must be labelled that way, but it is a second axis of
evidence where there is currently none.

## 4. Proposals for coaches

### C1 — Show the trade-off curve instead of one answer (highest value, low effort)

The payload already carries every candidate: expected offensive rebound and
attack coverage for zero through five rebounders. Plot that curve with the
transition safety margin on the same axis and let the coach pick the point. The
model currently makes this decision silently with a one-percentage-point rule;
the decision belongs to the coach, and the curve is the product. Nothing new has
to be computed.

### C2 — Coach the release position, not the route (highest value, medium effort)

A coach cannot control what a player does after the ball leaves the hand; they
control where the player stands before the shot. Today the app optimises the
route from a fixed release position. Invert it: hold the plan fixed and report
the *release-position* delta — "start a step inside the elbow rather than above
the break, and this becomes reachable". This reframes the tool from post-hoc
analysis into something that can be drilled, and it is the strongest product
idea in this review.

### C3 — Aggregate across plays (medium effort)

Coaches do not study one rebound. `scripts/rebound_opportunities.py` already
computes team-level expectations; surface it: per player, average distance from
the landing hotspot at release versus their matchup; per team, the modelled cost
of sending two rather than three. One shot at a time is a demo, not a tool.

### C4 — Pattern presets (medium effort)

Group the landing surface by shot region and shooter position and publish the
typical surface and the best standing plan for each. Teams drill patterns —
"corner three, weak-side crash" — not individual possessions.

### C5 — Say when the model does not know (low effort)

The landing surface already carries an effective sample size. When it is thin,
widen the uncertainty and say so on screen. A coach trusts a tool that admits
ignorance, and the ten-game sample makes that admission necessary often.

### C6 — Make the one-pager exportable (low effort)

The printed-sheet comparison view is already the right artefact for a scouting
pack. Add an export so it can leave the browser.

## 5. Suggested order

1. C1, P5 and C5 — presentation only, no model risk, immediate clarity.
2. P2 — small, well-evidenced model change with a measurable effect.
3. P1 and P4 together, validated against the separation table in section 1.
4. P3, then P6 — the methodology upgrades that need the most care.
5. C2, then C3 and C4 — the product reframing, once the model under it is sound.

Nothing in sections 3 and 4 has been implemented. Sections 1 and 2 record the
state after the 2026-10-13 corrections to the coverage-driven plan selection,
the coverage phase's ball position, and mid-playback phase seeking.

## 6. Status after 2026-10-20

Sections 1 to 5 are the review as written on 2026-10-13. This section records
what has since been built and what it measured. Details live in
`docs/METHODOLOGY.md`.

| Proposal | Status | Result |
|---|---|---|
| P1 Pursuit | Done | The defender's endpoint is how far they get, from their own release velocity and with the measured 0.125 s extra lag, by the time their attacker arrives. Real crashers (closing more than 1 m on the rim) gain a mean +1.08 m of inside position on their matchup, sd 1.30, at least a metre in 48.4%; planned rebounders +1.29 m, sd 1.03, 55%. Not tuned to it. On the section 1 measure, the attacker now wins a metre in 17.5% of matchups (real 27.4%, previously 0.0%), and 24.2% change by under 0.25 m (real 15.0%, previously 60.0%). |
| P2 Release velocity | Done | Velocity from the last 0.32 s of pre-release tracking; projected forward it correlates 0.66 / 0.62 with rim-time displacement. Reach coasts on it during the reaction time. |
| P3 Fit the contest | Done | Conditional logit on distance, defender, approach and hoop side, 577 misses; on 2026-11-19 a distance × time-off-the-rim term lowered held-out log loss from 0.962 to 0.944. Leave-one-game-out log loss 0.962 against 1.212 hand-set, top-one 69.2% against 62.7%, team Brier 0.136 against 0.148; removes an 8-point bias towards the defence. |
| P4 Turn and sight | Turn done, sight open | Velocity across the route must be cancelled before accelerating along it. The ball-between-them sight term is not built. |
| P5 Separation on screen | Done | "Inside gained" per rebounder in the assignment table. |
| P6 Validate the policy | Done, correlational | With each game held out of surface and contest, real rim-time positions predict real outcomes: Brier 0.205 against 0.216, AUC 0.643, calibrated; attack coverage quartiles go from 17.7% to 42.1% offensive rebound. |
| C1 Trade-off curve | Done | "How many to send" panel, clickable, transition-unsafe plans hatched. |
| C2 Release position | Done 2026-11-12 | One-metre step per planned rebounder with roles fixed, `release.py` and the "Where to start from" panel. A one-player sensitivity, not a joint optimum. |
| C3 Aggregate | Partly | Descriptive team and league findings in `docs/INSIGHTS.md`; no in-app aggregate view. |
| C4 Pattern presets | Open | |
| C5 Say when unsure | Open | |
| C6 Export | Open | |

Two corrections were found while doing this. Excluding transition-cover
attackers from the contest is the one structural rule left: a short step
towards half court cannot be told apart from holding, and without the rule a
plan sending nobody scored as well as one sending two. And the shooter could
still be named a rebounder while staying at the arc, because the assignment
rewarded short travel even when it stopped far short of the zone; the
objective now charges that shortfall, and the automatic plan only names
rebounders who can reach within 4.5 m of the rim.

The remaining realism gap is spread: the model has almost no losing duels
(0% of planned crashers lose a metre of inside position, against 3.5% real),
because a defender who reaches the contest point always wins it. A
probabilistic duel at the contest point is the next step if this matters.
