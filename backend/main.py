"""Single-service FastAPI backend for the public Before the Bounce demo."""

from __future__ import annotations

import math
import json
import os
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

PROJECT_ROOT = Path(__file__).resolve().parents[1]
PREPARED_ROOT = PROJECT_ROOT / "prepared_data"
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import (  # noqa: E402
    build_chance_points,
    build_choice_dataset,
    build_shot_outcomes,
    default_data_root,
    load_pre_shot_tracking_windows,
    shot_catalog,
)
from beforethebounce.landing import (  # noqa: E402
    ROLE_TRANSITION,
    assign_attacker_zones,
    estimate_landing_surface,
    estimate_landing_surface_at,
    estimated_rim_arrival_s,
    project_defender_positions,
    recommend_strategy_profile,
    with_inside_gain,
)
from beforethebounce.designer import (  # noqa: E402
    apply_manual_positions,
    classify_shot,
    expected_points,
    local_make_probability,
    move_shooter_with_matched_defender,
    positions_with_following_defenders,
    proportion_support_interval,
    long_rebound_split,
    second_chance_points,
    simulated_offensive_rebound_probability,
)
from beforethebounce.explain import describe_plan  # noqa: E402
from beforethebounce.kinematics import release_velocities, with_release_velocities  # noqa: E402
from beforethebounce.release import release_position_advice  # noqa: E402
from beforethebounce.simulation import observed_defender_ends, rebound_simulation_payload  # noqa: E402
from beforethebounce.shotmap import shot_map  # noqa: E402
from beforethebounce.opportunities import BEATS_REAL_BY, conversion_estimate, lifted_chance, real_play_points, recommend_model_plan  # noqa: E402
from beforethebounce.landing import _release_velocity  # noqa: E402
from beforethebounce.refine import price, refine_plan, transition_table  # noqa: E402

app = FastAPI(title="Before the Bounce", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET"],
    allow_headers=["*"],
)


class ShotNotFoundError(LookupError):
    """Raised only when a requested shot id is absent from the catalog."""


def _data_root() -> Path:
    configured = os.environ.get("BEFORE_THE_BOUNCE_DATA")
    return Path(configured).expanduser().resolve() if configured else default_data_root(PROJECT_ROOT)


@lru_cache(maxsize=1)
def _choices() -> pd.DataFrame:
    prepared = PREPARED_ROOT / "choices.pkl.gz"
    choices = pd.read_pickle(prepared) if prepared.is_file() else build_choice_dataset(_data_root())
    if not {"vx_m_s", "vy_m_s"} <= set(choices.columns):
        # Caches prepared before release velocities existed: derive them from
        # the pre-release tracking frames instead of asking for a rebuild.
        choices = with_release_velocities(choices, release_velocities(choices, _game_tracking))
    return choices


@lru_cache(maxsize=10)
def _game_tracking(game_id: int) -> pd.DataFrame:
    prepared = PREPARED_ROOT / f"tracking_full_{game_id}.pkl.gz"
    legacy_prepared = PREPARED_ROOT / f"tracking_{game_id}.pkl.gz"
    if prepared.is_file():
        return pd.read_pickle(prepared)
    if legacy_prepared.is_file():
        return pd.read_pickle(legacy_prepared)
    choices = _choices()
    frames = tuple(sorted(choices.loc[choices["game_id"] == game_id, "frame"].astype(int).unique()))
    if not frames:
        raise ValueError(f"No shots are available for game {game_id}.")
    return load_pre_shot_tracking_windows(
        _data_root(),
        game_id,
        frames,
        seconds_after=6.0,
    )


@lru_cache(maxsize=1)
def _shot_outcomes() -> pd.DataFrame:
    prepared = PREPARED_ROOT / "shot_outcomes.pkl.gz"
    return pd.read_pickle(prepared) if prepared.is_file() else build_shot_outcomes(_data_root())


@lru_cache(maxsize=1)
def _chance_points() -> pd.DataFrame:
    prepared = PREPARED_ROOT / "chance_points.pkl.gz"
    return pd.read_pickle(prepared) if prepared.is_file() else build_chance_points(_data_root())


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


