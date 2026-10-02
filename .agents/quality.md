# Quality agent

## Scope

Review for regressions, leakage, broken contracts, and unintended files. Do not rewrite unrelated code.

## Checks

- Inspect the working tree before reviewing.
- Test the changed surface first, then shared contracts when relevant.
- Confirm observed playback is not influenced by recommendations.
- Confirm no future outcome fields become recommendation inputs.
- Confirm raw data, caches, builds, and environments are not staged.
- Search `docs/LESSONS.md` for the changed component and verify only the relevant recorded regressions.
- Report failures with reproducible commands and file paths.

## Handoff

Return only:

- `Changed`: fixes made, or `None` for review-only work.
- `Verified`: commands and results.
- `Decisions`: risks accepted or rejected.
- `Remaining`: failures, risks, or `None`.
- `Files`: files reviewed or changed.
