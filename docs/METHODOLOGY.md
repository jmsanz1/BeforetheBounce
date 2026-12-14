# Methodology

## Sporting question

Given the release-time geometry of a missed shot, how should the attacking team divide responsibility between offensive rebounding and transition defense?

The application answers with a transparent local recommendation. It does not claim that moving a player to the suggested location will causally create the displayed improvement.

## Leakage boundary

Model features use only information available at shot release. Future `rimLoc`, `reboundLoc`, the rebound winner, and post-release tracking are outcomes or visual evidence, never recommendation inputs. The observed replay may show them because it is explicitly the real play.

Release velocity is release-time information: it is a least-squares slope over the tracking frames in the 0.32 s up to and including the release frame (`kinematics.py`), capped at 5.4 m/s. A player dragged in Play Designer has no observed momentum at the new spot, so their velocity is zero.

The fitted contest (below) is trained on other shots' `rimLoc` positions and rebound spots. Those are labels and features of the training set, exactly as rebound winners are for the choice model; they are never inputs for the shot being planned, and the out-of-game checks refit the contest without the evaluated game.

## Rebound choice model

Each eligible missed, non-fouled field goal produces a 12-option choice set: ten players, offensive team rebound, and defensive team rebound. Candidate features include release-time hoop distance and angle, distance rank, nearest-opponent and matchup separation, inside position, local crowding, shooter status, and shot context.

A regularised conditional softmax returns one coherent distribution whose probabilities sum to one. Team offensive-rebound probability is the sum of attacking-player and offensive-team outcomes.

## Landing surface

An empirical kernel surface is conditioned on shot location, shot type, region, and three-point status. The standard analysis excludes the selected shot from its own surface. Play Designer excludes the selected game from local make, landing, and second-chance estimates. It accepts continuous coordinates, but the estimate is evaluated in explicit 0.75 m cells so a single pointer position does not imply point-level evidence.

## Coordinated assignment

The assignment layer sends selected attackers to distinct reachable landing zones. Its objective balances landing probability mass, travel time, overlap, spacing, and defensive friction. All five attackers, including the shooter and passer, are eligible for automatic and manual selection.

Defensive friction has two parts, both charged against release-time reach and both visible in the objective. Corridor contact costs up to 0.90 m when defenders can meet the route between the attacker and the candidate zone. Paint-entry resistance costs up to a further 1.4 m for the meters of that route lying inside the restricted area (within 5.8 m of the baseline and 2.45 m of the lane center) while at least one defender is both nearer the basket than the attacker and close to the entry corridor; the matched defender counts 1.3 times. A route into the paint is therefore shortened rather than free, so a recommended rebounder who cannot get past a hoop-side body is staged where they can actually arrive. This is geometric resistance, not a learned contest model.

### Fitted rebound contest

Who wins a ball that comes down at a given cell is a conditional logit over the ten players, estimated on the public games (`contest.py`, `scripts/fit_contest.py`). For each of 577 player-secured misses, the options are the ten players, the cell is where the rebound was secured, and the features are measured relative to that cell: distance from the player's position when the ball reaches the rim, a defender indicator, the approach (how much nearer the cell the player got between release and the rim), a hoop-side indicator (the player is nearer the rim than the cell, so the ball comes down over or behind them), and distance multiplied by the seconds the ball spends between the rim and the catch at that cell. Fitted coefficients, in logit units: distance −2.90 per meter, distance × catch time +1.33 per meter-second, defender +0.41, approach +0.57 per meter, hoop side −0.87.

#### Time off the rim

A miss that comes down far from the rim stays in the air longer, so a player who is farther from the spot has time to close the gap. The events give the frame the ball reaches the rim and the frame the rebound is secured; their difference grows with where the ball comes down, from a median 0.72 s inside 1.5 m of the rim to 0.92 s at 2.5–3.5 m and 1.40 s beyond 5 m. A least-squares fit gives catch time = 0.56 s + 0.125 s per meter of the cell's distance from the rim + 0.021 s per meter of shot distance. Both inputs are known before the catch: the cell is the point the contest is evaluated at, and the shot distance is known at release. The tracked ball height was also measured, but its peak after the rim barely changes with distance (a median of 3.45 m to 3.59 m), so it adds nothing the time does not.

