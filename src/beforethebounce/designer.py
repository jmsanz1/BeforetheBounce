"""Counterfactual shot-location helpers for the interactive play designer."""

from __future__ import annotations

from itertools import permutations

import numpy as np
import pandas as pd

from .contest import LONG_REBOUND_M, contest_features, load_coefficients, win_probabilities
from .data import recompute_geometric_features
from .landing import ROLE_TRANSITION, clear_of_the_rim

HOOP_X_M = -41.75 * 0.3048
BASELINE_M = -47.0 * 0.3048
HALF_WIDTH_M = 25.0 * 0.3048
THREE_RADIUS_M = 6.75
CORNER_Y_M = 6.60
CELL_SIZE_M = 0.75
COURT_MARGIN_M = 0.15


def apply_manual_positions(
    choice_set: pd.DataFrame,
    positions: tuple[tuple[int, float, float], ...],
    locked_player_ids: tuple[int, ...] = (),
) -> pd.DataFrame:
    """Apply explicit player coordinates and rebuild all release geometry.

    The public editor keeps the shooter on its dedicated shot-location control,
    so callers can lock that player while allowing every other tracked player
    to move freely inside the half court.
    """
    if not positions:
        return recompute_geometric_features(choice_set)
    ids = [int(player_id) for player_id, _, _ in positions]
    if len(ids) != len(set(ids)):
        raise ValueError("Each player can only have one manual position.")
    locked = {int(player_id) for player_id in locked_player_ids}
    if locked.intersection(ids):
        raise ValueError("The shooter position is edited with the shot control.")

    out = choice_set.copy()
    available = {int(value) for value in out.loc[out["player_id"].notna(), "player_id"]}
    missing = set(ids) - available
    if missing:
        raise ValueError(f"Jugadores desconocidos en el escenario: {sorted(missing)}.")
    for player_id, x_m, y_m in positions:
        x_value = float(x_m)
        y_value = float(y_m)
        if not (BASELINE_M <= x_value <= 0.0 and -HALF_WIDTH_M <= y_value <= HALF_WIDTH_M):
            raise ValueError("Las posiciones manuales deben permanecer dentro de la media pista.")
        mask = out["player_id"].eq(int(player_id))
        out.loc[mask, ["x_m", "y_m"]] = [x_value, y_value]
        # A dragged player has no observed momentum at the new spot.
        if {"vx_m_s", "vy_m_s"} <= set(out.columns):
            out.loc[mask, ["vx_m_s", "vy_m_s"]] = 0.0
    return recompute_geometric_features(out)


def linked_defender_pairs(
    choice_set: pd.DataFrame,
    reserved_defender_ids: tuple[int, ...] = (),
) -> tuple[tuple[int, int], ...]:
    """Match each non-shooter attacker to one available primary defender.

    Tracked matchup identifiers are preferred when present. A global nearest-
    distance assignment supplies a deterministic fallback after switches, and
    the shooter's release-time closeout can be reserved for its dedicated
    proportional movement rule.
    """
    reserved = {int(player_id) for player_id in reserved_defender_ids}
    attackers = choice_set[
        (choice_set["offense"] == 1)
        & (choice_set["shooter"] != 1)
        & choice_set["player_id"].notna()
    ].reset_index(drop=True)
    defenders = choice_set[
        (choice_set["offense"] == 0) & choice_set["player_id"].notna()
    ].copy()
    defenders = defenders[
        ~defenders["player_id"].astype(int).isin(reserved)
    ].reset_index(drop=True)
    if attackers.empty:
        return ()
    if len(defenders) < len(attackers):
        raise ValueError("There are not enough defenders to match the attackers.")

    costs = np.zeros((len(attackers), len(defenders)), dtype=float)
    for attacker_index, attacker in attackers.iterrows():
        attacker_id = int(attacker["player_id"])
        attacker_matchup = int(attacker["matchup_id"]) if pd.notna(attacker["matchup_id"]) else None
        for defender_index, defender in defenders.iterrows():
            defender_id = int(defender["player_id"])
            defender_matchup = int(defender["matchup_id"]) if pd.notna(defender["matchup_id"]) else None
            distance = float(np.hypot(
                float(attacker["x_m"]) - float(defender["x_m"]),
                float(attacker["y_m"]) - float(defender["y_m"]),
            ))
            tracked_pair = attacker_matchup == defender_id or defender_matchup == attacker_id
            costs[attacker_index, defender_index] = distance - (8.0 if tracked_pair else 0.0)

    assignment = min(
        permutations(range(len(defenders)), len(attackers)),
        key=lambda order: sum(costs[index, defender_index] for index, defender_index in enumerate(order)),
    )
    return tuple(
        (int(attackers.iloc[index]["player_id"]), int(defenders.iloc[defender_index]["player_id"]))
        for index, defender_index in enumerate(assignment)
    )


