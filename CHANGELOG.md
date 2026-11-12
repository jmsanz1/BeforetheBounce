# Changelog

Meaningful product, methodology, and documentation changes are recorded here. Small visual adjustments and internal refactors are grouped with the feature they support.

## Unreleased

### Added

- Added release-position advice, proposal C2 (`src/beforethebounce/release.py`, `GET /api/release-advice/{shot_id}`, the "Where to start from" panel under the trade-off curve). With the displayed roles held fixed, each planned rebounder is moved one metre from their release position in four directions, the matched defender follows, and the plan is scored again; the panel names the most valuable step per rebounder, or says that none adds a point. It is a modelled one-player sensitivity and is worded as one.
- Added an evidence screen, "Why it matters", which now opens the app (`frontend/src/Evidence.tsx`, `GET /api/insights`, `backend/insights.json`). It is a one-screen dashboard of six KPI cards (rebounds in play, what one is worth, bodies in the zone, what it costs, rebounds given away, how it is won), each with one figure and a small chart, with the full evidence behind a Details dialog, and leads into the decision lab, which keeps Real play, Simulations and Play Designer unchanged and is addressable at `#lab`. `python scripts/rebound_insights.py --output backend/insights.json` regenerates its data.
- Added a first part to `docs/INSIGHTS.md`, "Why it matters", with five findings that justify the product before describing how the rebound is won: 35.4% of chances end in a missed field goal and second-chance points exceed the final margin in 8 of 10 games; a second chance is worth the same 0.84 points as a fresh half-court chance in 2.9 s instead of 14.3; the defence outnumbers the attack in the rebounding zone on 66% of misses; quick baskets conceded after a defensive rebound follow the number of attackers back (21% with none, 8% with one, 4% with two) and not the number of crashers; 31% of defensive rebounds are secured with no attacker within 2 m. `scripts/rebound_insights.py` prints them and `load_game_context` supplies the all-chances denominators.
- Added `docs/INSIGHTS.md` and `scripts/rebound_insights.py`: nine descriptive findings from the 655 observed misses, each with a game-cluster bootstrap interval and a leave-one-game-out stability count. Headlines: a miss is a 2.18-point swing (superseded on 2026-11-11 by 1.12 points, see Changed); counted at rim time each extra attacker within 3 m multiplies the offensive-rebound odds by 1.64, against 1.24 counted at release; each extra crasher adds 15 points of opponent transition rate but no measurable opponent points, netting +0.18 points per miss; the weak-side maxim fails at 50.2%.
- Added a fitted rebound contest (`contest.py`, `scripts/fit_contest.py`, `contest_coefficients.json`), replacing the hand-set race. Out of game it improves log loss from 1.212 to 0.962 and removes an 8-point bias towards the defence.
- Added release velocities (`kinematics.py`), computed from pre-release tracking and attached to the choice sets, a momentum-aware reach with a turning cost, and defender pursuit with the measured reaction lag.
- Added `scripts/validate_positioning.py`, an out-of-game check of the landing surface and contest against real outcomes, and `scripts/plan_diagnostics.py`, which compares planned separation with real crashers like for like.
- Added the "How many to send" curve under the metric cards: expected offensive rebound for every rebounder count, the model's choice marked, transition-unsafe plans hatched, and a click applies a plan. Added an "Inside gained" column to the assignment table.

- Added a two-line plain-language summary of the recommendation above the metric cards, generated in `src/beforethebounce/explain.py` from the plan the model already produced so the words cannot drift from the numbers. The first line is the instruction: who attacks the rebound, where they stage, who gets back and what it is worth. The second is the single binding reason, picked in priority order from an uncovered runner, a crasher that would leave one free, the transition cap, a gain inside the materiality band, a coverage tie-break, or nothing left to gain.
- Added `docs/MODEL_REVIEW.md`: a measured review of the projected defensive response, with ranked proposals for realism and for coach usefulness, and `scripts/measure_defence_realism.py` so every number in it is reproducible. Headline finding: real attackers win a metre of separation on their matchup in 27.4% of matchups and the model allows it in 0.0%, because the defender's target is constructed from the attacker's target.