Multiplying distance by that time lets the fitted contest weigh a head start by how long the ball is off the rim. The distance slope runs from about −1.95 per meter for a short rebound from a close shot (0.72 s) to −1.13 per meter for a ball 5 m out from a three (1.33 s): long rebounds are more of a scramble. Players nearer the spot are still favored; the box-out player under the rim loses a long ball because the player outside is nearer where it comes down, which distance and the hoop-side term already capture, and now that head start counts for less the longer the ball stays up.

Leave-one-game-out, with the catch-time model also refitted without the held-out game, adding the term lowers log loss from 0.962 to 0.944, and on the 159 rebounds secured beyond 2.5 m from 1.124 to 1.088. Team Brier falls from 0.136 to 0.135; top-one falls from 69.2% to 68.5%. It improves 7 of the 10 held-out games, so the gain is modest and consistent rather than large. Held-out calibration runs from 2.3% predicted / 3.4% observed in the lowest fifth to 70.5% / 74.1% in the highest. The interface reports, for each plan, how much landing mass comes down beyond 2.5 m, how long it stays off the rim, the attack's modeled share of long and short balls, and the attacker best placed for a long one.

Before this term, leave-one-game-out, the fitted contest scored a log loss of 0.962 against 1.212 for the former hand-set race (uniform 2.303), picks the actual rebounder first in 69.2% against 62.7%, and has a team Brier score of 0.136 against 0.148 (prevalence 0.203). The hand-set race was also biased towards the defense: it predicted a 20.6% offensive share where the observed share was 28.4%; the fitted one predicts 28.5%, and its held-out calibration runs from 2.4% predicted / 3.4% observed in the lowest fifth to 69.9% / 73.3% in the highest.

In the plan, each player is scored at their endpoint, with approach measured from their release position. That replaces the three hand-set state offsets: a crasher approaches, a Hold player does not. One structural rule remains, because it cannot be read off positions: an attacker assigned to transition cover has turned to run back and takes no part in the contest. Their endpoint is only a short step towards half court, so geometry alone would still let them win balls behind them. Route friction is the other input that cannot be fitted, because it describes a planned route; each meter of corridor contact adds 0.33 m of effective distance, the same exchange rate as the former race. The browser receives the coefficients with every analysis payload and runs the same function, with a test pinning the two implementations together.

Corridor contact is also the friction term of the rebound-race model; paint-entry resistance is not. A cost that already shortens a route must not be charged again in the contest, so the two are reported separately as `contact_cost_m` and `paint_cost_m`.

Real play evaluates coordinated plans with zero through five rebounders. For each count, the zone assignment picks the rebounders and a staging spot for each, and everyone else is assigned transition cover. Every candidate is then refined (`refine.py`, below) and priced in net points per miss: the fitted contest's offensive-rebound chance times the value of an offensive rebound, minus the rival transition points conceded, with crashers (within 4 m of the rim) and players back (more than 6.75 m out) counted by where the plan's players end, as the real play is counted. Where a player sent back cannot get behind the back line and covers no running defender, the same plan with that player holding the long rebound is also priced, and the better of the two is kept. The plan shown is the eligible candidate with the most net points; plans within half a point per 100 misses of it tie, and the smallest count breaks the tie. Eligible means inside the transition rules below, inside the evidence cap, and ending with at least one player back. Transition points come from the observed crasher and back grid of the evidence screen, so they are measured, not learned as an optimum.

### Refinement: the spots worth most, under the edit's rules

The zone assignment chooses who rebounds with a hand-weighted cost (short routes, landing coverage, room from the defenders, spacing). Its spots are sensible but not the best the contest allows, which let a coach drag a player and beat the model on every figure. `refine.py` therefore moves every attacker, one at a time, to the spot inside their reach that adds the most net points per miss, and sweeps again until no move adds anything. It is coordinate ascent on a grid, not gradient descent: reach, spacing and the crash-zone count are not smooth, so each player tries a 0.75 m grid of reachable spots, then 0.25 m and 0.1 m grids around the best. The rules are exactly the ones Edit recommendation applies in the browser, sent with every payload, so a dragged player meets the same limits and a single drag gains at most a few tenths of a point per 100 misses, the grid's resolution:

- Reach: the run in the ball's flight, momentum included, less the route's contact and paint-entry costs; the assigned spot is always inside.
- Role zones, so the role a coach reads and the count the price uses agree: a Crash player ends inside 4 m of the rim, a Long rebound player between 4 m and the 6.75 m back line, a Get back player beyond it. These are the evidence screen's lines, so a long rebounder standing just outside 4 m is priced as the data prices one; the search may use that edge. A player who cannot reach their zone in time gets as near as they can.
- Spacing: two attackers in the rebound fight end at least 1.5 m apart.
- Defense: the matched defender answers a moved man with the projection's own rule, heading for the contested spot next to the new target and getting as far as their pursuit allows by the time he arrives. A man drifting away from the rim, to the long rebound, is not followed out; his defender stays for the ball, as for a man running back.

A rebounder's contest friction is the contact cost of the route actually run. Refinement adds about two seconds to an analysis. Over 40 catalog plays drawn at random, the refined plan's modeled offensive-rebound chance averages 40% against 32% for the real positions, and transition conceded falls from 21 to 16 points per 100 misses: +14.5 net points per 100 misses on average (median +11), about +4.8 points a game at 33 misses per team game. That is a ceiling, not a forecast: it assumes every player reaches their spot and loses no duel, and the search maximizes the same model it is scored by. The evidence screen reaches a similar figure (+4.6 points a game) from observed rates alone.

The automatic choice also stops at three rebounders. Of the 655 cohort misses, 104 had three attackers within 4 m of the rim when the ball arrived, six had four and none had five, so nothing observed can support a larger crash. Plans with four and five rebounders are still evaluated, returned with `withinEvidence: false`, drawn outlined on the trade-off curve and applied on click; the detail reports `evidenceCapApplied` when the model alone would have sent more. Over the first 120 catalog shots, plans of four rebounders fell from four to none.

Transition safety is a hard constraint rather than a preference. A defender beyond the three-point arc and on the midcourt side of the free-throw line extended cannot contest the rebound, so they are counted as already positioned to run. Two rules follow. The plan may send at most as many rebounders as leaves that many attackers getting back, so the attack is never outnumbered in transition; with one defender running, at least one attacker returns. And the check is made defender by defender, not only on the count: a plan is eligible only if every running defender is picked up by a retreating attacker who reaches goal-side of them, so an attacker never crashes while leaving a runner behind. Where no plan in range satisfies that, the least exposed plan is used and the uncovered runner is named in the interface. Both rules apply to the automatic recommendation only, because explicit manual roles are the user's choice, and both use release positions.

No projected position sits in the dead space at the basket. Every staging point, for either team, is at least 1.25 m from the rim center, the radius of the restricted-area arc, and never between the rim and the baseline inside the lane width. The reasoning is positional rather than statistical: from the arc a player still covers the whole area under the rim within the 1.35 m coverage radius, while under the basket they cannot react to a ball coming off at an angle, and behind the backboard there is nothing to win. The constraint is applied to the candidate staging zones so the optimiser selects the best legal position instead of a corrected illegal one. It costs modeled coverage, because about 29% of landing mass per shot lies inside that arc and about 17% behind the rim inside the lane, and that cost is reported rather than absorbed.

A recommendation is only presented as an improvement when it covers more landing mass than the players already covered at the rim. When no plan clears that bar, the interface says so and labels the recommended court as a comparison rather than an instruction. That check reads observed movement, so it gates presentation only: the plan itself is still built from release-time information, and the aggregate opportunity report uses the ungated plan.

### Reach with momentum

Reach is no longer computed from rest. During a 0.12 s reaction the player carries on at their release velocity; the acceleration budget (3.0 m/s², capped at 5.4 m/s) is then spent first on cancelling the component of that velocity across the route, which is the turning cost, and only then on the route itself, braking a backwards component before accelerating. A player already moving towards a zone arrives earlier; one moving away or across it pays for turning. Release velocity is measured, not assumed: projected forward, it explains rim-time displacement with correlations of 0.66 (x) and 0.62 (y) across 6,550 player-shots, and players carry on for about 0.6 s of it.

The automatic plan only names a player a rebounder if they can reach a staging point within 4.5 m of the rim. Three in four misses, even from three, are secured within 3 m (`docs/INSIGHTS.md`). Without it the shooter, still landing from the jump, could be "sent" to a staging point at the arc. The assignment objective now also charges the distance still left to the assigned zone when reach runs out, so a player who barely moves is no longer cheap. When fewer attackers can reach than a candidate count asks for, that count is not offered, and the explanation says how many can. Manual roles and the Play Designer profiles are not filtered.

