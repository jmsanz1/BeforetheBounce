# Current project state

Last updated: 2026-10-10.
Verification: frontend build, 13 presentation tests, and all 47 Python tests passed. Browser QA confirmed Coverage in Playback and Still, role-dependent recalculation while remaining in Coverage, individual route selection, and equal 460 px desktop panels with no roster overflow.

## Product now

Before the Bounce is a React/FastAPI app using SkillCorner ACB data to compare observed rebound movement with modelled recommendations. It is the Analytics Cup 2.0 basketball entry. The earlier Streamlit prototype has been retired and deleted; this repository is the only implementation.

Real play has two synchronized courts and five stages: Build-up, Landing heatmap, Player routes, Heatmap coverage, Shot & rebound. One Still/Playback switch, Play/Pause, restart, speed, and shot clock control both courts. Still defaults to completed routes. Phase buttons work while paused or in Still; Coverage shows the completed spatial plan immediately. Selecting a player name pauses on that individual's routes in both courts. Route names are below the court, without on-court name boxes. The recommended defender remains visible beside the selected attacker.

Coverage compares release positions on the left with planned positions on the right, using only release-time estimates. The phase shows the same landing heatmap with stronger contrast and no team-colour overlays. Coverage is total landing mass within 1.35 m of at least one team member, with no within-team double counting. Team totals can overlap. Individual attacker cues use the same definition; the assignment table's old relative zone score remains separate. Metric cards show attack/defence coverage, offensive/defensive rebound probabilities, and observed ball-to-rim time. Editing roles refreshes Coverage without returning to Build-up.

Defenders follow their assigned attackers' final targets and take the hoop-side position for both Rebound and Get back, using the same close-out geometry as Play Designer. Hold preserves release positions. Defensive endpoint travel is capped one-to-one by attacker travel before model scoring, so an attacker who already owns inside position at release keeps it. Entering the restricted area is no longer free: a rebounder's release-time reach is charged up to 1.4 m for the paint metres of its route that a hoop-side defender can deny, on top of the existing 0.90 m corridor contact cost. Animation uses those same endpoints and matched progress, respecting the shooter's delay. Observed tracking is unchanged. The actual landing is only marked in the outcome phase.

Plan selection breaks a probability tie on spatial coverage before applying the fewest-rebounders rule, and the interface says when no plan improves on the observed coverage. The automatic plan may not leave the attack outnumbered in transition: defenders already positioned to run are counted and at least that many attackers get back, which the interface states. Heatmap coverage draws the ball at the rim. Phase buttons seek during playback without stopping it; route and overview selections still pause.

In Player routes, each observed marker now travels its own complete route during its own step instead of sharing one clock across the whole phase; attackers without a route in the sequence stay at release, matching the recommended court. Canvas captions, route-name banners, the outcome banner, the progress bar and player name labels are drawn outside the half-court camera, so the zoom no longer crops them.

Player roles and the court workspace share a taller desktop row with all five role controls visible. Embedded half-court views crop unused canvas margins; full-court orientation and fullscreen scale are preserved. The shot clock is in the shared control bar and court titles are centred.

Play Designer still offers aggressive (5 rebound), balanced (2 rebound, 2 retreat, 1 hold), and defensive (1 rebound, 4 retreat) profiles, draggable players, linked defenders, and expected possession value. Simulations offers random or chosen landings.

## Stable decisions

- React/FastAPI is the sole UI. The Streamlit prototype is gone; do not reintroduce Streamlit files or dependencies.
- Observed tracking is immutable; recommendations are modelled counterfactuals, not causal facts.
- Recommendation inputs use only release-time data. Actual outcomes are descriptive comparison evidence.
- Still defaults to completed routes; Playback resets to Build-up. Both courts share phase navigation.
- All five attackers may rebound. Automatic Real play chooses the fewest rebounders within one percentage point of maximum expected OREB; manual roles override this choice.
- The shooter starts after half a distance-based estimated ball-flight time. Observed rim time is descriptive only.
- Coverage and probability are different measures. The 1.35 m coverage radius is an explicit descriptive convention, not a fitted catching radius.
- No external player data or player-specific talent ratings are added.