def positions_with_following_defenders(
    choice_set: pd.DataFrame,
    positions: tuple[tuple[int, float, float], ...],
    reserved_defender_ids: tuple[int, ...] = (),
) -> tuple[tuple[tuple[int, float, float], ...], tuple[tuple[int, int], ...], tuple[int, ...]]:
    """Add automatic defender positions for manually moved attackers.

    Each primary defender preserves the observed attacker-defender-hoop
    triangle proportionally, using the same radial and lateral closeout logic
    as the shooter. Explicitly moving that defender takes precedence and
    disables following for that pair.
    """
    pairs = linked_defender_pairs(choice_set, reserved_defender_ids)
    explicit = {int(player_id): (float(x_m), float(y_m)) for player_id, x_m, y_m in positions}
    expanded = dict(explicit)
    automatic: list[int] = []
    indexed = choice_set[choice_set["player_id"].notna()].set_index(
        choice_set.loc[choice_set["player_id"].notna(), "player_id"].astype(int)
    )
    for attacker_id, defender_id in pairs:
        if attacker_id not in explicit or defender_id in explicit:
            continue
        attacker = indexed.loc[attacker_id]
        defender = indexed.loc[defender_id]
        target = np.asarray(explicit[attacker_id], dtype=float)
        defender_target = following_defender_position(
            attacker[["x_m", "y_m"]].to_numpy(dtype=float),
            defender[["x_m", "y_m"]].to_numpy(dtype=float),
            target,
        )
        expanded[defender_id] = (float(defender_target[0]), float(defender_target[1]))
        automatic.append(defender_id)
    expanded_positions = tuple(
        (player_id, coordinates[0], coordinates[1])
        for player_id, coordinates in sorted(expanded.items())
    )
    return expanded_positions, pairs, tuple(sorted(automatic))


# A defender who follows a moved attacker stays goal-side, on the line from the
# attacker to the rim, keeping their observed cushion. They may shade a little
# towards the middle or the baseline, as observed, but never more than this.
FOLLOW_MAX_SHADE_DEG = 20.0
FOLLOW_CUSHION_M = (0.7, 3.0)
# The cushion never reaches past this share of the attacker's distance to the rim.
FOLLOW_MAX_SAG = 0.55
# Within this distance of the middle line the attacker is at the top: no side to shade to.
FOLLOW_TOP_BAND_M = 1.0


def _inward_normal(attacker: np.ndarray, towards_rim: np.ndarray) -> np.ndarray:
    """Unit normal to the attacker-rim line pointing to the middle of the court."""
    normal = np.array([-towards_rim[1], towards_rim[0]])
    side = -np.sign(attacker[1]) or 1.0
    return normal if normal[1] * side >= 0 else -normal