When assigned to rebound, the shooter starts halfway through estimated ball flight, from rest. Flight time is a clipped linear release-time estimate, `0.7977 + 0.0828 × shot distance (m)`, fitted on 485 local tracking trajectories with a median observed flight of 1.32 seconds. The selected play's future trajectory is not used by the recommendation. The acceleration/speed envelope uses the remaining time until the expected rebound, with no minimum reach floor for the shooter. Recommended playback uses the same delay; observed playback remains untouched. The interface may show observed ball-to-rim time as descriptive evidence, separately from the release-time estimate used by the plan.

The coaching profiles fix the risk budget before optimization:

| Profile | Rebound | Get back | Hold |
|---|---:|---:|---:|
| Aggressive | 5 | 0 | 0 |
| Balanced | 2 | 2 | 1 |
| Defensive | 1 | 4 | 0 |

Within that budget, rebounders are chosen against the landing surface and current geometry. Remaining transition players are selected by how efficiently they can get goal-side of dangerous outlet threats. Consequently, the same profile can assign different players after the user moves them.

### Release-position advice

A coach controls where a player stands at release, not what they do in the air. `release.py` holds the displayed plan's roles fixed and, for each planned rebounder other than the shooter, moves the release position one meter in four directions: at the rim, away from it and either way around it. The matched defender follows with the Play Designer's proportional rule, release velocities are kept so the difference is the position alone, and the plan is assigned, defended and scored again. A step is discarded when it leaves the floor, enters the rim keep-out, makes the roles infeasible or leaves more running defenders unattended than the plan already does. The best step per rebounder is reported with its change in modeled offensive-rebound probability, and counts as advice only at one percentage point or more, the materiality used in plan selection.

Players the plan keeps back are not moved: in the model their step changes the rebound only through the defender it drags along. The advice is a one-player, one-step sensitivity of the model at release-time inputs, not a joint optimum and not an estimate of what would have happened.

## Defender response

Tracked matchup identifiers are preferred; a one-to-one spatial fallback resolves missing or duplicated matches. Each non-shooting attacker brings along one primary defender until that defender is manually moved. Defender travel is decided by pursuit, described below.

A defender whose matchup is assigned to transition cover does not follow them. Nobody chases a player running back on defense while the ball is in the air: that defender holds their rebounding position and turns to the ball. Following a retreating attacker towards half court emptied the rebounding area and made the plan that sends nobody look competitive.

For every other role, each defender follows the assigned attacker's displacement and then contests the rebounding position. Who ends up in front is decided by the release-time radial advantage, because the pair fight for the basket side and whoever is already nearer the rim normally wins it. A defender clearly nearer the rim than their attacker keeps the inside; an attacker clearly nearer the rim keeps it and the defender finishes behind them; within a 0.35 m band neither owns the front and they finish alongside each other with the body gap entirely lateral. The defender is placed in polar coordinates around the basket, so the radial offset is purely who is in front and the angular offset is purely how far apart they are shoulder to shoulder. The measured lateral shade is preserved and the body gap scales with the convergence on the basket, never below 0.42 m. An earlier version clamped the defender hoop-side unconditionally, which made the defense impossible to beat whatever the attacker did. This applies to Rebound and Get back; a Hold player keeps the defender at release.

The contest point is where the defender wants to be; how far they get is pursuit, not construction. The attacker's arrival time at their endpoint is computed from the same momentum-aware reach. The defender then gets that long, starting from their own release velocity and reacting 0.125 s later, the measured mean onset lag behind their matchup. A defender moving the wrong way, or across the attacker's route, falls short of the contest point, which is how an attacker wins separation. The integrated rebound estimate and playback use the same endpoints. This replaced a one-to-one cap on the attacker's travel distance, under which the defense answered every route.

Validated like for like against real tracking, and not tuned to it: real attackers who close more than 1 m on the rim between release and rim time gain a mean +1.08 m of inside position on their matchup (sd 1.30), at least a meter in 48.4% of 855 pairs, and lose a meter in 3.5%. Planned rebounders who close more than 1 m on the rim gain +1.29 m (sd 1.03), at least a meter in 55% of 80 pairs over the first 120 catalog shots, and lose a meter in none. The center is right; the spread is still narrower than real, because the model has no losing duels. On the older all-matchups separation measure the model now lets the attacker win a meter in 17.5% of matchups against 27.4% real, where it was 0%. Reproduce with `python scripts/plan_diagnostics.py --shots 120` and `python scripts/measure_defence_realism.py --api http://127.0.0.1:8000`. Playback advances each matched pair with the same progress and shooter delay. These are geometric responses, not learned defensive behavior.

