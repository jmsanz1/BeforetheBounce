# Competition framing

The PySport Analytics Cup 2.0 evaluation gives equal weight to relevance, methodology, originality, communication, and open-source potential. The final narrative should make each dimension visible without overloading the interface.

## Submission requirements

Re-checked on 2026-12-16 in a browser against the official rules page, <https://pysport.org/analytics-cup/editions/analytics-cup2/rules>, which supersedes the 2026-10-10 reading of the submission portal. The earlier one-minute video limit is out of date: the rules now allow up to three minutes. Edition 1's Analyst/Research track split and its `submission.ipynb` template do **not** apply to this edition.

A submission has exactly three parts:

| Part | Requirement | Status |
|---|---|---|
| Video | YouTube video of **at most three minutes**, presented and voiced by the entrant or teammate. It must cover what you did, why you chose this problem and how you solved it, and **end with the project's implications and open-source potential** | **Outstanding — must be recorded** |
| Repository | Public GitHub repo under an open-source licence, with `LICENSE.md`, containing all resources, files and code (except the data); it should work out of the box | Content ready at <https://github.com/jmsanz1/BeforetheBounce>: MIT, `run.py`, Dockerfile, data cloned at runtime. **Still private by choice — switch to public before submitting** (`gh repo edit jmsanz1/BeforetheBounce --visibility public`). The history was audited and contains no data, pickles, secrets or env files; the largest blob ever committed is 73 KB. |
| README | `README.md` of at most 1,000 words with at most two figures or tables in total, **written in your own words and aligned with the three-minute video**, with enough documentation to reproduce the results in a clean environment | Draft updated 2026-12-16 to match the video: 986 words by `wc -w`, one table, no figures; one figure slot left for the hero GIF. **Rewrite in your own words before submitting** |

Open items before submitting:

1. Record the YouTube pitch (at most three minutes), voiced by the entrant, following the what / why / how / implications and open-source structure.
2. Switch the repository to public.
3. Pick the regional track and submit on pretalx.
4. Check the README matches the video and reads in your own words.
5. The rules ask only for an open-source licence and point to tldrlegal.com; MIT qualifies and is what PySport uses for its own repos.

Other binding points:

- Submit through <https://pretalx.pysport.org/analytics-cup-2/submit/>. The key-dates page gives the deadline as **18 December 2026** (the portal earlier showed 2026-12-19 00:01 UTC); aim to submit on the 18th.
- Finalists are announced on 8 January 2027. Finals: Europe in Paris on 17 February 2027, USA in Boston on 24 February 2027.
- Only the SkillCorner data provided for this event (and prior Analytics Cups) may be used; any additional data, including video, means disqualification.
- Code and analysis must be reproducible without proprietary software (no Excel, Tableau or Power BI).
- Track is one of `Basketball - Europe Final` (Paris) or `Basketball - USA Final` (Boston). Football and basketball entries are submitted separately.
- Individual or a team of two. **Finalists must attend their chosen final in person**; remote finalist presentations are not accepted.
- Winning projects receive an open-source grant intended to turn the entry into a standalone package or a contribution to an existing one. Edition 1's winner became part of DataBallPy.
- Finalists may receive additional SkillCorner data under a separate EULA.

Keeping the README inside its word and figure budget is a hard rule, so detailed usage lives in [USAGE.md](USAGE.md) and the method in [METHODOLOGY.md](METHODOLOGY.md).

## Relevance

The sporting decision is explicit: after a shot is released, which attackers should pursue the miss and which should protect transition? The output is a coordinated team plan rather than a descriptive chart.

The concrete evaluation question is now: among observed defensive rebounds, how many offensive-rebound opportunities does the model estimate under a coordinated plan? Report both expected opportunities and the signed difference versus holding release positions. Keep this heuristic counterfactual report separate from the rebound-choice model's predictive validation; neither proves that the historical defensive rebounds would actually have converted.

## Methodology

- Release-time-only features prevent outcome leakage.
- Probabilities form a coherent choice distribution.
- Landing and assignment are separate, inspectable layers.
- Leave-one-game-out evaluation compares against simple baselines.
- Limitations and observational interpretation are stated directly.

## Originality

- The product joins rebound-winner probability, landing zones, role assignment, defender friction, and transition cover.
- Edit recommendation turns observed tracking into an interactive counterfactual: drag where each player ends, within reach, or set roles.
- The number sent to the rebound is a choice the coach clicks, so the risk budget is visible rather than hidden inside one score.
- Random and controlled simulations let a coach stress-test the same designed possession.

## Communication

The real play, recommendation, simulation, and designer have distinct purposes. Expected rebound probability and expected possession value are the primary outputs. Detailed validation and assignment rationale remain available below the main decision surface.

Before submission, capture one short example showing:

1. the observed possession;
2. the balanced recommendation;
3. a moved attacker or shooter;
4. the trade-off of sending more or fewer to the rebound;
5. a chosen landing simulation;
6. the resulting change in rebound probability and expected points.

## Open-source potential

- Public dataset is referenced but not redistributed.
- Environment setup, cache preparation, tests, validation, and Docker deployment are documented.
- Model components are implemented in readable Python rather than hidden services.
- The API is read-only and the frontend is reproducibly compiled.

## Submission guardrails

- Do not claim causal improvement.
- Do not present player-specific talent from this sample.
- Do not add external player height or biography data.
- Keep the observed play visually distinct from the counterfactual.
- Report the ten-game scope next to validation claims.