def following_defender_position(
    original_attacker: np.ndarray,
    original_defender: np.ndarray,
    target_attacker: np.ndarray,
) -> np.ndarray:
    """Where a primary defender goes when their attacker is dragged.

    The defender keeps the observed cushion (clamped to a guarding distance) and
    stands goal-side on the attacker-rim line, shaded by the observed angle to the
    middle or the baseline, capped at `FOLLOW_MAX_SHADE_DEG`. An attacker at the
    top of the key gets a defender square in front of them. Rotating the observed
    offset instead, as before, left a help defender sitting in the middle of the
    court after their attacker had moved to the wing.
    """
    hoop = np.array([HOOP_X_M, 0.0])

    def towards(point: np.ndarray) -> np.ndarray:
        gap = hoop - point
        norm = float(np.linalg.norm(gap))
        return gap / norm if norm > 1e-9 else np.array([-1.0, 0.0])

    original_line = towards(original_attacker)
    offset = original_defender - original_attacker
    cushion = float(np.linalg.norm(offset))
    along = float(np.dot(offset, original_line))
    across = float(np.dot(offset, _inward_normal(original_attacker, original_line)))
    shade = float(np.degrees(np.arctan2(across, along))) if cushion > 1e-9 else 0.0
    shade = float(np.clip(shade, -FOLLOW_MAX_SHADE_DEG, FOLLOW_MAX_SHADE_DEG))
    shade *= float(np.clip(abs(target_attacker[1]) / FOLLOW_TOP_BAND_M, 0.0, 1.0))

    target_line = towards(target_attacker)
    rim_gap = float(np.linalg.norm(hoop - target_attacker))
    cushion = float(np.clip(cushion, *FOLLOW_CUSHION_M))
    cushion = max(0.5, min(cushion, FOLLOW_MAX_SAG * rim_gap))
    angle = np.radians(shade)
    direction = np.cos(angle) * target_line + np.sin(angle) * _inward_normal(target_attacker, target_line)
    point = target_attacker + cushion * direction
    point = np.array([
        np.clip(point[0], BASELINE_M + COURT_MARGIN_M, -COURT_MARGIN_M),
        np.clip(point[1], -HALF_WIDTH_M + COURT_MARGIN_M, HALF_WIDTH_M - COURT_MARGIN_M),
    ])
    return np.array(clear_of_the_rim(point[0], point[1]))


def _closeout_position(
    shooter: np.ndarray,
    preferred: np.ndarray,
    shooter_gap_m: float,
    hoop_gap_m: float,
) -> np.ndarray:
    """Keep the closeout on court and balance shooter/rim distance errors."""
    hoop = np.array([HOOP_X_M, 0.0])
    preferred_inside = (
        BASELINE_M + COURT_MARGIN_M <= preferred[0] <= -COURT_MARGIN_M
        and -HALF_WIDTH_M + COURT_MARGIN_M <= preferred[1] <= HALF_WIDTH_M - COURT_MARGIN_M
    )
    if preferred_inside:
        return preferred

    centre_gap = float(np.linalg.norm(hoop - shooter))
    candidates: list[np.ndarray] = []

    # Exact circle intersections preserve both distances when geometry allows.
    if centre_gap > 1e-9 and abs(shooter_gap_m - hoop_gap_m) <= centre_gap <= shooter_gap_m + hoop_gap_m:
        direction = (hoop - shooter) / centre_gap
        along = (shooter_gap_m**2 - hoop_gap_m**2 + centre_gap**2) / (2 * centre_gap)
        height = float(np.sqrt(max(shooter_gap_m**2 - along**2, 0.0)))
        centre = shooter + along * direction
        perpendicular = np.array([-direction[1], direction[0]])
        candidates.extend([centre + height * perpendicular, centre - height * perpendicular])

    # The line between shooter and rim supplies the least-squares compromise
    # when the two distance circles are disjoint or an intersection is outside.
    if centre_gap > 1e-9:
        direction = (hoop - shooter) / centre_gap
        line_steps = np.linspace(-max(shooter_gap_m, 1.0), centre_gap + max(hoop_gap_m, 1.0), 1200)
        candidates.extend(shooter + line_steps[:, None] * direction)
    candidates.append(preferred)
    candidate_array = np.asarray(candidates, dtype=float).reshape(-1, 2)
    inside = (
        (candidate_array[:, 0] >= BASELINE_M + COURT_MARGIN_M)
        & (candidate_array[:, 0] <= -COURT_MARGIN_M)
        & (candidate_array[:, 1] >= -HALF_WIDTH_M + COURT_MARGIN_M)
        & (candidate_array[:, 1] <= HALF_WIDTH_M - COURT_MARGIN_M)
    )
    candidate_array = candidate_array[inside]
    if not len(candidate_array):
        return np.array([
            np.clip(preferred[0], BASELINE_M + COURT_MARGIN_M, -COURT_MARGIN_M),
            np.clip(preferred[1], -HALF_WIDTH_M + COURT_MARGIN_M, HALF_WIDTH_M - COURT_MARGIN_M),
        ])
    shooter_error = np.linalg.norm(candidate_array - shooter, axis=1) - shooter_gap_m
    hoop_error = np.linalg.norm(candidate_array - hoop, axis=1) - hoop_gap_m
    direction_error = np.linalg.norm(candidate_array - preferred, axis=1)
    score = shooter_error**2 + hoop_error**2 + 0.0025 * direction_error**2
    return candidate_array[int(np.argmin(score))]