def _velocities(choice_set: pd.DataFrame) -> dict:
    """Release velocity of every tracked player, as the defender projection reads it."""
    tracked = choice_set[choice_set["player_id"].notna()]
    return dict(zip(tracked["player_id"].astype(int), _release_velocity(tracked)))


def _add_edit_rules(payload: dict, recommendations: pd.DataFrame, velocities: dict, table: list, value: float) -> None:
    """What Edit recommendation needs to apply the refinement's own rules in the browser."""
    rules = recommendations.set_index("player_id")
    for player in payload["attackers"]:
        row = rules.loc[player["id"]]
        player["edit"] = {
            "reach": float(row["reach_m"]),
            "minRim": float(row["min_rim_m"]), "maxRim": float(row["max_rim_m"]),
            "minDepth": float(row["min_depth_m"]), "maxDepth": float(row["max_depth_m"]),
        }
    for player in [*payload["attackers"], *payload["defenders"]]:
        player["velocity"] = [float(v) for v in velocities.get(int(player["id"]), (0.0, 0.0))]
    payload["transitionTable"] = table
    payload["reboundValue"] = float(value)


def _with_defender_floors(choice_set: pd.DataFrame, shot_tracking: pd.DataFrame) -> dict[int, tuple[float, float]]:
    """Hold each defender of a real play to at least what they really did.

    Adds `x_floor`/`y_floor`, where the defender was when the ball reached the
    rim, so a plan can never gain by taking defenders out of the rebound
    (`landing.at_least_as_close`). The Whiteboard has no real play and no floor.
    """
    shooter = choice_set.loc[choice_set["shooter"] == 1]
    fallback = estimated_rim_arrival_s(float(shooter["shot_distance_m"].iloc[0])) if len(shooter) else 1.2
    floors = observed_defender_ends(shot_tracking, choice_set, fallback)
    ids = choice_set["player_id"]
    choice_set["x_floor"] = [floors.get(int(pid), (np.nan, np.nan))[0] if pd.notna(pid) else np.nan for pid in ids]
    choice_set["y_floor"] = [floors.get(int(pid), (np.nan, np.nan))[1] if pd.notna(pid) else np.nan for pid in ids]
    return floors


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
    floors = _with_defender_floors(choice_set, shot_tracking)
    # Every plan is moved to the spots worth most net points per miss, under the
    # rules Edit recommendation applies, and priced on where its players end.
    grid, value, slope, _ = _shot_map_inputs()
    table = transition_table(grid)
    velocities = _velocities(choice_set)

    def reprice(chance, crashers, back):
        return price(chance, crashers, back, table, value)

    def refine(plan, plan_defenders):
        return refine_plan(surface, plan, plan_defenders, table, value, velocities)

    model_recommendation = None
    plans = {}
    manual_points = None
    if rebounders is None and not retreat:
        recommendations, defenders, model_recommendation = recommend_model_plan(
            choice_set, surface, available_time_s, refine=refine, reprice=reprice, crasher_slope=slope,
        )
        plans = model_recommendation.pop("_plans")
        lift = float(model_recommendation["crasherLift"])
    else:
        recommendations = assign_attacker_zones(
            choice_set, surface, available_time_s, crashers=crashers,
            selected_player_ids=rebounders, retreat_player_ids=retreat,
        )
        defenders = project_defender_positions(choice_set, recommendations, surface)
        recommendations, defenders, _, manual_points = refine(recommendations, defenders)
        # A plan built by hand is priced with the play's own lift per crasher.
        lift = float(_analysis(shot_id, 4)["crasherLift"])
        manual_points = reprice(lifted_chance(manual_points["chance"], manual_points["crashers"], lift), manual_points["crashers"], manual_points["back"])
    shooter = choice_set.loc[choice_set["shooter"] == 1].iloc[0]
    payload = rebound_simulation_payload(
        shot_tracking,
        surface,
        recommendations,
        defenders,
        available_time_s,
    )
    # Price the real play and every plan in points per miss. The automatic plan
    # must beat what the players really did; when the model's first choice does
    # not, the best plan that does replaces it, and when none does the real
    # positioning is reported as already right.
    rim_time = payload.get("observedRimTimeS") or estimated_rim_arrival_s(float(shooter["shot_distance_m"]))
    real_points = real_play_points(payload, surface, float(rim_time), grid, value)
    # The real play is priced like the plans, each crasher worth the observed lift.
    raw_real = real_points["chance"]
    real_points = {**real_points, **reprice(lifted_chance(raw_real, real_points["crashers"], lift), real_points["crashers"], real_points["back"])}
    if raw_real > 0 and "shares" in real_points:
        scale = real_points["chance"] / raw_real
        attacker_ids = {str(player["id"]) for player in payload["attackers"]}
        defence_total = sum(share for pid, share in real_points["shares"].items() if pid not in attacker_ids)
        real_points["shares"] = {
            pid: round(share * scale, 4) if pid in attacker_ids
            else round(share * (1 - real_points["chance"]) / max(defence_total, 1e-9), 4) if defence_total else share
            for pid, share in real_points["shares"].items()
        }
    if model_recommendation:
        eligible = [item for item in model_recommendation["candidates"] if item.get("reachesArea", True) and item["transitionSafe"]]
        chosen = next(item for item in model_recommendation["candidates"] if item["rebounders"] == model_recommendation["selectedRebounders"])
        model_recommendation["modelChoice"] = chosen["rebounders"]
        model_recommendation["realWasFine"] = False
        if chosen["netPerMiss"] <= real_points["netPerMiss"] + BEATS_REAL_BY:
            better = [item for item in eligible if item["netPerMiss"] > real_points["netPerMiss"] + BEATS_REAL_BY]
            if better:
                pick = max(better, key=lambda item: (item["netPerMiss"], -item["rebounders"]))
                recommendations, defenders = plans[pick["rebounders"]]
                payload = rebound_simulation_payload(shot_tracking, surface, recommendations, defenders, available_time_s)
                model_recommendation["selectedRebounders"] = pick["rebounders"]
                model_recommendation["expectedOffensiveRebound"] = pick["expectedOffensiveRebound"]
            else:
                model_recommendation["realWasFine"] = True
        model_recommendation["planPoints"] = next(
            item for item in model_recommendation["candidates"] if item["rebounders"] == model_recommendation["selectedRebounders"]
        )
    for player, row in zip(payload["attackers"], recommendations.itertuples(index=False)):
        player["action"] = "rebound" if row.active else "retreat" if row.role == ROLE_TRANSITION else "hold"
    payload["realPlay"] = real_points
    payload["planPoints"] = manual_points if model_recommendation is None else model_recommendation["planPoints"]
    _add_edit_rules(payload, recommendations, velocities, table, value)
    for player in payload["defenders"]:
        if int(player["id"]) in floors:
            player["floor"] = [float(v) for v in floors[int(player["id"])]]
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
                "shotClock": float(shooter["shot_clock"]),
                "actualRebounder": str(shooter["actual_rebounder"]),
                "actualOffensiveRebound": bool(shooter["actual_offensive_rebound"]),
            },
            "metrics": {
                "effectiveSamples": effective_samples,
                "availableTimeS": available_time_s,
                "estimatedRimArrivalS": estimated_rim_arrival_s(float(shooter["shot_distance_m"])),
                "crashers": int(recommendations["active"].sum()),
                "balance": int((~recommendations["active"]).sum()),
                "likelyMass": float(surface.loc[surface["likely"], "mass"].sum()),
            },
            "assignments": _records(
                with_inside_gain(recommendations, defenders),
                [
                    "player",
                    "role",
                    "active",
                    "defender",
                    "shooter",
                    "distance_m",
                    "max_reach_m",
                    "contact_cost_m",
                    "paint_cost_m",
                    "effective_reach_m",
                    "nearest_defender_m",
                    "zone_coverage",
                    "transition_threat",
                    "transition_margin_m",
                    "inside_gain_m",
                    "reason",
                ],
            ),
        }
    )
    payload["conversion"] = conversion_estimate(choice_set, surface, available_time_s, recommendations, defenders)
    # The plan's chance as priced: the shown plan with the observed lift per crasher.
    payload["conversion"]["recommended"] = float(payload["planPoints"]["chance"])
    payload["conversion"]["gain"] = payload["conversion"]["recommended"] - payload["conversion"]["baseline"]
    payload["crasherLift"] = lift
    payload["modelRecommendation"] = model_recommendation
    payload["longRebounds"] = long_rebound_split(surface, recommendations, defenders)
    payload["recommendationSummary"] = describe_plan(
        recommendations,
        model_recommendation or {},
        float(choice_set["shot_y_m"].iloc[0]),
    )
    return payload


