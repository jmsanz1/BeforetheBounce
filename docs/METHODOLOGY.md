# Methodology

## Sporting question

Given the release-time geometry of a missed shot, how should the attacking team divide responsibility between offensive rebounding and transition defence?

The application answers with a transparent local recommendation. It does not claim that moving a player to the suggested location will causally create the displayed improvement.

## Leakage boundary

Model features use only information available at shot release. Future `rimLoc`, `reboundLoc`, the rebound winner, and post-release tracking are outcomes or visual evidence, never recommendation inputs. The observed replay may show them because it is explicitly the real play.

## Rebound choice model

Each eligible missed, non-fouled field goal produces a 12-option choice set: ten players, offensive team rebound, and defensive team rebound. Candidate features include release-time hoop distance and angle, distance rank, nearest-opponent and matchup separation, inside position, local crowding, shooter status, and shot context.

A regularised conditional softmax returns one coherent distribution whose probabilities sum to one. Team offensive-rebound probability is the sum of attacking-player and offensive-team outcomes.

## Landing surface

An empirical kernel surface is conditioned on shot location, shot type, region, and three-point status. The standard analysis excludes the selected shot from its own surface. Play Designer excludes the selected game from local make, landing, and second-chance estimates. It accepts continuous coordinates, but the estimate is evaluated in explicit 0.75 m cells so a single pointer position does not imply point-level evidence.

## Coordinated assignment

The assignment layer sends selected attackers to distinct reachable landing zones. Its objective balances landing probability mass, travel time, overlap, spacing, and defensive friction. All five attackers, including the shooter and passer, are eligible for automatic and manual selection.

Defensive friction has two parts, both charged against release-time reach and both visible in the objective. Corridor contact costs up to 0.90 m when defenders can meet the route between the attacker and the candidate zone. Paint-entry resistance costs up to a further 1.4 m for the metres of that route lying inside the restricted area (within 5.8 m of the baseline and 2.45 m of the lane centre) while at least one defender is both nearer the basket than the attacker and close to the entry corridor; the matched defender counts 1.3 times. A route into the paint is therefore shortened rather than free, so a recommended rebounder who cannot get past a hoop-side body is staged where they can actually arrive. This is geometric resistance, not a learned contest model.

Corridor contact is also the friction term of the rebound-race model; paint-entry resistance is not. A cost that already shortens a route must not be charged again in the contest, so the two are reported separately as `contact_cost_m` and `paint_cost_m`.

Real play evaluates coordinated plans with zero through five rebounders. For each count, everyone not rebounding is assigned transition cover. Selection applies two materiality rules in order. First, candidates whose integrated team offensive-rebound probability is within one percentage point of the best candidate are treated as tied. Among those, the plan covering the most landing mass wins, again treating differences under one percentage point as tied. Only then does the smallest count break the remaining tie. Probability decides what the plan is worth, coverage decides what a coach reads off the court, and the smallest-count rule avoids sacrificing another transition player for a negligible gain. Selecting on probability alone allowed a displayed plan that covered less of the landing distribution than standing still. None of this is a learned transition-value optimum, because transition points conceded are not available in the dataset.

Transition safety is a hard constraint rather than a preference. A defender beyond the three-point arc and on the midcourt side of the free-throw line extended cannot contest the rebound, so they are counted as already positioned to run. The plan may send at most as many rebounders as leaves that many attackers getting back, so the attack is never outnumbered in transition; with one defender running, at least one attacker returns. The rule applies to the automatic recommendation only, because explicit manual roles are the user's choice. All of it uses release positions.

A recommendation is only presented as an improvement when it covers more landing mass than the players already covered at the rim. When no plan clears that bar, the interface says so and labels the recommended court as a comparison rather than an instruction. That check reads observed movement, so it gates presentation only: the plan itself is still built from release-time information, and the aggregate opportunity report uses the ungated plan.