def _proportional_closeout_geometry(
    original_attacker: np.ndarray,
    original_defender: np.ndarray,
    target_attacker: np.ndarray,
) -> tuple[np.ndarray, dict[str, float]]:
    """Rotate and scale an observed closeout around the basket.

    The defender keeps its relative distance to both attacker and rim, while
    the sideways shade is centered near the middle and mirrored when the
    attacker crosses to the opposite side of the court.
    """
    hoop = np.array([HOOP_X_M, 0.0])
    original_gap = float(np.linalg.norm(original_defender - original_attacker))
    original_hoop_gap = float(np.linalg.norm(original_defender - hoop))
    original_attacker_hoop_gap = max(float(np.linalg.norm(original_attacker - hoop)), 1e-9)
    target_attacker_hoop_gap = float(np.linalg.norm(target_attacker - hoop))
    relative_scale = target_attacker_hoop_gap / original_attacker_hoop_gap

    original_radial = (original_attacker - hoop) / original_attacker_hoop_gap
    original_tangent = np.array([-original_radial[1], original_radial[0]])
    defender_from_hoop = original_defender - hoop
    radial_component = float(np.dot(defender_from_hoop, original_radial))
    tangent_component = float(np.dot(defender_from_hoop, original_tangent))
    target_radial = (
        (target_attacker - hoop) / target_attacker_hoop_gap
        if target_attacker_hoop_gap > 1e-9
        else original_radial
    )
    target_tangent = np.array([-target_radial[1], target_radial[0]])
    if abs(float(original_attacker[1])) > 0.75:
        lateral_factor = float(np.clip(target_attacker[1] / original_attacker[1], -1.0, 1.0))
    elif np.linalg.norm(target_attacker - original_attacker) < 0.05:
        lateral_factor = 1.0
    else:
        lateral_factor = float(np.clip(abs(target_attacker[1]) / HALF_WIDTH_M, 0.0, 1.0))

    target_gap = original_gap * relative_scale
    target_hoop_gap = original_hoop_gap * relative_scale
    target_tangent_component = relative_scale * lateral_factor * tangent_component
    attacker_radial = target_attacker_hoop_gap - float(np.sqrt(max(
        target_gap**2 - target_tangent_component**2,
        0.0,
    )))
    hoop_radial = float(np.sqrt(max(
        target_hoop_gap**2 - target_tangent_component**2,
        0.0,
    )))
    target_radial_component = 0.5 * (attacker_radial + hoop_radial)
    preferred = (
        hoop
        + target_radial_component * target_radial
        + target_tangent_component * target_tangent
    )
    defender_target = _closeout_position(
        target_attacker,
        preferred,
        target_gap,
        target_hoop_gap,
    )
    # Never project a closeout under the basket or behind it.
    defender_target = np.array(clear_of_the_rim(defender_target[0], defender_target[1]))
    return defender_target, {
        "original_gap": original_gap,
        "original_hoop_gap": original_hoop_gap,
        "original_attacker_hoop_gap": original_attacker_hoop_gap,
        "target_attacker_hoop_gap": target_attacker_hoop_gap,
        "relative_scale": relative_scale,
        "radial_component": radial_component,
        "tangent_component": tangent_component,
        "lateral_factor": lateral_factor,
        "target_gap": target_gap,
        "target_hoop_gap": target_hoop_gap,
    }


