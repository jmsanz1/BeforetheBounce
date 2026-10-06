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

Real play evaluates coordinated plans with zero through five rebounders. For each count, everyone not rebounding is assigned transition cover. The displayed recommendation is the smallest count whose integrated team offensive-rebound probability is within one percentage point of the best candidate. This is a transparent materiality rule: it avoids sacrificing another transition player for a negligible model gain. It is not a learned transition-value optimum because transition points conceded are not available in the dataset.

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

The shooter's closeout is separate. Its radial geometry scales with shot distance. Its lateral component reduces toward the middle, mirrors on the opposite side of the court, balances shooter and hoop distance, and is clamped in bounds.

## Expected possession value

```text
EPV = P(make) × shot value
    + P(miss) × P(OREB | miss) × second-chance value
```

The second-chance term uses observed points after an offensive rebound. It communicates the tactical importance of positioning but remains an associative scenario estimate.

## Simulation

Every simulation samples, or accepts a chosen, landing point from the modelled surface and then samples a rebound outcome. It uses the currently edited release coordinates and roles. The top-down ball path is explanatory and is constrained not to cross the physical backboard segment; it is not a fitted 3D trajectory.

## Real-play comparison

The Real play workspace uses two aligned court stages: observed movement on the left and recommended positioning on the right. Each begins with the full-court build-up, then smoothly focuses on the active half court at release. One shared `Still / Playback` selector, Play control, clock, speed, restart, and timeline keep the two views synchronized. Still opens the completed Player routes snapshot; selecting Playback resets both courts to the build-up start. While paused or in Still, every phase button shows the first frame of that phase, including Player routes and Shot & rebound. The complete-routes overview is only the default on entering Still. Snapshot rendering makes the heatmap immediately visible at release and shows all completed routes without spotlighting a single player. Route explanations include only players assigned to Rebound or Get back, preserve their roster order, and use a 2.1-second model-time step. During each step, the same player is spotlighted on both courts while every other marker and defender is dimmed. Player labels are kept inside the visible half court. Actual views use post-release tracking only as observed evidence. Recommended views keep the recorded shot timing, ball track, and rebound landing fixed while replacing attacker movement with release-time assignments and defender movement with the modelled matchup projection.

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