The shooter's closeout is separate. Its radial geometry scales with shot distance. Its lateral component reduces toward the middle, mirrors on the opposite side of the court, balances shooter and hoop distance, and is clamped in bounds.

### The zero-rebounder candidate

Sending nobody now scores exactly zero modeled offensive rebound, because every attacker is covering transition and therefore out of the contest. The former artifact, where a plan that sent nobody could score well because retreating players still contested, is gone. The automatic plan sends nobody only when no attacker can reach the rebounding area, which happened in 2 of the first 120 catalog shots.

## Heatmap coverage

Coverage is the fraction of total landing probability mass within 1.35 m of at least one player on a team. The court draws each player's 1.35 m reach as a disc of the team color that fades toward its edge. The radius is an explicit descriptive convention, using the existing assignment layer's spatial scale; it is not a calibrated personal catching radius. It uses all five team positions, including players holding or getting back, and counts each cell once per team. The phase keeps the underlying heatmap visible with stronger contrast; the two coverage percentages need not sum to 100% because teams are measured independently.

The Heatmap coverage phase compares release positions on the left with planned attacker and matched-defender targets on the right. It does not use future tracking or the recorded landing. The metric cards and individual attacker cues use this same definition. The assignment table's pre-existing relative zone score remains a separate ranking measure, not a fraction of total landing mass. Offensive/defensive rebound probabilities come from integrating the contest model over the landing surface and sum to one; coverage is not a substitute for that probability.

## Expected possession value

```text
EPV = P(make) × shot value
    + P(miss) × P(OREB | miss) × second-chance value
```

The second-chance term uses observed points after an offensive rebound. It communicates the tactical importance of positioning but remains an associative scenario estimate.

## Simulation

Every simulation samples, or accepts a chosen, landing point from the modeled surface and then samples a rebound outcome. It uses the currently edited release coordinates and roles. The top-down ball path is explanatory and is constrained not to cross the physical backboard segment; it is not a fitted 3D trajectory.

## Real-play comparison

The shared timeline now has five stages: Build-up, Landing heatmap, Player routes, Heatmap coverage, and Shot & rebound. Coverage lasts 3.3 model seconds, with a short target-position transition during playback. Seeking directly to Coverage shows the completed plan; role edits recalculate it without leaving this stage. Selecting a player name pauses both courts on that player's completed route and highlights the matched defender on Recommended. Route labels remain below the court, with on-court names hidden. The actual landing marker is only shown in the outcome phase. Embedded half-court views crop unused canvas margins for readability; full-court coordinates and fullscreen scale are unchanged.

The Real play workspace uses two aligned court stages: observed movement on the left and recommended positioning on the right. Each begins with the full-court build-up, then focuses on the active half court at release. One shared Still/Playback selector, Play control, clock, speed, restart, and timeline keep the two views synchronized. Still opens the completed Player routes snapshot; selecting Playback resets both courts to the build-up start. While paused or in Still, phase buttons show representative snapshots: opening frames except Coverage, which shows completed target positions. The complete-routes overview is the default on entering Still. Route explanations include Rebound and Get-back players in roster order with a 2.1-second model-time step. Both courts spotlight the same attacker; Recommended also shows the matched defender following the cut. Actual views use post-release tracking only as observed evidence. Recommended outcome playback keeps the recorded shot timing, ball track, and rebound landing fixed while replacing attacker movement with release-time assignments and defender movement with the modeled matchup projection.

Position match is descriptive. For each attacker it compares where the player really stood when the ball reached the rim with where the shown plan puts them at that moment: 100% on the planned spot, 20 points less per meter of distance, 0% from 5 m. The Player routes stage shows each player's match on both courts; the Heatmap coverage stage shows the team match, the mean of the five. It measures how far the real play was from the plan, not whether the plan would have worked.