def classify_shot(x_m: float, y_m: float) -> dict[str, float | bool | str]:
    """Classify a free court coordinate using FIBA half-court geometry."""
    distance = float(np.hypot(float(x_m) - HOOP_X_M, float(y_m)))
    corner_break = HOOP_X_M + float(np.sqrt(THREE_RADIUS_M**2 - CORNER_Y_M**2))
    three = abs(float(y_m)) >= CORNER_Y_M if float(x_m) <= corner_break else distance >= THREE_RADIUS_M
    side = "left" if y_m >= 0 else "right"
    if three:
        region = f"{side} corner three" if float(x_m) <= corner_break else f"{side} wing three" if abs(float(y_m)) >= 2.35 else "middle three"
    elif distance <= 1.25:
        region = "ra"
    elif float(x_m) <= -8.525 and abs(float(y_m)) <= 2.45:
        region = "key"
    elif float(x_m) <= -10.45 and abs(float(y_m)) >= 4.6:
        region = f"{side} corner two"
    elif abs(float(y_m)) >= 2.35:
        region = f"{side} wing two"
    else:
        region = "middle two"
    return {"distance_m": distance, "three": bool(three), "region": region, "shot_value": 3 if three else 2}


def move_shooter_with_matched_defender(
    choice_set: pd.DataFrame,
    x_m: float,
    y_m: float,
    shot_context: dict[str, float | bool | str] | None = None,
) -> tuple[pd.DataFrame, dict[str, float | int | str | bool]]:
    """Move the shooter and reposition the release-time closeout defender."""
    out = choice_set.copy()
    shooter_rows = out[(out["offense"] == 1) & (out["shooter"] == 1) & out["player_id"].notna()]
    if len(shooter_rows) != 1:
        raise ValueError("The play must contain exactly one shooter.")
    shooter_index = shooter_rows.index[0]
    shooter = out.loc[shooter_index]
    original = np.array([float(shooter["x_m"]), float(shooter["y_m"])])
    target = np.array([float(x_m), float(y_m)])
    defenders = out[(out["offense"] == 0) & out["player_id"].notna()]
    # The nominal matchup can differ from the player actually contesting the
    # release after a switch or rotation. Nearest at release is the transparent
    # closeout proxy available for every shot in the public data.
    gaps = np.hypot(defenders["x_m"] - original[0], defenders["y_m"] - original[1])
    defender_index = gaps.idxmin()
    defender_before = out.loc[defender_index, ["x_m", "y_m"]].to_numpy(dtype=float)
    defender_id = int(out.loc[defender_index, "player_id"])
    defender_name = str(out.loc[defender_index, "player"])
    defender_target, geometry = _proportional_closeout_geometry(
        original,
        defender_before,
        target,
    )
    hoop = np.array([HOOP_X_M, 0.0])
    original_gap = geometry["original_gap"]
    original_hoop_gap = geometry["original_hoop_gap"]
    original_shooter_hoop_gap = geometry["original_attacker_hoop_gap"]
    target_shooter_hoop_gap = geometry["target_attacker_hoop_gap"]
    relative_scale = geometry["relative_scale"]
    radial_component = geometry["radial_component"]
    tangent_component = geometry["tangent_component"]
    lateral_factor = geometry["lateral_factor"]
    target_gap = geometry["target_gap"]
    target_hoop_gap = geometry["target_hoop_gap"]
    out.loc[shooter_index, ["x_m", "y_m"]] = target
    out.loc[defender_index, ["x_m", "y_m"]] = defender_target
    if {"vx_m_s", "vy_m_s"} <= set(out.columns):
        out.loc[[shooter_index, defender_index], ["vx_m_s", "vy_m_s"]] = 0.0
    shooter_id = int(shooter["player_id"])
    out.loc[(out["offense"] == 1) & out["matchup_id"].eq(defender_id), "matchup_id"] = np.nan
    out.loc[(out["offense"] == 0) & out["matchup_id"].eq(shooter_id), "matchup_id"] = np.nan
    out.loc[shooter_index, "matchup_id"] = defender_id
    out.loc[defender_index, "matchup_id"] = shooter_id
    shot = shot_context or classify_shot(float(x_m), float(y_m))
    out["shot_x_m"] = float(x_m)
    out["shot_y_m"] = float(y_m)
    out["shot_distance_m"] = float(shot["distance_m"])
    out["three"] = float(bool(shot["three"]))
    out["region"] = str(shot["region"])
    out = recompute_geometric_features(out)
    defender_after = out.loc[out["player_id"].eq(defender_id), ["x_m", "y_m"]].iloc[0].to_numpy(dtype=float)
    metadata: dict[str, float | int | str | bool] = {
        **shot,
        "shooter_id": int(shooter["player_id"]),
        "defender_id": defender_id,
        "defender": defender_name,
        "selection": "nearest_at_release",
        "preserved_distance_m": original_gap,
        "target_distance_m": target_gap,
        "distance_after_m": float(np.linalg.norm(defender_after - target)),
        "hoop_distance_m": original_hoop_gap,
        "target_hoop_distance_m": target_hoop_gap,
        "hoop_distance_after_m": float(np.linalg.norm(defender_after - hoop)),
        "shooter_hoop_distance_m": original_shooter_hoop_gap,
        "shooter_hoop_distance_after_m": target_shooter_hoop_gap,
        "relative_scale": relative_scale,
        "lateral_factor": lateral_factor,
        "original_shooter_y_m": float(original[1]),
        "radial_ratio": radial_component / original_shooter_hoop_gap,
        "tangent_ratio": tangent_component / original_shooter_hoop_gap,
    }
    return out, metadata