def _recommendation(
    choice_set: pd.DataFrame,
    surface: pd.DataFrame,
    available_time_s: float,
    crashers: int,
    rebounders: tuple[int, ...] | None,
    retreat: tuple[int, ...],
    profile: str | None = None,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    recommendations = (
        recommend_strategy_profile(choice_set, surface, available_time_s, profile)
        if profile is not None and rebounders is None and not retreat
        else assign_attacker_zones(
            choice_set,
            surface,
            available_time_s,
            crashers=crashers,
            selected_player_ids=rebounders,
            retreat_player_ids=retreat,
        )
    )
    defenders = project_defender_positions(choice_set, recommendations, surface)
    return recommendations, defenders


def _designer_values(
    choices: pd.DataFrame,
    choice_set: pd.DataFrame,
    shot_id: str,
    game_id: int,
    x_m: float,
    y_m: float,
    shot_type: str,
    contest_score: float,
    crashers: int,
    rebounders: tuple[int, ...] | None,
    retreat: tuple[int, ...],
    shot_class_override: dict | None = None,
    profile: str | None = None,
) -> dict:
    shot_class = shot_class_override or classify_shot(x_m, y_m)
    surface, effective_samples, available_time_s, cell = estimate_landing_surface_at(
        choices,
        shot_id,
        x_m,
        y_m,
        bool(shot_class["three"]),
        shot_type,
        str(shot_class["region"]),
        exclude_game_id=game_id,
    )
    recommendations, defenders = _recommendation(
        choice_set,
        surface,
        available_time_s,
        crashers,
        rebounders,
        retreat,
        profile,
    )
    make_probability, make_effective, make_nearby = local_make_probability(
        _shot_outcomes(),
        x_m,
        y_m,
        bool(shot_class["three"]),
        shot_type,
        contest_score,
        game_id,
    )
    rebound_probability = simulated_offensive_rebound_probability(
        surface, recommendations, defenders
    )
    second_value, second_samples = second_chance_points(_chance_points(), game_id)
    first_chance, total = expected_points(
        make_probability,
        int(shot_class["shot_value"]),
        rebound_probability,
        second_value,
    )
    return {
        "surface": surface,
        "available_time_s": available_time_s,
        "recommendations": recommendations,
        "defenders": defenders,
        "shot_class": shot_class,
        "cell": cell,
        "landing_effective": effective_samples,
        "make_effective": make_effective,
        "make_nearby": make_nearby,
        "make_probability": make_probability,
        "rebound_probability": rebound_probability,
        "second_value": second_value,
        "second_samples": second_samples,
        "first_chance": first_chance,
        "total": total,
    }


@lru_cache(maxsize=256)
def _designer_analysis(
    shot_id: str,
    x_m: float,
    y_m: float,
    crashers: int,
    rebounders: tuple[int, ...] | None = None,
    retreat: tuple[int, ...] = (),
    positions: tuple[tuple[int, float, float], ...] = (),
    profile: str | None = None,
) -> dict:
    choices = _choices()
    choice_set = choices[choices["shot_id"].astype(str) == str(shot_id)].copy()
    if choice_set.empty:
        raise ShotNotFoundError(shot_id)
    game_id = int(choice_set["game_id"].iloc[0])
    original_shooter = choice_set.loc[choice_set["shooter"] == 1].iloc[0]
    shot_type = str(original_shooter["shot_type"])
    contest_score = float(original_shooter["contest_score"])

    original_x = float(original_shooter["x_m"])
    original_y = float(original_shooter["y_m"])
    at_observed_release = math.hypot(x_m - original_x, y_m - original_y) < 0.05
    observed_class = {
        "distance_m": float(original_shooter["shot_distance_m"]),
        "three": bool(original_shooter["three"]),
        "region": str(original_shooter["region"]),
        "shot_value": 3 if bool(original_shooter["three"]) else 2,
    }
    baseline_choice, baseline_movement = move_shooter_with_matched_defender(
        choice_set, original_x, original_y, observed_class
    )
    if at_observed_release:
        # Tracking and event coordinates can differ by a few centimetres. At
        # the untouched release, preserve the official event classification.
        moved, movement = baseline_choice, baseline_movement
    else:
        moved, movement = move_shooter_with_matched_defender(choice_set, x_m, y_m)
    shooter_id = int(original_shooter["player_id"])
    manual_player_ids = {int(player_id) for player_id, _, _ in positions}
    expanded_positions, defender_links, auto_moved_defender_ids = positions_with_following_defenders(
        moved,
        positions,
        reserved_defender_ids=(int(movement["defender_id"]),),
    )
    moved = apply_manual_positions(moved, expanded_positions, locked_player_ids=(shooter_id,))
    movement["manual_override"] = int(movement["defender_id"]) in manual_player_ids
    if movement["manual_override"]:
        manual_defender = moved.loc[moved["player_id"].eq(int(movement["defender_id"]))].iloc[0]
        defender_point = [float(manual_defender["x_m"]), float(manual_defender["y_m"])]
        movement["distance_after_m"] = float(math.hypot(defender_point[0] - x_m, defender_point[1] - y_m))
        movement["hoop_distance_after_m"] = float(math.hypot(defender_point[0] + 41.75 * 0.3048, defender_point[1]))
    edited = _designer_values(
        choices,
        moved,
        shot_id,
        game_id,
        x_m,
        y_m,
        shot_type,
        contest_score,
        crashers,
        rebounders,
        retreat,
        observed_class if at_observed_release else None,
        profile,
    )
    baseline_x = original_x
    baseline_y = original_y
    baseline = _designer_values(
        choices,
        baseline_choice,
        shot_id,
        game_id,
        baseline_x,
        baseline_y,
        shot_type,
        contest_score,
        crashers,
        rebounders,
        retreat,
        observed_class,
        profile,
    )

    payload = rebound_simulation_payload(
        pd.DataFrame(),
        edited["surface"],
        edited["recommendations"],
        edited["defenders"],
        float(edited["available_time_s"]),
    )
    for player, row in zip(payload["attackers"], edited["recommendations"].itertuples(index=False)):
        player["action"] = "rebound" if row.active else "retreat" if row.role == ROLE_TRANSITION else "hold"
    payload.pop("orientation", None)

    nearby_landing = int(edited["cell"]["nearby_shots"])
    if nearby_landing >= 15 and edited["make_nearby"] >= 15 and edited["landing_effective"] >= 40:
        confidence = "high"
    elif nearby_landing >= 5 and edited["make_nearby"] >= 5 and edited["landing_effective"] >= 18:
        confidence = "medium"
    else:
        confidence = "low"
    make_low, make_high = proportion_support_interval(
        float(edited["make_probability"]), int(edited["make_effective"])
    )
    rebound_low, rebound_high = proportion_support_interval(
        float(edited["rebound_probability"]), int(edited["landing_effective"])
    )
    shot_value = int(edited["shot_class"]["shot_value"])
    second_value = float(edited["second_value"])
    expected_low = make_low * shot_value + (1.0 - make_high) * rebound_low * second_value
    expected_high = make_high * shot_value + (1.0 - make_low) * rebound_high * second_value

    payload.update(
        {
            "actualLanding": None,
            "actualReboundTime": float(edited["available_time_s"]),
            "actualRebounderId": None,
            "shot": {
                "id": str(shot_id),
                "gameId": game_id,
                "shooter": str(original_shooter["player"]),
                "region": str(edited["shot_class"]["region"]),
                "shotType": shot_type,
                "distanceM": float(edited["shot_class"]["distance_m"]),
                "period": int(original_shooter["period"]),
                "gameClock": float(original_shooter["game_clock"]),
                "shotClock": float(original_shooter["shot_clock"]),
                "actualRebounder": str(original_shooter["actual_rebounder"]),
                "actualOffensiveRebound": bool(original_shooter["actual_offensive_rebound"]),
            },
            "metrics": {
                "effectiveSamples": int(edited["landing_effective"]),
                "availableTimeS": float(edited["available_time_s"]),
                "estimatedRimArrivalS": estimated_rim_arrival_s(float(edited["shot_class"]["distance_m"])),
                "crashers": int(edited["recommendations"]["active"].sum()),
                "balance": int((~edited["recommendations"]["active"]).sum()),
                "likelyMass": float(edited["surface"].loc[edited["surface"]["likely"], "mass"].sum()),
            },
            "assignments": _records(
                with_inside_gain(edited["recommendations"], edited["defenders"]),
                [
                    "player", "role", "active", "defender", "shooter", "distance_m",
                    "max_reach_m", "contact_cost_m", "paint_cost_m", "effective_reach_m",
                    "nearest_defender_m", "zone_coverage", "transition_threat",
                    "transition_margin_m", "inside_gain_m", "reason",
                ],
            ),
            "designer": {
                "strategyProfile": profile,
                "requested": [float(x_m), float(y_m)],
                "cell": {
                    "center": [float(edited["cell"]["cell_x_m"]), float(edited["cell"]["cell_y_m"])],
                    "sizeM": float(edited["cell"]["cell_size_m"]),
                    "nearbyLandingShots": nearby_landing,
                },
                "linkedDefender": {
                    "id": int(movement["defender_id"]),
                    "name": str(movement["defender"]),
                    "selection": str(movement["selection"]),
                    "distanceM": float(movement["preserved_distance_m"]),
                    "targetDistanceM": float(movement["target_distance_m"]),
                    "distanceAfterM": float(movement["distance_after_m"]),
                    "hoopDistanceM": float(movement["hoop_distance_m"]),
                    "targetHoopDistanceM": float(movement["target_hoop_distance_m"]),
                    "hoopDistanceAfterM": float(movement["hoop_distance_after_m"]),
                    "shooterHoopDistanceM": float(movement["shooter_hoop_distance_m"]),
                    "shooterHoopDistanceAfterM": float(movement["shooter_hoop_distance_after_m"]),
                    "relativeScale": float(movement["relative_scale"]),
                    "lateralFactor": float(movement["lateral_factor"]),
                    "originalShooterYM": float(movement["original_shooter_y_m"]),
                    "radialRatio": float(movement["radial_ratio"]),
                    "tangentRatio": float(movement["tangent_ratio"]),
                    "manual": bool(movement["manual_override"]),
                },
                "manualPlayerIds": sorted(manual_player_ids),
                "defenderLinks": [
                    {"attackerId": attacker_id, "defenderId": defender_id}
                    for attacker_id, defender_id in defender_links
                ],
                "autoMovedDefenderIds": list(auto_moved_defender_ids),
                "shotValue": int(edited["shot_class"]["shot_value"]),
                "probabilities": {
                    "make": float(edited["make_probability"]),
                    "offensiveRebound": float(edited["rebound_probability"]),
                    "makeRange90": [make_low, make_high],
                    "offensiveReboundRange90": [rebound_low, rebound_high],
                },
                "expectedPoints": {
                    "withoutRebound": float(edited["first_chance"]),
                    "withOffensiveRebound": float(edited["total"]),
                    "secondChanceAdded": float(edited["total"] - edited["first_chance"]),
                    "pointsAfterOffensiveRebound": float(edited["second_value"]),
                    "range90": [expected_low, expected_high],
                },
                "baseline": {
                    "point": [baseline_x, baseline_y],
                    "make": float(baseline["make_probability"]),
                    "offensiveRebound": float(baseline["rebound_probability"]),
                    "withoutRebound": float(baseline["first_chance"]),
                    "withOffensiveRebound": float(baseline["total"]),
                },
                "evidence": {
                    "confidence": confidence,
                    "landingEffectiveSamples": int(edited["landing_effective"]),
                    "makeEffectiveSamples": int(edited["make_effective"]),
                    "makeNearbyShots": int(edited["make_nearby"]),
                    "secondChanceSamples": int(edited["second_samples"]),
                    "selectedGameExcluded": True,
                },
            },
        }
    )
    return payload


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/validation")
def validation() -> dict:
    """Return the checked-in, reproducible leave-one-game-out report."""
    return json.loads((PROJECT_ROOT / "backend" / "validation.json").read_text(encoding="utf-8"))


@app.get("/api/insights")
def insights() -> dict:
    """Return the checked-in descriptive findings behind the evidence screen.

    Regenerate with `python scripts/rebound_insights.py --output backend/insights.json`.
    These are observed associations from the event data, never model outputs.
    """
    return json.loads((PROJECT_ROOT / "backend" / "insights.json").read_text(encoding="utf-8"))


@app.get("/api/catalog")
def catalog() -> dict:
    try:
        # Every miss, won or lost: the lab filters by rebound and shot type. The
        # opportunity report still evaluates defensive rebounds only.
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
                "distanceM": float(row.shot_distance_m),
                "actualRebounder": str(row.actual_rebounder),
                "actualOffensiveRebound": bool(row.actual_offensive_rebound),
            }
        )
    return {"shots": items, "games": sorted({item["gameId"] for item in items})}


