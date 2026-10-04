# Current project state

Last updated: 2026-10-04
Last verified: frontend build, 9 presentation tests, 38 Python tests (full suite plus added payload/leakage regression); normal-view browser QA and live API check of the 436 defensive-only choices. Fullscreen visual recheck was blocked by browser permission (not granted).

## Product now

Before the Bounce is a working React/FastAPI decision-support application. A user selects one of the public games and a missed shot, compares actual and recommended movement on two aligned court stages, runs rebound simulations, or redesigns the release by dragging players.

Real play keeps actual movement on the left and recommended positioning on the right. Each court has its own `Still / Playback` selector, but both views always share one Play/Pause control, restart, speed, shot clock, and hidden timeline. Switching a running Still view to Playback therefore reveals the same instant as the other court. The build-up begins on the full court; at release both views focus on the correct attacking half. Rebound/Get-back players are then shown in roster order with a 2.1-second model-time step. The same player is spotlighted simultaneously on both courts while every other player and defender fades into the base interface colour. One shared phase rail identifies Build-up, Landing heatmap, Player routes, and Shot & rebound; the active-player label remains below the court. Player name labels are constrained to the visible half court after zoom. Recommended Still routes use small, unnumbered endpoints. The final frame contrasts the recorded rebounder on the left with the deterministic projected winner at the same landing point on the right. In full screen, the full-court build-up retains its normal scale and the focused half courts are cropped/centred without additional enlargement; the same button enters and exits that mode.

Play Designer supports three coordinated coaching profiles and manual role overrides. Every attacker and defender can be moved. Primary defenders follow moved attackers unless moved explicitly; the shooter's closeout uses separate rim-aware geometry. The redesigned coordinates rebuild the landing surface, assignments, offensive-rebound probability, and expected possession value.

## Stable product decisions

- Comparison typography uses matching player-name sizes on both courts, readable 10–11 px desktop controls, and a vertical four-step phase list between the courts. Full screen uses smaller player labels and no extra half-court enlargement; controls remain readable. Outcome banners separate observed/projected context from the player's name.

- React/FastAPI is the only interface; Streamlit has been removed.
- Observed tracking is immutable and visually separate from recommendations.
- Actual and recommended Real play views share the recorded miss. The left names the observed rebounder; the right explicitly labels the deterministic model winner as projected.
- Real play courts share one synchronized timeline even while one or both are displayed as Still; per-court controls change presentation, not playback state.
- Real play changes from full court to the active half court at release and isolates one assigned mover at a time in both views; Hold players are not given an empty route step.
- Recommendations use only release-time information and are associative counterfactuals.
- Designer make, landing, and second-chance estimates exclude the selected game; the standard landing estimate excludes the selected shot itself.
- The small public sample remains the sole evidence base, so the product exposes limited support rather than claiming player-level talent.
- No height or other external player data is used.
- Automatic plans use at most four rebounders, including the shooter. A rebounding shooter starts 1 second after release; reachable distance is reduced accordingly.
- Coaching profiles are aggressive `4+1`, balanced `2+2+1`, and defensive `1+4`.

## Defensive-rebound opportunity analysis

The catalogue now selects only observed defensive rebounds (436 in the prepared sample). All eligible outcomes remain in the reference/training data. The expected offensive-rebound metric integrates the current plan over the landing surface. `scripts/rebound_opportunities.py --summary` evaluates the balanced profile on this cohort with each selected game excluded from the landing reference; `--profile` selects other risk budgets. It sums expected offensive rebounds and compares them with a holding-at-release baseline under the same contest model. Negative differences are retained. This is a heuristic opportunity estimate, not proof that those particular possessions would have converted. The choice-model validation below does not validate the counterfactual policy.

The real-play Landing heatmap pause lasts one extra wall-clock second at 1x. No further UI redesign is in progress.

## Current evidence

- Complete balanced opportunity run: 98.39 expected offensive rebounds versus 56.22 holding release positions across 436 observed defensive rebounds (+42.17 within-model). See `docs/OPPORTUNITY_REPORT.md` for interpretation and reproduction; these are not proven historical conversions.

- 655 eligible misses across 10 held-out games.
- Choice log loss: 2.242 versus 2.485 uniform.
- Top-one rebound winner: 16.5% versus 8.3% uniform.
- Team-OREB Brier score: 0.217 versus 0.223 prevalence.
- The main UI deliberately omits an evidence-strength panel; validation remains available separately.

## In progress

No implementation is intentionally left half-finished. Simulations remains available even though Real play now reuses its strongest explanatory ideas; removing or consolidating that tab is a future product decision.

## Next priorities

1. UI is frozen after the fullscreen-scale and heatmap-duration changes. Do not start further redesigns without a new request.
2. Decide whether Simulations still adds enough distinct value to remain a separate tab.
3. Tighten the competition story around the sporting decision, transparent methodology, and actionable coaching profiles.
4. Review whether the assignment explanation can be made more visual without adding information density.
5. Freeze a reproducible competition release and capture final screenshots or a short demonstration.

## Known limitations

- Ten public games are insufficient for credible player-specific rebounding talent.
- Expected second-chance value is observational, not causal.
- Transition cover is a geometry heuristic; transition points conceded are not modelled.
- The Recommended final winner is a deterministic player projection at the recorded landing; it does not display outcome uncertainty or team-rebound alternatives.
- The ball path is a top-down explanatory animation rather than a fitted 3D trajectory.
- Broadcast tracking measures player centres, not feet.

## Resume prompt

Use this in a fresh chat:

> Read `AGENTS.md` and `docs/PROJECT_STATE.md`. Check the working tree, then continue with the first relevant item under “Next priorities”. Load other documentation only when the task requires it.
