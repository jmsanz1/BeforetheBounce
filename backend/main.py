"""Single-service FastAPI backend for the public Before the Bounce demo."""

from __future__ import annotations

import math
import json
import os
import sys
from functools import lru_cache
from pathlib import Path

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PREPARED_ROOT = PROJECT_ROOT / "prepared_data"
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import (  # noqa: E402
    build_choice_dataset,
    default_data_root,
    load_pre_shot_tracking_windows,
    shot_catalog,
)
from beforethebounce.landing import (  # noqa: E402
    assign_attacker_zones,
    estimate_landing_surface,
    project_defender_positions,
)
from beforethebounce.simulation import rebound_simulation_payload  # noqa: E402

app = FastAPI(title="Before the Bounce", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


def _data_root() -> Path:
    configured = os.environ.get("BEFORE_THE_BOUNCE_DATA")
    return Path(configured).expanduser().resolve() if configured else default_data_root(PROJECT_ROOT)


@lru_cache(maxsize=1)
def _choices() -> pd.DataFrame:
    prepared = PREPARED_ROOT / "choices.pkl.gz"
    if prepared.is_file():
        return pd.read_pickle(prepared)
    return build_choice_dataset(_data_root())


@lru_cache(maxsize=10)
def _game_tracking(game_id: int) -> pd.DataFrame:
    prepared = PREPARED_ROOT / f"tracking_full_{game_id}.pkl.gz"
    if prepared.is_file():
        return pd.read_pickle(prepared)
    choices = _choices()
    frames = tuple(sorted(choices.loc[choices["game_id"] == game_id, "frame"].astype(int).unique()))
    if not frames:
        raise ValueError(f"No hay tiros disponibles para el partido {game_id}.")
    return load_pre_shot_tracking_windows(
        _data_root(),
        game_id,
        frames,
        seconds_after=6.0,
    )


def _finite(value: object) -> object:
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, str)):
        return value
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    return number if math.isfinite(number) else None


def _records(frame: pd.DataFrame, columns: list[str]) -> list[dict]:
    return [
        {column: _finite(getattr(row, column)) for column in columns}
        for row in frame[columns].itertuples(index=False)
    ]


@lru_cache(maxsize=128)
def _analysis(shot_id: str, crashers: int, rebounders: tuple[int, ...] | None = None, retreat: tuple[int, ...] = ()) -> dict:
    choices = _choices()
    choice_set = choices[choices["shot_id"].astype(str) == str(shot_id)].copy()
    if choice_set.empty:
        raise KeyError(shot_id)
    game_id = int(choice_set["game_id"].iloc[0])
    shot_frame = int(choice_set["frame"].iloc[0])
    tracking = _game_tracking(game_id)
    shot_tracking = tracking[tracking["shot_frame"] == shot_frame].copy()
    surface, effective_samples, available_time_s = estimate_landing_surface(choices, shot_id)
    recommendations = assign_attacker_zones(
        choice_set,
        surface,
        available_time_s,
        crashers=crashers,
        selected_player_ids=rebounders,
        retreat_player_ids=retreat,
    )
    defenders = project_defender_positions(choice_set, recommendations, surface)
    shooter = choice_set.loc[choice_set["shooter"] == 1].iloc[0]
    payload = rebound_simulation_payload(
        shot_tracking,
        surface,
        recommendations,
        defenders,
        available_time_s,
    )
    for player, row in zip(payload["attackers"], recommendations.itertuples(index=False)):
        player["action"] = "rebound" if row.active else "retreat" if row.role == "Cubre contraataque" else "hold"
    payload.pop("orientation", None)
    actual_landing = None
    if pd.notna(shooter["rebound_x_m"]) and pd.notna(shooter["rebound_y_m"]):
        actual_landing = [
            float(shooter["rebound_x_m"]),
            float(shooter["rebound_y_m"]),
        ]
    actual_winner = choice_set[
        (choice_set["won"] == 1) & choice_set["player_id"].notna()
    ]
    actual_rebounder_id = (
        int(actual_winner.iloc[0]["player_id"]) if not actual_winner.empty else None
    )
    payload.update(
        {
            "actualLanding": actual_landing,
            "actualReboundTime": (
                float(shooter["rebound_time_s"])
                if pd.notna(shooter["rebound_time_s"])
                else float(available_time_s)
            ),
            "actualRebounderId": actual_rebounder_id,
            "shot": {
                "id": str(shot_id),
                "gameId": game_id,
                "shooter": str(shooter["player"]),
                "region": str(shooter["region"]),
                "shotType": str(shooter["shot_type"]),
                "distanceM": float(shooter["shot_distance_m"]),
                "period": int(shooter["period"]),
                "gameClock": float(shooter["game_clock"]),
                "actualRebounder": str(shooter["actual_rebounder"]),
                "actualOffensiveRebound": bool(shooter["actual_offensive_rebound"]),
            },
            "metrics": {
                "effectiveSamples": effective_samples,
                "availableTimeS": available_time_s,
                "crashers": int(recommendations["active"].sum()),
                "balance": int((~recommendations["active"]).sum()),
                "likelyMass": float(surface.loc[surface["likely"], "mass"].sum()),
            },
            "assignments": _records(
                recommendations,
                [
                    "player",
                    "role",
                    "defender",
                    "shooter",
                    "distance_m",
                    "max_reach_m",
                    "contact_cost_m",
                    "effective_reach_m",
                    "nearest_defender_m",
                    "zone_coverage",
                ],
            ),
        }
    )
    return payload


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/catalog")
def catalog() -> dict:
    try:
        frame = shot_catalog(_choices())
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    names = json.loads((PROJECT_ROOT / "backend" / "matches.json").read_text(encoding="utf-8"))
    items = []
    for row in frame.itertuples(index=False):
        items.append(
            {
                "gameId": int(row.game_id),
                **names.get(str(row.game_id), {"homeTeam": "Home team", "awayTeam": "Away team"}),
                "shotId": str(row.shot_id),
                "label": str(row.label),
                "shooter": str(row.player),
                "region": str(row.region),
                "shotType": str(row.shot_type),
                "three": bool(row.three),
                "actualRebounder": str(row.actual_rebounder),
                "actualOffensiveRebound": bool(row.actual_offensive_rebound),
            }
        )
    return {"shots": items, "games": sorted({item["gameId"] for item in items})}


@app.get("/api/analysis/{shot_id}")
def analysis(shot_id: str, crashers: int = Query(default=4, ge=0, le=4), rebounders: str | None = Query(default=None), retreat: str = Query(default="")) -> dict:
    try:
        selected = tuple(sorted(int(value) for value in rebounders.split(",") if value.strip())) if rebounders is not None else None
        back = tuple(sorted(int(value) for value in retreat.split(",") if value.strip()))
        return _analysis(str(shot_id), crashers, selected, back)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Tiro no encontrado.") from exc
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    assets = FRONTEND_DIST / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def frontend(path: str) -> FileResponse:
        requested = FRONTEND_DIST / path
        if path and requested.is_file() and FRONTEND_DIST in requested.resolve().parents:
            return FileResponse(requested)
        return FileResponse(FRONTEND_DIST / "index.html")