- Added `run.py`, a stdlib-only entry point that installs dependencies, clones the SkillCorner basketball open data into the Git-ignored `data/`, builds the compact caches, builds the React bundle and serves the API, skipping any step that is already satisfied. Docker remains the no-toolchain path.
- Added `docs/USAGE.md` with the interface walkthrough, individual commands, read-only API and project map, so `README.md` can stay inside the Analytics Cup 2.0 budget of 1,000 words and two figures or tables.
- Added the verified Analytics Cup 2.0 submission requirements to `docs/COMPETITION.md`: the three deliverables, the 2026-12-19 00:01 UTC deadline, the regional basketball tracks and the in-person finalist rule. Edition 1's Analyst/Research notebook template does not apply.
- Added `paint_cost_m` to the assignment payload and a Paint denial column to the assignment table.

- Added Heatmap coverage between Player routes and Shot & rebound, comparing release positions with planned positions. Attack/defence coverage counts landing mass within 1.35 m once per team; the phase uses a clearer heatmap without extra overlays. Metric cards show coverage and both rebound probabilities and recalculate with manual roles.

- Added a lessons-learned register for recurring errors, their causes, and testable prevention.

### Changed

- The automatic Real-play plan now sends at most three rebounders. The ten games hold six misses with four crashers and none with five, so larger plans are no longer chosen by default; they remain on the curve, outlined, and apply on click. Over the first 120 catalogue shots, plans of four fell from four to none, and the rebounder counts are two in 60, one in 30, three in 28, nobody in 2.
- The value of an offensive rebound is now 1.12 points [0.88, 1.38], replacing the "2.18-point swing". The swing added the opponent's possession only when the rebound was lost, although the opponent also gets the ball after the extra possession; both branches are now charged the opponent's next possession. Ten points of offensive-rebound rate is about 3.7 points per game, not 7, and an extra crasher nets +0.12 points per miss [0.01, 0.22], not +0.20.
- Added descriptive findings: per team and game 10.3 of 32.8 misses are won back and 6.3 are taken by the defence with no attacker within 2 m; each teammate of the shooter in a zone sized to the shot type adds +10.2 pp of offensive rebound [5.2, 15.1]; quick baskets by crashers and cover jointly, by who is back and how deep; uncontested rebounds by shot type and rebound length.
- The descriptive findings now read who won a rebound from the rebounding team instead of the `defensive` flag, which mislabels 13 team rebounds that went out to the defence as offensive. The observed offensive-rebound rate is 31.5%, not 33.4%. The same correction is applied to the choice model's cache, and everything downstream was regenerated: `docs/INSIGHTS.md`, the positioning validation (Brier 0.205 against 0.216, AUC 0.643), the choice-model validation (log loss 2.249, top-one 16.5%, team Brier 0.209 against 0.216) and the opportunity report (449 defensive rebounds, 111.12 against 138.00). The contest coefficients and the plan diagnostics are unchanged. No finding changed direction.
- The rebound contest is fitted: distance −1.60 per metre, defender +0.40, approach +0.57 per metre, hoop side −0.84. The three hand-set state offsets are gone; an attacker covering transition is out of the contest, so sending nobody scores zero. The browser reads the coefficients from the payload, which also removed a drift where the canvas lacked the transition penalty.
- Defender travel is decided by pursuit instead of a one-to-one cap on the attacker's travel. Planned crashers now gain a mean +1.29 m of inside position on their matchup against +1.08 m for real crashers; under the old cap the model allowed a metre of separation in 0% of matchups and now 17.5%, against 27.4% real.
- The automatic plan names a rebounder only if they can reach within 4.5 m of the rim, and the assignment charges the distance left to the zone when reach runs out. This fixes the shooter being labelled a rebounder while staying at the arc. Over the first 120 catalogue shots the plan sends two in 59, one in 30, three in 25, four in 4 and nobody in 2.
- The balanced opportunity report was rerun: 108.28 expected offensive rebounds holding release positions against 133.37 under the plan, across 436 observed defensive rebounds. The 2026-10-05 figures are void.
- A player assigned to transition cover is no longer treated as a rebounder. The contest model now distinguishes three states instead of two: attacking the rebound, holding balance, and covering transition. A player running back with their back to the ball is effectively out of the contest. Previously every non-rebounder carried the same mild penalty, so retreating players won rebounds and the plan that sent nobody scored 15 to 23% expected offensive rebound; it now scores 0.5%. Sending nobody fell from 10 of 60 catalogue shots to 1, and the probability curve rises from zero to two rebounders in 88% of shots against 71% before. These are structural assumptions, not fitted weights, and proposal P3 remains the way to estimate them.
- A defender whose matchup runs back on defence no longer chases them towards half court while the ball is in the air. They hold their rebounding position and turn to the ball, under the role `Turns to rebound`. Following a retreating attacker out of the play emptied the rebounding area. This reverses part of the 2026-10-10 decision that Get back retained its defender.
- No projected position, attacking or defending, sits under the basket or behind it. Every staging point is at least 1.25 m from the rim centre, the restricted-area arc, and never between the rim and the baseline inside the lane width. The constraint is applied to the candidate zones so the optimizer chooses the best legal spot rather than a corrected illegal one, and the same rule now covers the Play Designer closeout and its live drag preview. Before it, 16.7% of rebounder targets and 12.5% of defender targets sat inside the arc. It costs some modelled coverage, because 29% of landing mass per shot lies inside that arc, and two more plays out of 24 now correctly report no coverage improvement.
- A crasher may not leave a running defender behind them. On top of the count cap, a plan is only eligible if every defender already positioned to run is picked up by a retreating attacker who gets goal-side of them. Across 60 catalogue shots this rejected at least one candidate in 5, and in 1 shot no plan in range satisfies it, which the interface now states by name.
- The rebounding position is now contested rather than assigned. The release-time radial advantage decides who finishes in front: a defender who starts nearer the basket keeps the inside, an attacker who starts nearer keeps it and the defender finishes behind them, and a level pair finishes alongside each other with the body gap entirely lateral. Over the first 24 catalogue shots the attacker owns the inside at release in 8.3% of matchups and keeps it in 90% of those; previously the defender was clamped hoop-side in 100% of matchups, which made the defence unbeatable. Crashing in numbers now pays: mean expected offensive rebound rises from 0.149 with nobody to 0.238 with two, then flattens.
- The automatic plan can no longer leave the attack outnumbered in transition. Defenders beyond the arc and on the midcourt side of the free-throw line extended are counted as already running, and at least that many attackers get back. Across 60 catalogue shots this constrained the candidate set in 15 and changed the best-scoring count in 2. The interface states the count and the resulting cap.
- Plan selection now resolves a probability tie on spatial coverage before falling back to the fewest-rebounders rule. Selecting on expected offensive rebound alone could display a plan covering less landing mass than standing still, which happened in 1 of the first 24 catalogue shots, with 4 covering less than the observed positioning. The interface now states that no change is recommended when no plan improves on what the players already covered; that comparison reads observed movement, so it gates presentation only and never the plan or the aggregate report.
- The Heatmap coverage stage now draws the ball at the rim, which is the moment the stage and its caption describe, instead of leaving it at the release point.
- Phase buttons seek during playback instead of being disabled. A phase pressed while the replay runs jumps there and keeps playing; selecting an individual route or the all-routes overview still pauses, because those are inspections.
- Packaged the repository as the Analytics Cup 2.0 submission. The data root is now the in-repo `data/opendata-basketball/data` instead of a sibling directory, so a fresh clone resolves it without machine-specific setup. Python and frontend dependency versions are pinned, the regenerated lockfile reports no npm vulnerabilities, CI builds on Node 24 and runs the presentation tests, and backend messages and role labels are in English. Removed the unused Spanish standalone-HTML export left over from the retired Streamlit prototype.
- Fixed a double charge introduced with paint-entry resistance: `contact_cost_m` is the contest-friction input of the rebound-race model, so reporting the combined route cost there penalised rebounders twice, once in reach and once in the contest. Over the first 24 catalogue shots the model recommended sending nobody in 6 plays; with the costs separated that is 1, and the plan distribution returns to a mode of two rebounders.
- Recommended defenders now take and hold the hoop-side position instead of trailing on the perimeter side of their attacker, using the same close-out geometry as Play Designer. A rebounder's release-time reach is also charged for the metres of its route that cross the restricted area while a defender already owns that entry line, so planned routes into the paint are shortened rather than free. Defensive travel returns to the documented one-to-one cap on the matched attacker's travel; the former 15% allowance only existed to let a trailing defender chase an outside-position target. Modelled OREB, coverage, and chosen rebounder counts change for plays whose routes entered the paint.
- Real play's Player routes phase now advances each observed marker along its own route. A single shared clock left the spotlighted player far short of the line being drawn for them; attackers without a route in the sequence stay at release, matching the recommended court.
- Real play captions, route-name banners, the outcome banner, the progress bar, and player name labels are now placed in canvas space rather than inside the half-court camera, so the zoomed view no longer crops them. Coverage captions carry their own backdrop.
- Defenders now follow the final targets of their matched attackers for Rebound and Get back. Backend scoring and animation share travel-capped targets and matched movement progress, including the shooter's delay. Hold preserves release positions. Historical opportunity aggregates predate this correction.
- Player names in the left panel select an individual route in both courts. On-court names are hidden during routes, titles are centred, and name banners stay below the playing surface. Both panels are taller, all five roles fit without an internal scrollbar, and embedded half-court views crop unused canvas margins.