When assigned to rebound, the shooter starts halfway through estimated ball flight. Flight time is a clipped linear release-time estimate, `0.7977 + 0.0828 × shot distance (m)`, fitted on 485 local tracking trajectories with a median observed flight of 1.32 seconds. The selected play's future trajectory is not used by the recommendation. The acceleration/speed envelope uses the remaining time until the expected rebound, with no minimum reach floor for the shooter. Recommended playback uses the same delay; observed playback remains untouched. The interface may show observed ball-to-rim time as descriptive evidence, separately from the release-time estimate used by the plan.

The coaching profiles fix the risk budget before optimisation:

| Profile | Rebound | Get back | Hold |
|---|---:|---:|---:|
| Aggressive | 5 | 0 | 0 |
| Balanced | 2 | 2 | 1 |
| Defensive | 1 | 4 | 0 |

Within that budget, rebounders are chosen against the landing surface and current geometry. Remaining transition players are selected by how efficiently they can get goal-side of dangerous outlet threats. Consequently, the same profile can assign different players after the user moves them.

## Defender response

Tracked matchup identifiers are preferred; a one-to-one spatial fallback resolves missing or duplicated matches. Each non-shooting attacker brings along one primary defender until that defender is manually moved. Defender travel is capped by the distance covered at the matched attacker's speed.

For the rebound plan, each defender follows the assigned attacker's displacement and then contests the rebounding position. Who ends up in front is decided by the release-time radial advantage, because the pair fight for the basket side and whoever is already nearer the rim normally wins it. A defender clearly nearer the rim than their attacker keeps the inside; an attacker clearly nearer the rim keeps it and the defender finishes behind them; within a 0.35 m band neither owns the front and they finish alongside each other with the body gap entirely lateral. The defender is placed in polar coordinates around the basket, so the radial offset is purely who is in front and the angular offset is purely how far apart they are shoulder to shoulder. The measured lateral shade is preserved and the body gap scales with the convergence on the basket, never below 0.42 m. An earlier version clamped the defender hoop-side unconditionally, which made the defence impossible to beat whatever the attacker did. This applies to Rebound and Get back; a Hold player keeps the defender at release. The final defensive target is capped to the attacker's travel distance before scoring the plan, so the integrated rebound estimate and playback use the same reachable endpoints. Where the attacker already holds inside position at release and barely moves, that cap leaves the defender behind: release-time geometry is never overridden. Playback advances each matched pair with the same progress and shooter delay. These are geometric responses, not learned defensive behaviour.

The shooter's closeout is separate. Its radial geometry scales with shot distance. Its lateral component reduces toward the middle, mirrors on the opposite side of the court, balances shooter and hoop distance, and is clamped in bounds.

### Known artefact of the zero-rebounder candidate

In the zero-rebounder candidate every attacker is assigned transition cover, and because a projected defender follows a retreating matchup, the defence is pulled away from the basket with them. That can raise the modelled offensive-rebound probability for a plan in which nobody attacks the rebound. Over the first 24 catalogue shots this candidate wins in one play, where the whole probability curve is weak and declining, so the recommendation reads as "this is not a rebound to chase". The artefact is stated rather than hidden: it is a consequence of the documented decision that Get back keeps its defender, and it would need a separate rule for when a defender abandons a retreating attacker to rebound.

## Heatmap coverage

Coverage is the fraction of total landing probability mass within 1.35 m of at least one player on a team. The radius is an explicit descriptive convention, using the existing assignment layer's spatial scale; it is not a calibrated personal catching radius. It uses all five team positions, including players holding or getting back, and counts each cell once per team. The phase keeps the underlying heatmap visible with stronger contrast; the two coverage percentages need not sum to 100% because teams are measured independently.

The Heatmap coverage phase compares release positions on the left with planned attacker and matched-defender targets on the right. It does not use future tracking or the recorded landing. The metric cards and individual attacker cues use this same definition. The assignment table's pre-existing relative zone score remains a separate ranking measure, not a fraction of total landing mass. Offensive/defensive rebound probabilities come from integrating the contest model over the landing surface and sum to one; coverage is not a substitute for that probability.

## Expected possession value

```text
EPV = P(make) × shot value
    + P(miss) × P(OREB | miss) × second-chance value
```

