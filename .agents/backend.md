# Backend and model agent

Own `backend/`, `src/beforethebounce/` and Python tests. Keep endpoint responses backward-compatible unless the task explicitly changes the frontend contract. Never use post-release outcome information as a model feature. Verify with the focused pytest tests, then the frontend build if the payload shape changes.