- Refined comparison snapshots: Still defaults to all completed player routes and Playback resets to the beginning. All four phase buttons show their opening frames; the final all-routes snapshot is reserved for the default on entering Still. Removed the visible Speed label and moved the shot clock beside the Real play title.

- Replaced per-court presentation selectors with one shared `Still / Playback` control in the replay bar. The four central phases now act as synchronized frame selectors whenever playback is paused or Still is active.
- Replaced Real play's fixed four-player recommendation with an adaptive comparison of zero through five rebounders. It selects the smallest plan within one percentage point of the maximum expected OREB probability; manual roles can also send all five.
- Replaced the shooter's fixed one-second delay with half of a shot-distance flight estimate fitted from 485 local trajectories. The interface distinguishes observed ball-to-rim time from the estimate used by redesigned plays, and Play Designer's aggressive profile is now `5+0`.

- Fixed replay orientation using release-time tracking rather than the end of the tracking window. Focusing on half court now preserves the observed attacking end even when the later transition crosses midcourt; no layout or zoom sizes changed.

- Focused the selectable analysis on observed defensive rebounds while retaining both outcomes in model reference data. Added expected offensive-rebound probability and a reproducible held-out-game opportunity report with an explicit holding-position baseline.
- Made the shooter eligible for automatic rebound plans with a one-second post-release delay, reduced reachable distance, and matching recommended/simulation playback timing. Observed tracking is unchanged.
- Removed extra fullscreen half-court enlargement and extended the Real play heatmap pause by one second at 1x; the UI is now frozen pending a new design request.