The second-chance term uses observed points after an offensive rebound. It communicates the tactical importance of positioning but remains an associative scenario estimate.

## Simulation

Every simulation samples, or accepts a chosen, landing point from the modelled surface and then samples a rebound outcome. It uses the currently edited release coordinates and roles. The top-down ball path is explanatory and is constrained not to cross the physical backboard segment; it is not a fitted 3D trajectory.

## Real-play comparison

The shared timeline now has five stages: Build-up, Landing heatmap, Player routes, Heatmap coverage, and Shot & rebound. Coverage lasts 3.3 model seconds, with a short target-position transition during playback. Seeking directly to Coverage shows the completed plan; role edits recalculate it without leaving this stage. Selecting a player name pauses both courts on that player's completed route and highlights the matched defender on Recommended. Route labels remain below the court, with on-court names hidden. The actual landing marker is only shown in the outcome phase. Embedded half-court views crop unused canvas margins for readability; full-court coordinates and fullscreen scale are unchanged.

The Real play workspace uses two aligned court stages: observed movement on the left and recommended positioning on the right. Each begins with the full-court build-up, then focuses on the active half court at release. One shared Still/Playback selector, Play control, clock, speed, restart, and timeline keep the two views synchronized. Still opens the completed Player routes snapshot; selecting Playback resets both courts to the build-up start. While paused or in Still, phase buttons show representative snapshots: opening frames except Coverage, which shows completed target positions. The complete-routes overview is the default on entering Still. Route explanations include Rebound and Get-back players in roster order with a 2.1-second model-time step. Both courts spotlight the same attacker; Recommended also shows the matched defender following the cut. Actual views use post-release tracking only as observed evidence. Recommended outcome playback keeps the recorded shot timing, ball track, and rebound landing fixed while replacing attacker movement with release-time assignments and defender movement with the modelled matchup projection.

The comparison therefore asks how the recommended positioning would interact with the same recorded miss. It does not sample a new landing or add random outcome noise. At the recorded landing point, Recommended selects the player with the highest deterministic contest score used by the simulation layer: distance to the landing, attacker friction and role, and the defensive contest advantage. That player closes to the ball and is labelled `Projected rebound`; the left court continues to show the recorded rebounder. This player-only projection does not represent uncertainty or team-rebound alternatives. It is an explanatory model output, not an observed or causal counterfactual fact. The landing heatmap remains a release-time estimate in both playbacks.

## Validation

### Defensive-rebound opportunities

The application focuses selection on misses whose observed rebound was defensive. Unknown outcomes are excluded; already successful offensive rebounds are not evaluation opportunities. This filter is applied to evaluation/selection only, not to the landing reference or choice-model training, which retain both outcomes.

Run `python scripts/rebound_opportunities.py --profile balanced --summary` for the complete cohort. The script excludes each evaluated game from the landing/time reference and fixes the selected coaching budget before evaluating the plan. It integrates the contest probability over the estimated landing surface without supplying actual rebound coordinates or the winner to the planner. It reports sum(P(OREB recommended)) and sum(P(OREB holding at release)), and their signed difference, including negative changes. The holding baseline uses the same defender-response/contest model, not observed future tracking. The UI's standard per-shot estimates still exclude the selected shot rather than its whole game.

These are expected opportunities under a heuristic model for comparable missed shots, not a count of guaranteed conversions of the recorded landings, and not a causal effect. The baseline is explicitly holding release positions, not the actual tactical policy. Conditioning evaluation on observed defensive outcomes limits generalisation; the calibrated choice-model scores below do not validate this separate geometric counterfactual model. Report any partial run (`--limit`) as incomplete.

Leave-one-game-out evaluation holds out each complete game, fits on the remainder, and compares against uniform choice and training-fold prevalence baselines. The checked-in report covers 655 shots and 10 games.

The dataset is small and teams are mostly seen in a single game. Therefore:

- no player height or external data is added;
- no player-specific rebounding-talent rating is presented;
- uncertainty and scope are more important than model complexity;
- results should not be described as causal or production-ready.
