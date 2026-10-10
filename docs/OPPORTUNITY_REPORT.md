# Defensive-rebound opportunities

Historical result: this run predates the 2026-10-10 matched-defender following correction. The values below have not been rerun with current code and must not be reported as current model results. The command below now evaluates the updated model.

Run date: 2026-10-05. Complete prepared-data cohort: **436 observed defensive rebounds** across the public ten-game sample. Profile: **balanced**, two rebounders, two transition defenders, one holder. The shooter is eligible halfway through estimated ball flight. No external player data is used.

| Model expectation | Rebounds | Rate |
|---|---:|---:|
| Hold release positions | 56.22 | 12.90% |
| Coordinated balanced plan | 98.50 | 22.59% |
| Signed difference | +42.27 | +9.70 percentage points |

These are sums of probabilities over modelled landing surfaces, **not counts of proven conversions at the recorded landings**. The observed outcome of every selected event was defensive, but the model assigns nonzero baseline chances because its reference is holding release positions under a stochastic contest model, not a reconstruction of the observed tactical policy. Consequently, 98.50 must not be described as the improvement caused by positioning; the within-model difference is 42.27.

For each evaluated play, the selected game is excluded from the landing/time reference. Reference data retain offensive and defensive rebounds. Plans do not receive the actual rebound location or winner. Negative improvements are included in the aggregate. No confidence interval or causal calibration is claimed. The existing choice-model validation evaluates a different predictive layer and does not validate these counterfactual gains.

Reproduce with:

```powershell
python scripts/rebound_opportunities.py --profile balanced --summary
```

Omit `--summary` for per-shot diagnostics. Other profiles can be evaluated with `--profile aggressive` or `--profile defensive`; those aggregate results have not been run for this report. `--limit` explicitly produces an incomplete smoke test and must not be presented as the full cohort.