@app.get("/api/analysis/{shot_id}")
def analysis(shot_id: str, crashers: int = Query(default=4, ge=0, le=5), rebounders: str | None = Query(default=None), retreat: str = Query(default="")) -> dict:
    try:
        selected = tuple(sorted(int(value) for value in rebounders.split(",") if value.strip())) if rebounders is not None else None
        back = tuple(sorted(int(value) for value in retreat.split(",") if value.strip()))
        return _analysis(str(shot_id), crashers, selected, back)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Shot not found.") from exc
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@lru_cache(maxsize=128)
def _release_advice(shot_id: str, rebounders: tuple[int, ...] | None, retreat: tuple[int, ...]) -> dict:
    choices = _choices()
    choice_set = choices[choices["shot_id"].astype(str) == str(shot_id)].copy()
    if choice_set.empty:
        raise KeyError(shot_id)
    surface, _, available_time_s = estimate_landing_surface(choices, shot_id)
    tracking = _game_tracking(int(choice_set["game_id"].iloc[0]))
    _with_defender_floors(choice_set, tracking[tracking["shot_frame"] == int(choice_set["frame"].iloc[0])].copy())
    if rebounders is None and not retreat:
        # The same roles as the displayed plan, which is chosen on refined net points.
        grid, value, _, _ = _shot_map_inputs()
        table, velocities = transition_table(grid), _velocities(choice_set)
        recommendations, defenders, _ = recommend_model_plan(
            choice_set, surface, available_time_s,
            refine=lambda plan, plan_defenders: refine_plan(surface, plan, plan_defenders, table, value, velocities),
        )
    else:
        recommendations = assign_attacker_zones(
            choice_set, surface, available_time_s,
            selected_player_ids=rebounders or (), retreat_player_ids=retreat,
        )
        defenders = project_defender_positions(choice_set, recommendations, surface)
    probability = simulated_offensive_rebound_probability(surface, recommendations, defenders)
    return release_position_advice(choice_set, surface, available_time_s, recommendations, probability)