## Evidence and limitations

- STALE: every previously reported per-play figure predates the 2026-10-10 inside-position and paint-resistance correction and must be re-measured before use. The earlier Mills corner example (approximately 44% modelled OREB, 59% attack coverage, 36% defence coverage, four recommended rebounders; 37%/53%/42% with Guerra on Hold) is not a current-model result. Spot checks after the correction show both the chosen rebounder count and modelled OREB moving for plays whose routes crossed the paint.
- Calibration check of paint-entry resistance over the first eight catalogue shots, holding the inside-position fix constant: recommended rebounder routes ending inside the paint fell from 12 to 10, mean recommended rebounders from 2.00 to 1.88, mean rebounder travel from 0.88 m to 0.86 m, and mean modelled OREB from 0.211 to 0.210. The term shortens contested routes without dominating the plan. An earlier, larger-looking measurement of this same check (12 to 7, 2.00 to 1.38, 0.211 to 0.186) was produced while the route cost was also being charged as contest friction, and is void. Eight shots is a calibration sanity check, not a validation sample.
- Across the first 24 catalogue shots the recommended plan is two rebounders in 16 plays, three in 4, four in 2, one in 1 and zero in 1. The single zero-rebounder plan is the documented artefact in `docs/METHODOLOGY.md`.
- Choice-model validation remains 655 shots across 10 held-out games: log loss 2.242 vs 2.485 uniform, top-one 16.5% vs 8.3%, team Brier 0.217 vs 0.223. This validates a different layer, not the geometric counterfactual policy.
- The historical 436-shot balanced opportunity report predates the defender correction. Its 98.50 vs 56.22 aggregates have NOT been rerun and are not current-model results.
- Team coverage may total over 100% because both teams can contest the same mass. Rebound probabilities sum to 100%.
- Ten public games cannot support player-specific talent or causal claims. Transition points conceded are not modelled.
- The final recommended winner is deterministic at the recorded miss; probability cards integrate over the entire estimated surface.

## Competition packaging

The repository is packaged for the Analytics Cup 2.0 three-part submission: public GitHub repo with `LICENSE.md` (MIT), a README inside the 1,000-word and two-figure budget, and a one-minute YouTube pitch that still has to be recorded. `docs/COMPETITION.md` holds the verified requirements and the open items. `run.py` is the single entry point: it installs dependencies, clones the SkillCorner dataset into the Git-ignored `data/`, builds caches, builds the frontend and serves the API, skipping any completed step. Docker remains the zero-toolchain path. Frontend and Python dependency versions are pinned, `npm audit` is clean, and backend-facing strings and role labels are in English.

## Known limiting defect

The rebounding position is now contested on release-time geometry, so the defence is no longer unbeatable: over the first 24 catalogue shots the attacker owns the inside at release in 8.3% of matchups and keeps it in 90% of those, and a level pair finishes alongside. What is still missing is separation. Real separation between release and the rim moves with a standard deviation of 1.77 m and the attacker wins at least a metre in 27.4% of matchups; on the model's plans the mean change is -0.38 m, the spread is 0.80 m and the attacker never wins a metre. Closing that needs the pursuit model in proposal P1, which is not implemented. `docs/MODEL_REVIEW.md` records the measurements, the caveats on that comparison, the ranked fixes and the coach-facing product gaps. Reproduce with `python scripts/measure_defence_realism.py --api http://127.0.0.1:8000`.

## Working state and next steps

The requested implementation is local and uncommitted; no push or deployment was requested. Earlier route-selection changes were preserved. No implementation is deliberately left unfinished.

Next work should follow the user's direction. Before citing current aggregate opportunity gains, rerun `scripts/rebound_opportunities.py --profile balanced --summary`. Competition narrative, final release capture, and whether Simulations adds distinct value remain later product decisions.

## Resume prompt

Read `AGENTS.md` and `docs/PROJECT_STATE.md`, inspect the working tree, and load only task-relevant documentation. Continue in BeforetheBounce, preserving observed tracking and existing local changes.