In Edit recommendation the coach moves where each attacker ends, under the refinement's rules above: the dashed outline is the ground their run covers, the shaded part is where their role lets them end, and a spot too close to a teammate in the rebound fight is refused. The matched defender answers with the projection's rule, a rebounder's friction follows the new route, and a player getting back stays out of the contest, so moving them changes the rebound chance only through the count of players back. The edited chance moves the plan's chance by the change in the fitted contest, in logit units, so an untouched plan reads exactly the model's figure, and the edited plan is priced like the model's, with crashers and players back counted from where the players end.

The comparison therefore asks how the recommended positioning would interact with the same recorded miss. It does not sample a new landing or add random outcome noise. At the recorded landing point, Recommended selects the player with the highest utility under the fitted contest: distance to the landing, approach, hoop side, the defender term and attacker friction, with transition-cover attackers out of the contest. That player closes to the ball and is labeled `Projected rebound`; the left court continues to show the recorded rebounder. This player-only projection does not represent uncertainty or team-rebound alternatives. It is an explanatory model output, not an observed or causal counterfactual fact. The landing heatmap remains a release-time estimate in both playbacks.

## Validation

### Defensive-rebound opportunities

The application focuses selection on misses whose observed rebound was defensive. Unknown outcomes are excluded; already successful offensive rebounds are not evaluation opportunities. This filter is applied to evaluation/selection only, not to the landing reference or choice-model training, which retain both outcomes.

Run `python scripts/rebound_opportunities.py --profile balanced --summary` for the complete cohort. The script excludes each evaluated game from the landing/time reference and fixes the selected coaching budget before evaluating the plan. It integrates the contest probability over the estimated landing surface without supplying actual rebound coordinates or the winner to the planner. It reports sum(P(OREB recommended)) and sum(P(OREB holding at release)), and their signed difference, including negative changes. The holding baseline uses the same defender-response/contest model, not observed future tracking. The UI's standard per-shot estimates still exclude the selected shot rather than its whole game.

These are expected opportunities under a heuristic model for comparable missed shots, not a count of guaranteed conversions of the recorded landings, and not a causal effect. The baseline is explicitly holding release positions, not the actual tactical policy. Conditioning evaluation on observed defensive outcomes limits generalisation; the calibrated choice-model scores below do not validate this separate geometric counterfactual model. Report any partial run (`--limit`) as incomplete.

Leave-one-game-out evaluation holds out each complete game, fits on the remainder, and compares against uniform choice and training-fold prevalence baselines. The checked-in report covers 655 shots and 10 games.

### The positioning layer against real outcomes

`scripts/validate_positioning.py` scores the two layers the recommendation is built on against what actually happened, with every game held out of both. For each of the 655 misses it builds the landing surface from the other nine games, fits the contest on the other nine games, places the ten real players at their rim-time positions and integrates the contest over the held-out surface. The real landing spot is used only to score.

- The predicted offensive-rebound probability has a Brier score of 0.204 against 0.216 for the training-fold prevalence, AUC 0.646, a mean of 30.9% against 31.5% observed, and is calibrated by fifth: 16.8% predicted / 16.0% observed up to 46.1% / 44.3%. Rerun 2026-11-19 with the catch-time term; before it, 0.205, AUC 0.643 and 46.0% / 42.7% in the top fifth.
- Attack heatmap coverage, the interface's headline measure, is associated with real outcomes: the offense won 17.7% of misses in the lowest coverage quartile (mean 15% coverage) and 42.1% in the highest (56%), an odds ratio of 1.32 [1.15, 1.51] per 10 points of coverage.

This is correlational: it shows that the quantities the plan optimises track real rebounds out of game, not that a recommended move would have won a particular one.

### Descriptive findings

`docs/INSIGHTS.md` and `scripts/rebound_insights.py` report what the observed rebounds say, independently of any model. The first part argues why the rebound matters: how much of the game ends in a miss, what a second chance is worth, who is in the rebounding zone, what exposes a team to a quick basket, and how many defensive rebounds go unchallenged. The second describes how it is won: the value of a miss, bodies at the rim at arrival, the transition cost of crashing, inside position, the flight as the decision window, the weak-side maxim and rebound length.

The dataset is small and teams are mostly seen in a single game. Therefore:

- no player height or external data is added;
- no player-specific rebounding-talent rating is presented;
- uncertainty and scope are more important than model complexity;
- results should not be described as causal or production-ready.