@app.get("/api/release-advice/{shot_id}")
def release_advice(shot_id: str, rebounders: str | None = Query(default=None), retreat: str = Query(default="")) -> dict:
    """What one step before the shot is worth to the displayed plan.

    A modeled counterfactual on release positions, with the plan's roles held
    fixed. Kept apart from `/api/analysis` so the replay never waits for it.
    """
    try:
        selected = tuple(sorted(int(value) for value in rebounders.split(",") if value.strip())) if rebounders is not None else None
        back = tuple(sorted(int(value) for value in retreat.split(",") if value.strip()))
        return _release_advice(str(shot_id), selected, back)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Shot not found.") from exc
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.get("/api/designer/{shot_id}")
def designer(
    shot_id: str,
    x: float = Query(ge=-14.325, le=0.0),
    y: float = Query(ge=-7.62, le=7.62),
    crashers: int = Query(default=4, ge=0, le=5),
    rebounders: str | None = Query(default=None),
    retreat: str = Query(default=""),
    positions: str = Query(default=""),
    profile: str | None = Query(default=None),
) -> dict:
    try:
        selected = tuple(sorted(int(value) for value in rebounders.split(",") if value.strip())) if rebounders is not None else None
        back = tuple(sorted(int(value) for value in retreat.split(",") if value.strip()))
        manual_positions: list[tuple[int, float, float]] = []
        for value in positions.split(";"):
            if not value.strip():
                continue
            player_id, player_x, player_y = value.split(":")
            manual_positions.append((int(player_id), round(float(player_x), 3), round(float(player_y), 3)))
        manual_positions.sort(key=lambda item: item[0])
        return _designer_analysis(
            str(shot_id), round(float(x), 3), round(float(y), 3), crashers, selected, back,
            tuple(manual_positions), profile,
        )
    except ShotNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Shot not found.") from exc
    except (FileNotFoundError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@lru_cache(maxsize=1)
@lru_cache(maxsize=1)
def _shot_map_inputs() -> tuple[list[dict], float, float | None, dict[str, float] | None]:
    """Rival transition points by crashers and players back, the value of an offensive rebound and the observed lift per crasher."""
    report = json.loads((PROJECT_ROOT / "backend" / "insights.json").read_text(encoding="utf-8"))
    grid = next(item for item in report["importance"] if item["id"] == "quick_strike")["grid"]
    value = next(item for item in report["findings"] if item["id"] == "value")["value_points"]
    crash = next((item for item in report["findings"] if item["id"] == "crash_cost"), None)
    slope = None
    if crash:
        rates = {row["label"]: float(row["offensive_rebound_rate"]) for row in crash["by_crashers"]}
        if {"0-1", "3+"} <= set(rates):
            logit = lambda p: math.log(p / (1 - p))  # noqa: E731
            # The buckets 0-1, 2 and 3+ sit about one crasher apart: 1, 2 and 3.
            slope = (logit(rates["3+"]) - logit(rates["0-1"])) / 2
    # The observed level with two crashers, shifted by how this kind of shot
    # (close, mid, three) is rebounded against the average.
    anchors = None
    helpers = next((item for item in report["importance"] if item["id"] == "helpers"), None)
    overall = next(item for item in report["findings"] if item["id"] == "value").get("offensive_rebound_rate")
    if crash and helpers and overall and "2" in rates:
        logit = lambda p: math.log(p / (1 - p))  # noqa: E731
        anchors = {}
        for kind in helpers["by_class"]:
            shots = sum(row["shots"] for row in kind["rates"])
            rate = sum(row["rate"] * row["shots"] for row in kind["rates"]) / shots
            anchors[kind["label"]] = logit(rates["2"]) + logit(rate) - logit(float(overall))
    return grid, float(value), slope, anchors


@lru_cache(maxsize=256)
def _shot_map(x_m: float, y_m: float, teammates: tuple, defenders: tuple, rebounders: int | None, roles: tuple = ()) -> dict:
    grid, value, slope, anchors = _shot_map_inputs()
    return shot_map(_choices(), x_m, y_m, grid, value, list(teammates) or None, list(defenders) or None, rebounders, slope, anchors, list(roles) or None)


def _points(value: str, count: int) -> tuple[tuple[float, float], ...]:
    """`x:y;x:y;...` with exactly `count` points, or none at all."""
    points = tuple(
        (round(float(part.split(":")[0]), 2), round(float(part.split(":")[1]), 2))
        for part in value.split(";") if part.strip()
    )
    if points and len(points) != count:
        raise ValueError(f"Expected {count} positions, got {len(points)}.")
    return points


@app.get("/api/shot-map")
def shot_map_endpoint(
    x: float = Query(ge=-14.325, le=0.0),
    y: float = Query(ge=-7.62, le=7.62),
    teammates: str = Query(default="", description="Four teammates at release, x:y;x:y;x:y;x:y."),
    defenders: str = Query(default="", description="Five defenders at release, the shooter's first."),
    rebounders: int | None = Query(default=None, ge=0, le=5),
    roles: str = Query(default="", description="The coach's roles, shooter first: five of rebound, hold, retreat, comma separated."),
) -> dict:
    """A free shot and five-on-five setup: landing heatmap and the modeled best response.

    Not tied to any tracked play. Positions are a modeled counterfactual for a
    generic shot; see `beforethebounce.shotmap`. Without `rebounders`, the
    recommended number of teammates is shown.
    """
    try:
        chosen = tuple(part.strip() for part in roles.split(",") if part.strip())
        return _shot_map(round(float(x), 2), round(float(y), 2), _points(teammates, 4), _points(defenders, 5), rebounders, chosen)
    except (FileNotFoundError, ValueError, IndexError) as exc:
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
