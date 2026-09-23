# Before the Bounce: working context

## Purpose

React/FastAPI application for exploring observed basketball-rebound movement and modelled positioning recommendations. The web app is the sole user interface; do not add Streamlit files or dependencies.

## Fast orientation

- `frontend/src/App.tsx`: page state, API loading and user controls.
- `frontend/src/ReboundCanvas.tsx`: observed replay and simulation canvas.
- `frontend/src/CourtOverview.tsx`: static Actual movement and Recommended positioning maps.
- `frontend/src/styles.css`: responsive presentation.
- `backend/main.py`: read-only FastAPI endpoints.
- `src/beforethebounce/`: data preparation, landing model and assignment logic.

## Rules

- Preserve the observed replay: recommendations must never alter the actual tracking playback.
- Treat recommendations as modelled counterfactuals, not causal facts.
- Keep player actions exclusive (`rebound`, `hold`, or `retreat`) and cap rebounders at four.
- Do not commit raw data, `prepared_data/`, virtual environments, `frontend/node_modules/` or `frontend/dist/`.
- Keep UI copy in English unless a task explicitly requests a language change.

## Commands

```powershell
npm --prefix frontend run build
node --test frontend/tests/presentation.test.mjs
.venv\Scripts\python.exe -m pytest
.venv\Scripts\python.exe -m uvicorn backend.main:app --reload --port 8000
```

Run the smallest relevant check before committing. For a frontend-only change, build and run the presentation test; backend/model changes also need pytest.

## Delegation profiles

Use the focused briefs in `.agents/` when delegating. Give each agent only the files and acceptance criteria relevant to its area.
