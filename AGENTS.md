# Before the Bounce

## Product boundary

Before the Bounce is a React/FastAPI application for exploring observed basketball-rebound movement and modeled positioning recommendations. The web app is the only user interface; do not add Streamlit files or dependencies.

## Non-negotiable rules

- Preserve the observed replay. Recommendations must never alter actual tracking playback.
- Use only information available at shot release for model inputs.
- Describe recommendations as modeled counterfactuals, never causal facts.
- Keep player actions exclusive: `rebound`, `hold`, or `retreat`. All five attackers may rebound; Real play automatically chooses the plan worth most net points, of at most three rebounders, while manual roles keep their explicit choices.
- Do not add external player data. Raw competition data, `data/`, `prepared_data/`, virtual environments, `frontend/node_modules/`, and `frontend/dist/` must not be committed.
- This repository is the Analytics Cup 2.0 submission. `README.md` must stay within 1,000 words and two figures or tables in total; put longer material in `docs/`. `python run.py` must keep working from a clean checkout.
- Keep UI copy in English unless the task explicitly requests another language. Use American spelling in UI copy and docs (defense, offense, meter, modeled, color); data keys and identifiers keep their existing names.

## Read only what the task needs

- Resume previous work: `docs/PROJECT_STATE.md`.
- Change service boundaries or API contracts: `docs/ARCHITECTURE.md`.
- Change the model, simulation, evidence, or interpretation: `docs/METHODOLOGY.md`.
- Revisit an established product decision: `docs/DECISIONS.md`.
- Prepare the competition narrative: `docs/COMPETITION.md`.
- Work in an area with a previous correction: search `docs/LESSONS.md` for the component or feature name.

## Fast orientation

- `frontend/src/App.tsx`: application state, API loading, and page composition.
- `frontend/src/ReboundCanvas.tsx`: observed replay and probabilistic simulation.
- `frontend/src/planEdit.ts`, `src/beforethebounce/refine.py`: Real play's Edit recommendation and the refinement that moves every plan to its best spots under the same rules (reach, role zones, spacing, the defender's answer, the price). Change one, change both. The plan court of `ReboundCanvas.tsx` takes the edits.
- `frontend/src/ShotMap.tsx`, `src/beforethebounce/shotmap.py`: the Whiteboard, any shot and setup.
- `frontend/src/Evidence.tsx`: opening screen of observed findings, read from `backend/insights.json`.
- `frontend/src/ReleaseAdvicePanel.tsx`, `src/beforethebounce/release.py`: release-position advice for the displayed plan.
- `backend/main.py`: read-only FastAPI endpoints.
- `src/beforethebounce/`: data preparation, models, landing surfaces, and assignments.

## Verification

Run the smallest relevant checks. Frontend changes require the build and presentation tests. Backend or model changes require focused Python tests; run the complete suite before a release or when shared contracts change.

```powershell
npm --prefix frontend run build
node --test frontend/tests/presentation.test.mjs
.venv\Scripts\python.exe -m pytest
```

The test data is synthetic or local and has no production access. Fix failures caused by the requested change and rerun the affected checks without requesting approval for each iteration.

## Delegation and handoff

Use the focused briefs in `.agents/` when delegating and provide only the files and acceptance criteria relevant to that area. Every delegated result must report: `Changed`, `Verified`, `Decisions`, `Remaining`, and `Files`.

At a meaningful milestone, or when asked to document or compact context, use the repo skill `.codex/skills/project-handoff/SKILL.md`. Do not run it after every small edit.
