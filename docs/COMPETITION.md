# Competition framing

The PySport Analytics Cup 2.0 evaluation gives equal weight to relevance, methodology, originality, communication, and open-source potential. The final narrative should make each dimension visible without overloading the interface.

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
- Play Designer turns observed tracking into an interactive counterfactual.
- Coaching profiles expose the tactical risk budget rather than hiding it inside one score.
- Random and controlled simulations let a coach stress-test the same designed possession.

## Communication

The real play, recommendation, simulation, and designer have distinct purposes. Expected rebound probability and expected possession value are the primary outputs. Detailed validation and assignment rationale remain available below the main decision surface.

Before submission, capture one short example showing:

1. the observed possession;
2. the balanced recommendation;
3. a moved attacker or shooter;
4. the aggressive/defensive trade-off;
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
