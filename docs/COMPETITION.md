# Competition framing

The PySport Analytics Cup 2.0 evaluation gives equal weight to relevance, methodology, originality, communication, and open-source potential. The final narrative should make each dimension visible without overloading the interface.

## Submission requirements

Checked on 2026-10-10 against the official submission portal, <https://pretalx.pysport.org/analytics-cup-2/cfp>, which states it is used to submit the final Analytics Cup project. The pysport.org rules page is a client-rendered page that returns no readable text to a plain HTTP fetch, so the permitted-licence list and the finals dates still need confirming in a browser. Edition 1's Analyst/Research track split and its `submission.ipynb` template do **not** apply to this edition.

A submission has exactly three parts:

| Part | Requirement | Status |
|---|---|---|
| Video | Public YouTube video, at most one minute, pitched and voiced by the entrant | **Outstanding — must be recorded** |
| Repository | Public GitHub repo, open-source license, `LICENSE.md`, everything needed to reproduce the work, excluding the competition datasets | Content ready at <https://github.com/jmsanz1/BeforetheBounce>: MIT, `run.py`, Dockerfile, data cloned at runtime. **Still private by choice — switch to public before submitting** (`gh repo edit jmsanz1/BeforetheBounce --visibility public`). The history was audited and contains no data, pickles, secrets or env files; the largest blob ever committed is 73 KB. |
| README | `README.md` of at most 1,000 words with at most two figures or tables in total | Done: 964 words by `wc -w` (about 895 of prose), one table, no figures; one figure slot left for the hero GIF |

Open items before submitting:

1. Record the one-minute YouTube pitch, voiced by the entrant.
2. Switch the repository to public.
3. Pick the regional track and submit on pretalx.
4. Confirm the permitted-licence list and the finals dates on the rules page in a browser; MIT is what PySport itself uses for every template and dataset repo.

Other binding points:

- Submit through <https://pretalx.pysport.org/analytics-cup-2/submit/>. Submissions close **2026-12-19 00:01 UTC**.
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
- Edit recommendation turns observed tracking into an interactive counterfactual: drag where each rebounder ends, within reach, or set roles.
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
