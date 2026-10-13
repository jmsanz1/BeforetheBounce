# Model review, 2026-10-13

A review of what the model actually does, where it is not realistic, and what
to change. Every number below was measured on the ten public ACB games in this
repository, and is reproducible with
`python scripts/measure_defence_realism.py --api http://127.0.0.1:8000`.

## 1. The central defect: the defence cannot be beaten

The projected defence is built from the attacker's destination. For each
matchup, `_proportional_follow_position` takes the attacker's target and places
the defender at the same tangential shade, with the cushion scaled by how far
the attacker ends up from the rim and clamped to stay hoop-side by 0.42 m. The
defender's travel is then capped at the attacker's travel. The consequence is
structural: **wherever the attacker goes, the defender arrives in the same
relative position**, so no route can create an advantage.

Measured against reality, between release and 1.4 s later (roughly the rim
moment), for every matched attacker/defender pair:

| Separation change, release → rim | Real tracking (3,224 pairs) | Model plan (120 pairs) |
|---|---:|---:|
| Mean | +0.02 m | **−0.41 m** |
| Standard deviation | 1.77 m | 0.89 m |
| Attacker gains ≥ 1.0 m | 27.4% | **0.0%** |
| Attacker gains ≥ 0.5 m | 36.4% | 6.7% |
| Changes by < 0.25 m | 15.0% | 37.5% |

Real separation is roughly mean-zero with a wide spread: in more than a quarter
of matchups the attacker wins a full metre, and in a third the defender closes
half a metre. The model reproduces the mean badly and the spread not at all. It
is not a neutral simplification — it is **systematically defensive**, and an
attacker never wins a metre.

This matters because offensive rebounds live in that spread, not in the mean. A
tool whose defence always responds correctly can only ever recommend standing
closer to the probability mass; it can never recommend *beating a man*, which
is what the play is.

Honest note: the inside-position correction made earlier on 2026-10-10 fixed a
real error — the defender was being placed on the perimeter side of the
attacker, conceding free entry to the paint — but it also hard-wired "the
defence always wins the position". Both things are true, and the second is now
the limiting defect.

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
`-distance/0.82`, a temperature of 0.48, a flat `+0.32` for defenders and
`+0.10/-0.25` for active/inactive attackers, minus `0.4 × contact_cost`. Five
free constants, none estimated. Combined with a defence that is always 0.42 m
inside, the flat defensive bonus makes the defence win most cells near the rim
regardless of the plan. This is the weakest link for the Methodology criterion,
and it is the most fixable: the repository already contains a conditional-softmax
estimator (`model.py`) and the label needed to fit it (who actually got each
rebound, with everyone's position at rim time).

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

Stop deriving the defender's target from the attacker's target. Simulate both
as point masses from their release position *and release velocity*, under an
acceleration limit, a turn penalty for changing direction, and a defensive
reaction delay drawn from the measured 0.125 s mean. The defender pursues the
attacker's predicted path; they keep inside position only if they can get there
in time. This removes the symmetry that causes the defect in section 1 and
produces a separation distribution with real spread instead of a spike.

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