- Moved the shared four-phase guide between the Real play courts as a vertical sequence with the current step highlighted. Reduced full-screen player labels and half-court enlargement.

- Balanced Real play typography across headings, media selectors, playback controls, phases, and the shared player-role sidebar. Both courts use matching player-label sizes and two-line outcome banners, with larger controls in full screen and unchanged court dimensions.

- Rebuilt Real play as two aligned full-court stages for actual and recommended movement on one synchronized timeline. The recommendation holds the recorded miss fixed while projecting attacker assignments and defensive reactions.
- Added a synchronized release zoom to the active half court, 2.1-second route steps for Rebound/Get-back players, a base-colour spotlight that dims every non-moving player, half-court-safe name labels, one shared four-phase rail, restrained unnumbered Still targets, and larger recommended movement cues. The final frame now contrasts the observed rebounder with the deterministic projected winner at the same landing point. Full screen preserves the original full-court scale, moderately enlarges only the focused half courts, and its button also exits that mode.
- Real play renders the full court with uniform FIBA proportions and preserves each possession's original attacking direction in every view.
- Moved the analysis selector and Player roles into a persistent left sidebar, with the selected workspace on the right in every view.
- Merged Real play and Recommended positioning into one centred comparison workspace, with the live shot clock beside the shared replay controls.
- Separated public documentation, current working state, architecture, methodology, decisions, and competition framing.
- Added a milestone handoff workflow for compacting project context.
- Replaced elapsed playback timing with the shot clock remaining.
- Removed the temporary competition badge from the product interface.
- Simplified the replay outcome cue: the rebounder now keeps the normal marker size and receives an orange name outline alongside the final rebound banner.
- Removed the custom-strategy implementation copy from Player roles, reserving methodology explanations for a future dedicated page.

## 2026-09-29

### Added

- Aggressive, balanced, and defensive coaching profiles in Play Designer.
- Random and manually selected rebound landings inside the redesigned play simulation.
- Draggable attackers and defenders with automatic primary-defender following.
- Expected offensive-rebound probability alongside expected possession value.

### Changed

- Transition cover now targets dangerous release-time outlet lanes.
- Shooter closeout geometry scales with shot distance, recentres toward the middle, mirrors across court sides, and remains in bounds.
- Player-specific rebounding talent was postponed because the public sample cannot support a credible rating.

### Fixed

- Real-movement overlays and defender routes no longer interfere with the observed replay.
- Get-back routes include the shooter when the selected strategy assigns that role.

## Earlier development

- Replaced the Streamlit prototype with a React frontend served by FastAPI.
- Added observed tracking replay, landing simulations, coordinated positioning recommendations, Docker deployment, and leave-one-game-out validation.
