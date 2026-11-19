# Defensive-rebound opportunities

Run date: 2026-11-19, with the fitted contest including the time-off-the-rim term, momentum-aware reach, defender pursuit and the three-rebounder cap of the automatic plan (the balanced profile used here has its own fixed budget). Complete prepared-data cohort: **449 observed defensive rebounds** across the public ten-game sample. Profile: **balanced**, two rebounders, two transition defenders, one holder. The shooter is eligible halfway through estimated ball flight. No external player data is used.

| Model expectation | Rebounds | Rate |
|---|---:|---:|
| Hold release positions | 111.87 | 24.92% |
| Coordinated balanced plan | 137.34 | 30.59% |
| Signed difference | +25.47 | +5.67 percentage points |

These are sums of probabilities over modelled landing surfaces, **not counts of proven conversions at the recorded landings**. The observed outcome of every selected event was defensive, but the model assigns nonzero chances because it integrates over the landing distribution a coach would have faced at release, not over the landing that happened. Consequently, 137.34 must not be described as the improvement caused by positioning; the within-model difference is 25.47, about one offensive rebound in every 18 of these misses.

The 2026-11-10 run, before the time-off-the-rim term, gave 111.12 holding and 138.00 under the plan, +26.89.

Both rows rose and the gap narrowed against the 2026-10-05 run (56.22 holding, 98.50 balanced). That is the contest being refitted: the hand-set race predicted a 20.6% offensive share where 28.4% was observed, so it undervalued every position, and the held-out fitted contest is calibrated (`docs/METHODOLOGY.md`). The earlier figures are void.

The cohort grew from 436 to 449 on 2026-11-10: 13 team rebounds that went out to the defence had been labelled offensive by the provider's flag and were therefore missing from it. The 2026-10-20 figures on 436 rebounds were 108.28 and 133.37.

For each evaluated play, the selected game is excluded from the landing/time reference. The contest coefficients are fitted on all ten games; refitting them per held-out game is what `scripts/validate_positioning.py` does for the predictive check, and is not repeated here. Reference data retain offensive and defensive rebounds. Plans do not receive the actual rebound location or winner. Negative improvements are included in the aggregate. No confidence interval or causal calibration is claimed.

Reproduce with:

```powershell
python scripts/rebound_opportunities.py --profile balanced --summary
```

Omit `--summary` for per-shot diagnostics. Other profiles can be evaluated with `--profile aggressive` or `--profile defensive`; those aggregate results have not been run for this report. `--limit` explicitly produces an incomplete smoke test and must not be presented as the full cohort.
