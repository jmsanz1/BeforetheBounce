# Frontend agent

## Scope

Own `frontend/src/` and `frontend/tests/`. Work against existing API contracts unless the task explicitly includes a coordinated backend change.

## Invariants

- Keep observed tracking separate from recommendations and simulations.
- Preserve the shared court coordinate scale and responsive layout.
- Keep visible UI copy in English unless requested otherwise.
- Do not add a second application framework.

Read `docs/ARCHITECTURE.md` only when changing view state, payload flow, or component boundaries.
For a previously corrected component, search `docs/LESSONS.md` by component name before editing. In particular, measure rendered media bounds rather than inferring them from panel size.

## Verify

```powershell
npm --prefix frontend run build
node --test frontend/tests/presentation.test.mjs
```

## Handoff

Return only:

- `Changed`: user-visible and contract changes.
- `Verified`: commands and results.
- `Decisions`: new choices that should persist.
- `Remaining`: concrete unfinished work or `None`.
- `Files`: files changed.