def local_make_probability(
    outcomes: pd.DataFrame,
    x_m: float,
    y_m: float,
    three: bool,
    shot_type: str,
    contest_score: float,
    exclude_game_id: int,
    cell_size_m: float = CELL_SIZE_M,
) -> tuple[float, int, int]:
    """Estimate P(make) around a small snapped cell with empirical shrinkage."""
    cell_x = round(float(x_m) / cell_size_m) * cell_size_m
    cell_y = round(float(y_m) / cell_size_m) * cell_size_m
    reference = outcomes[outcomes["game_id"].astype(int) != int(exclude_game_id)].copy()
    gap = np.hypot(reference["x_m"] - cell_x, reference["y_m"] - cell_y)
    weights = np.exp(-0.5 * (gap / 2.35) ** 2)
    weights *= np.where(reference["three"].astype(bool) == bool(three), 1.8, 0.45)
    weights *= np.where(reference["shot_type"].astype(str) == str(shot_type), 1.30, 1.0)
    weights *= np.exp(-0.20 * np.abs(reference["contest_score"].astype(float) - float(contest_score)))
    keep = weights > 0.02
    weights = weights.loc[keep].to_numpy(dtype=float)
    sample = reference.loc[keep]
    comparable = reference[reference["three"].astype(bool) == bool(three)]
    prior = float(comparable["made"].mean()) if len(comparable) else float(reference["made"].mean())
    prior_strength = 14.0
    probability = float((np.dot(weights, sample["made"].to_numpy(dtype=float)) + prior_strength * prior) / (weights.sum() + prior_strength))
    effective = int(round(weights.sum() ** 2 / max(float(np.dot(weights, weights)), 1e-12))) if len(weights) else 0
    nearby = int((gap <= 1.50).sum())
    return probability, effective, nearby


def simulated_offensive_rebound_probability(
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defenders: pd.DataFrame,
) -> float:
    """Integrate the fitted rebound contest over the landing surface.

    Every player is scored at their plan endpoint, with their approach measured
    from release, so a crasher and a hold player differ through the fitted
    approach term rather than through hand-set state offsets. One structural
    rule remains: an attacker assigned to transition cover has turned to run
    back and takes no part in the contest. Their plan endpoint is only a short
    step towards half court, so geometry alone would still let them win balls
    behind them. See `contest.py` and `scripts/fit_contest.py`.
    """
    probabilities = _contest_shares(surface, recommendations, defenders)
    mass = surface["mass"].to_numpy(dtype=float)
    return float(np.dot(mass, probabilities[: len(recommendations)].sum(axis=0)) / max(float(mass.sum()), 1e-12))


