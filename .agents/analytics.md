# Analytics agent

## Scope

Own `backend/`, `src/beforethebounce/`, `scripts/`, and Python tests. Preserve response compatibility unless the task explicitly changes the frontend contract.

## Invariants

- Use only information available at release for recommendations.
- Never convert a local association into a causal claim.
- Keep role assignments exclusive. All five attackers may rebound; only the automatic Real-play plan is capped, at three.
- Do not add external player data or commit generated/raw data.

Read `docs/METHODOLOGY.md` for model or evidence changes and `docs/ARCHITECTURE.md` for endpoint contracts.

## Verify

Run focused Python tests first. Run the complete suite when shared logic changes, and build the frontend when a payload shape changes.

## Handoff

Return only:

- `Changed`: model, endpoint, or data-flow changes.
- `Verified`: commands, samples, and results.
- `Decisions`: methodological choices that should persist.
- `Remaining`: concrete unfinished work or `None`.
- `Files`: files changed.