def _contest_shares(surface: pd.DataFrame, recommendations: pd.DataFrame, defenders: pd.DataFrame) -> np.ndarray:
    """Win probability of every player at every landing cell: (attackers + defenders, cells)."""
    landing = surface[["x_m", "y_m"]].to_numpy(dtype=float)
    coefficients = load_coefficients()
    start = np.vstack([
        recommendations[["x_current", "y_current"]].to_numpy(dtype=float),
        defenders[["x_current", "y_current"]].to_numpy(dtype=float),
    ])
    end = np.vstack([
        recommendations[["x_target", "y_target"]].to_numpy(dtype=float),
        defenders[["x_target", "y_target"]].to_numpy(dtype=float),
    ])
    defender = np.r_[np.zeros(len(recommendations)), np.ones(len(defenders))]
    friction = np.r_[
        recommendations["contact_cost_m"].fillna(0.0).to_numpy(dtype=float),
        np.zeros(len(defenders)),
    ]
    roles = recommendations["role"].astype(str).to_numpy() if "role" in recommendations.columns else np.array([""] * len(recommendations))
    out_of_contest = np.r_[roles == ROLE_TRANSITION, np.zeros(len(defenders), dtype=bool)]
    probabilities = win_probabilities(
        contest_features(
            start, end, defender, landing, friction, coefficients.friction_distance_m,
            surface["catch_s"].to_numpy(dtype=float) if "catch_s" in surface.columns else None,
        ),
        coefficients,
        out_of_contest,
    )
    return probabilities


def long_rebound_split(
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defenders: pd.DataFrame,
    long_m: float = LONG_REBOUND_M,
) -> dict:
    """How much of the landing mass comes down long, and who wins it under this plan.

    A long rebound is one that comes down more than `long_m` from the rim. It
    stays off the rim longer, so a head start counts for less there, which is
    where the fitted catch-time term changes the contest.
    """
    mass = surface["mass"].to_numpy(dtype=float)
    mass = mass / max(float(mass.sum()), 1e-12)
    cell_rim = np.hypot(surface["x_m"].to_numpy(dtype=float) - HOOP_X_M, surface["y_m"].to_numpy(dtype=float))
    long = cell_rim > long_m
    shares = _contest_shares(surface, recommendations, defenders)
    attackers = shares[: len(recommendations)]
    long_mass, short_mass = float(mass[long].sum()), float(mass[~long].sum())

    def attack_share(mask: np.ndarray, total: float) -> float | None:
        return float(mass[mask] @ attackers[:, mask].sum(axis=0) / total) if total > 1e-9 else None

    best = None
    if long_mass > 1e-9 and len(recommendations):
        per_player = attackers[:, long] @ mass[long] / long_mass
        index = int(per_player.argmax())
        if per_player[index] > 0.0:
            best = {"player": str(recommendations.iloc[index]["player"]), "share": float(per_player[index])}
    catch = surface["catch_s"].to_numpy(dtype=float) if "catch_s" in surface.columns else np.zeros(len(surface))
    return {
        "longM": float(long_m),
        "longShare": long_mass,
        "longCatchS": float(mass[long] @ catch[long] / long_mass) if long_mass > 1e-9 else None,
        "shortCatchS": float(mass[~long] @ catch[~long] / short_mass) if short_mass > 1e-9 else None,
        "attackLong": attack_share(long, long_mass),
        "attackShort": attack_share(~long, short_mass),
        "bestLong": best,
    }


def second_chance_points(chances: pd.DataFrame, exclude_game_id: int) -> tuple[float, int]:
    sample = chances[(chances["game_id"].astype(int) != int(exclude_game_id)) & chances["start_type"].eq("FGORB")]
    return (float(sample["points"].mean()), int(len(sample))) if len(sample) else (0.85, 0)


def expected_points(p_make: float, shot_value: int, p_oreb: float, points_after_oreb: float) -> tuple[float, float]:
    first = float(p_make) * int(shot_value)
    with_rebound = first + (1.0 - float(p_make)) * float(p_oreb) * float(points_after_oreb)
    return first, with_rebound


def proportion_support_interval(
    probability: float,
    effective_samples: int,
    z_score: float = 1.6448536269514722,
) -> tuple[float, float]:
    """Return a Wilson-style 90% range based on an effective sample size.

    Kernel effective sample sizes are not literal binomial trial counts, so the
    result is an evidence range rather than a formal causal or model-wide
    confidence interval.
    """
    n = max(int(effective_samples), 1)
    p = float(np.clip(probability, 0.0, 1.0))
    z2 = z_score**2
    denominator = 1.0 + z2 / n
    centre = (p + z2 / (2.0 * n)) / denominator
    radius = z_score / denominator * float(np.sqrt(p * (1.0 - p) / n + z2 / (4.0 * n**2)))
    return max(0.0, centre - radius), min(1.0, centre + radius)
