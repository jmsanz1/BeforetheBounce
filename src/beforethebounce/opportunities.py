"""Defensive-rebound opportunities, not claims of causal conversion."""

import numpy as np
import pandas as pd

from .designer import HOOP_X_M, simulated_offensive_rebound_probability
from .landing import (
    ROLE_TRANSITION,
    assign_attacker_zones,
    estimated_rim_arrival_s,
    leaking_defenders,
    project_defender_positions,
    shooter_can_get_back,
    team_heatmap_coverage,
)

NEAR_MAX_GAP = 0.01
# Net points per miss within which plans tie on value: half a point per 100 misses.
NET_GAP = 0.005
# The crash the observed games back: 22.6% of misses won with 0-1 at the rim,
# 33.3% with two, 42.7% with three or more. Plans worth the same go here.
PREFERRED_MIN, PREFERRED_MAX = 2, 3
# The observed lift per crasher is applied up to three, anchored at two.
LIFT_MAX_CRASHERS = 3
LIFT_ANCHOR_CRASHERS = 2
# The automatic plan always ends with at least this many players back.
MIN_BACK = 1
# One percentage point of materiality on both measures, so neither a negligible
# probability gain nor a negligible coverage gain costs a transition player.
COVERAGE_GAP = 0.01
# The automatic plan never sends more rebounders than the observed games can
# speak to: of the 655 cohort misses, 104 had three attackers within 4 m of the
# rim when the ball arrived, six had four and none had five. Larger plans stay
# on the trade-off curve and can be picked by hand.
EVIDENCE_MAX_REBOUNDERS = 3


def _plan_coverage(choice_set, surface, recommendation, defenders, available_time_s):
    """Release-time spatial coverage of a plan, in the interface's definition."""
    distance = 0.0
    if {"shooter", "shot_distance_m"} <= set(choice_set.columns):
        shooter = choice_set.loc[choice_set["shooter"].eq(1)]
        if len(shooter):
            distance = float(shooter["shot_distance_m"].iloc[0])
    rim_time = estimated_rim_arrival_s(distance)
    return team_heatmap_coverage(
        surface, recommendation, defenders, rim_time, max(rim_time, float(available_time_s))
    )


def _unattended_runners(recommendation, running_names) -> list[str]:
    """Running defenders that no retreating attacker gets goal-side of.

    Before an attacker crashes they have to see that they are not leaving a
    running defender behind them. A plan that does is not transition-safe,
    however well it scores on the rebound.
    """
    if not running_names:
        return []
    if not {"role", "transition_threat", "transition_margin_m"} <= set(recommendation.columns):
        return []
    cover = recommendation[recommendation["role"] == ROLE_TRANSITION]
    attended = {
        str(row.transition_threat)
        for row in cover.itertuples()
        if row.transition_threat is not None
        and not pd.isna(row.transition_margin_m)
        and float(row.transition_margin_m) >= 0.0
    }
    return [name for name in running_names if name not in attended]


def _logit(p: float) -> float:
    q = min(max(float(p), 1e-4), 1 - 1e-4)
    return float(np.log(q / (1 - q)))


def crasher_lift(pairs, observed_slope: float | None) -> float:
    """Log-odds to add per crasher so each one is worth what it is worth in the data.

    `pairs` are (crashers at the rim, chance) for one play's plans. The fitted
    contest decides where everyone goes but splits the ball among crashers
    without adding much; as on the Whiteboard, the plans are recalibrated so one
    more crasher adds the observed lift (Why it matters: 22.6%, 33.3% and 42.7%
    of misses won with 0-1, 2 and 3+ at the rim), up to three, where the
    evidence stops. Returns the extra log-odds per crasher, 0 without a slope.
    """
    if observed_slope is None:
        return 0.0
    points = [(min(int(c), LIFT_MAX_CRASHERS), _logit(p)) for c, p in pairs if 1 <= int(c)]
    if len({c for c, _ in points}) >= 2:
        xs = np.array([c for c, _ in points], dtype=float)
        ys = np.array([y for _, y in points], dtype=float)
        model_slope = float(np.polyfit(xs, ys, 1)[0])
    else:
        model_slope = 0.0
    return float(observed_slope) - model_slope


def lifted_chance(chance: float, crashers: int, lift: float) -> float:
    """The contest's chance with `lift` log-odds per crasher, relative to two at the rim."""
    if not lift:
        return float(chance)
    shifted = _logit(chance) + lift * (min(int(crashers), LIFT_MAX_CRASHERS) - LIFT_ANCHOR_CRASHERS)
    return float(1 / (1 + np.exp(-shifted)))


def recommend_model_plan(
    choice_set,
    surface,
    available_time_s,
    near_max_gap=NEAR_MAX_GAP,
    coverage_gap=COVERAGE_GAP,
    evidence_cap=EVIDENCE_MAX_REBOUNDERS,
    refine=None,
    reprice=None,
    crasher_slope=None,
):
    """Choose the smallest plan that is materially best on probability and space.

    With `refine`, a callable taking a plan and its defenders and returning the
    refined plan, its defenders, its chance and its price in points per miss
    (`refine.refine_plan`), every candidate is first moved to the spots worth
    most, and the plan is then chosen on net points per miss instead: the most
    net points among the eligible plans, and within half a point per 100
    misses of it the fewest rebounders.

    Transition safety is a hard constraint, not a preference: the attack is
    never left outnumbered, so at least as many players get back as there are
    defenders already positioned to run. Among the plans that respect it,
    expected offensive rebound decides first, inside a one-percentage-point
    materiality band. Among plans that are tied there, the plan that covers the
    most landing mass wins, again inside a materiality band, and only then does
    the fewest-rebounders rule break the tie. Selecting on probability alone let
    a plan be displayed that covered less of the landing distribution than
    standing still, which is what a coach actually reads off the court.

    The automatic choice also stops at `evidence_cap` rebounders, the largest
    crash the observed games contain in any number. Plans beyond it are still
    evaluated and returned as candidates, marked `withinEvidence: False`.
    """
    attacker_ids = tuple(sorted(
        choice_set.loc[choice_set["offense"].eq(1) & choice_set["player_id"].notna(), "player_id"].astype(int)
    ))
    running = leaking_defenders(choice_set)
    leaking = int(len(running))
    # Names drive the per-defender cover check; the count drives the cap.
    running_names = (
        [str(name) for name in running["player"]] if "player" in running.columns else []
    )
    max_rebounders = max(0, len(attacker_ids) - leaking)
    # The shooter is sent back only after a shot from the top; from a wing or a
    # corner they hold, a step from where they landed.
    shooter_rows = choice_set.loc[choice_set["offense"].eq(1) & choice_set["shooter"].eq(1)] if "shooter" in choice_set.columns else choice_set.iloc[:0]
    shooter_stays = (
        {int(shooter_rows["player_id"].iloc[0])}
        if len(shooter_rows) and {"region", "shot_distance_m"} <= set(shooter_rows.columns)
        and not shooter_can_get_back(str(shooter_rows["region"].iloc[0]), float(shooter_rows["shot_distance_m"].iloc[0]))
        else set()
    )
    offense = choice_set.loc[choice_set["offense"].eq(1) & choice_set["player_id"].notna()]
    depth_at_release = {
        int(pid): (float(x) - HOOP_X_M if pd.notna(x) else 0.0)
        for pid, x in zip(offense["player_id"], offense["x_m"] if "x_m" in offense.columns else [np.nan] * len(offense))
    }
    # A player already inside the crash line at release is a rebounder: the count
    # is who fights at the rim, so no plan sends fewer than are already there.
    inside = tuple(sorted(
        int(pid) for pid, x, y in zip(
            offense["player_id"],
            offense["x_m"] if "x_m" in offense.columns else [np.nan] * len(offense),
            offense["y_m"] if "y_m" in offense.columns else [np.nan] * len(offense),
        )
        if pd.notna(x) and pd.notna(y) and np.hypot(float(x) - HOOP_X_M, float(y)) < REAL_CRASH_RADIUS_M
    ))
    hold = assign_attacker_zones(choice_set, surface, available_time_s, crashers=0)
    hold_defenders = project_defender_positions(choice_set, hold, surface)
    hold_coverage = _plan_coverage(choice_set, surface, hold, hold_defenders, available_time_s)["attack"]
    candidates = []
    # How near the rim each attacker can get in the flight, everyone sent at once.
    try:
        everyone = assign_attacker_zones(choice_set, surface, available_time_s, crashers=len(attacker_ids))
        closest_reach = {
            int(pid): float(np.hypot(x - HOOP_X_M, y))
            for pid, x, y in zip(everyone["player_id"], everyone["x_target"], everyone["y_target"])
        }
    except (ValueError, KeyError):
        closest_reach = {pid: 0.0 for pid in attacker_ids}
    for count in range(len(inside), 6):
        try:
            initial = assign_attacker_zones(
                choice_set, surface, available_time_s, crashers=count, require_rebound_area=True
            )
            reaches = True
        except ValueError:
            # Fewer than `count` attackers can reach the rebounding area. The plan
            # is still evaluated so a coach can pick any count, but the automatic
            # choice never sends someone who cannot get there.
            initial = assign_attacker_zones(choice_set, surface, available_time_s, crashers=count)
            reaches = False
        active = initial.loc[initial["active"]]
        if reaches:
            # The model's picks, nearest the rim first, fill the places the players inside leave.
            order = np.hypot(active["x_current"] - HOOP_X_M, active["y_current"]) if {"x_current", "y_current"} <= set(active.columns) else pd.Series(0.0, index=active.index)
            picked = [int(pid) for pid in active.loc[order.sort_values().index, "player_id"] if int(pid) not in inside]
        else:
            # Not everyone gets there: send first those who get nearest the rim in the flight,
            # not someone running away from it.
            picked = [pid for pid in sorted(closest_reach, key=closest_reach.get) if pid not in inside]
        rebounders = tuple(sorted(inside + tuple(picked[: count - len(inside)])))
        if len(rebounders) < count:
            reaches = False
        # Who gets back: one or two of the others, those already deepest towards
        # half court first (the shooter only after a shot from the top), and
        # never fewer than the defenders already running. The rest take the long
        # rebound. Each option is refined and priced; the plan keeps the one
        # worth most net points that leaves no runner free.
        others = [player_id for player_id in attacker_ids if player_id not in rebounders and player_id not in shooter_stays]
        others.sort(key=lambda player_id: -depth_at_release[player_id])
        sizes = sorted({min(len(others), max(MIN_BACK, leaking)), min(len(others), max(2, leaking))})
        options = []
        for size in sizes:
            retreaters = tuple(sorted(others[:size]))
            recommendation = assign_attacker_zones(
                choice_set, surface, available_time_s,
                selected_player_ids=rebounders, retreat_player_ids=retreaters,
            )
            defenders = project_defender_positions(choice_set, recommendation, surface)
            if refine is None:
                options.append((retreaters, recommendation, defenders, None, None))
                break
            recommendation, defenders, probability, points = refine(recommendation, defenders)
            options.append((retreaters, recommendation, defenders, probability, points))
        if refine is not None:
            retreaters, recommendation, defenders, probability, points = max(
                options, key=lambda option: (not _unattended_runners(option[1], running_names), option[4]["netPerMiss"]),
            )
        else:
            retreaters, recommendation, defenders = options[0][:3]
            points = None
            probability = simulated_offensive_rebound_probability(surface, recommendation, defenders)
        if points is not None and int(points.get("crashers", 0)) >= count:
            # The refinement got every rebounder to the rim: the plan reaches.
            reaches = True
        coverage = _plan_coverage(choice_set, surface, recommendation, defenders, available_time_s)
        unattended = _unattended_runners(recommendation, running_names)
        candidates.append((count, probability, recommendation, defenders, coverage, unattended, rebounders, retreaters, reaches, points))
    # Each crasher worth the observed lift: the chances and prices of all plans are
    # recalibrated together before any is chosen.
    lift = 0.0
    if refine is not None and reprice is not None:
        lift = crasher_lift([(item[9]["crashers"], item[1]) for item in candidates], crasher_slope)
        relifted = []
        for item in candidates:
            chance = lifted_chance(item[1], item[9]["crashers"], lift)
            relifted.append((item[0], chance, *item[2:9], reprice(chance, item[9]["crashers"], item[9]["back"])))
        candidates = relifted
    reachable = [item for item in candidates if item[8]] or candidates[:1]
    allowed = [item for item in reachable if item[0] <= max_rebounders] or reachable
    # Plans that leave a running defender unattended are not eligible at all.
    safe = [item for item in allowed if not item[5]]
    if refine is not None:
        # Crash, but keep one back: a plan priced on positions must end with
        # someone behind the back line.
        safe = [item for item in safe if item[9]["back"] >= MIN_BACK] or safe
    allowed = safe or allowed

    def choose(eligible):
        if refine is not None:
            best = max(item[9]["netPerMiss"] for item in eligible)
            tied = [item for item in eligible if item[9]["netPerMiss"] >= best - NET_GAP]
            # Within half a point the plans are worth the same: the pick goes to
            # what the games back, two or three to the rebound, then to fewer.
            pick = min(tied, key=lambda item: (not PREFERRED_MIN <= item[0] <= PREFERRED_MAX, item[0]))
            return pick, max(item[1] for item in eligible), tied, pick[4]["attack"], tied
        top = max(item[1] for item in eligible)
        tied = [item for item in eligible if item[1] >= top - near_max_gap]
        widest = max(item[4]["attack"] for item in tied)
        shortlist = [item for item in tied if item[4]["attack"] >= widest - coverage_gap]
        return min(shortlist, key=lambda item: item[0]), top, tied, widest, shortlist

    uncapped = choose(allowed)[0]
    allowed = [item for item in allowed if item[0] <= evidence_cap] or allowed
    selected, maximum, band, best_coverage, pool = choose(allowed)
    count, probability, recommendation, defenders, coverage, unattended = selected[:6]
    return recommendation, defenders, {
        "selectedRebounders": count,
        "crasherLift": lift,
        "expectedOffensiveRebound": probability,
        "maximumExpectedOffensiveRebound": maximum,
        "nearMaxGap": near_max_gap,
        "coverageGap": coverage_gap,
        "leakingDefenders": leaking,
        "runningDefenders": running_names,
        "maximumRebounders": max_rebounders,
        "evidenceCap": evidence_cap,
        # True when the model alone would have sent more than the games support.
        "evidenceCapApplied": uncapped[0] > selected[0],
        "transitionFloorApplied": any(item[0] > max_rebounders for item in reachable),
        "unattendedRunners": unattended,
        "coverCheckRejectedPlans": sum(1 for item in allowed_or_all(reachable, max_rebounders) if item[5]),
        "planAttackCoverage": coverage["attack"],
        "planDefenceCoverage": coverage["defence"],
        "holdAttackCoverage": hold_coverage,
        "maximumAttackCoverage": best_coverage,
        "coverageDecidedPlan": len(pool) < len(band),
        "candidates": [
            {
                "rebounders": item[0],
                "expectedOffensiveRebound": item[1],
                "attackCoverage": item[4]["attack"],
                "unattendedRunners": item[5],
                "rebounderIds": list(item[6]),
                "retreatIds": list(item[7]),
                # Eligible for the automatic plan: inside the transition cap and
                # leaving no running defender behind.
                "transitionSafe": item[0] <= max_rebounders and not item[5] and (refine is None or item[9]["back"] >= MIN_BACK),
                # Inside the largest crash the observed games contain in number.
                "withinEvidence": item[0] <= evidence_cap,
                # Every rebounder of this plan can reach within 4.5 m of the rim.
                "reachesArea": item[8],
                **(item[9] or {}),
            }
            for item in candidates
        ],
        # The refined plans, for the caller to show another candidate; not sent to the browser.
        **({"_plans": {item[0]: (item[2], item[3]) for item in candidates}} if refine is not None else {}),
    }


def allowed_or_all(candidates, max_rebounders):
    """Candidates inside the transition cap, or all of them if none fit."""
    inside = [item for item in candidates if item[0] <= max_rebounders]
    return inside or candidates


def defensive_rebound_shots(choices: pd.DataFrame) -> pd.DataFrame:
    """Select evaluation outcomes only; never filter the reference/training set."""
    return choices.loc[
        choices["shooter"].eq(1) & choices["actual_offensive_rebound"].eq(0)
    ].copy()


def conversion_estimate(choice_set, surface, available_time_s, recommendations, defenders):
    """Compare a plan to holding release positions under the same contest model.

    The baseline is NOT the observed trajectory or an estimated causal control.
    Neither the actual landing nor the observed winner enters these scores.
    """
    baseline = assign_attacker_zones(choice_set, surface, available_time_s, crashers=0)
    baseline_defenders = project_defender_positions(choice_set, baseline, surface)
    before = simulated_offensive_rebound_probability(surface, baseline, baseline_defenders)
    after = simulated_offensive_rebound_probability(surface, recommendations, defenders)
    return {"baseline": before, "recommended": after, "gain": after - before}


def summarize_opportunities(rows):
    """Sum expectations; preserve negative gains instead of cherry-picking."""
    count = len(rows)
    baseline = sum(row["baseline"] for row in rows)
    recommended = sum(row["recommended"] for row in rows)
    return {
        "defensive_rebounds": count,
        "expected_oreb_holding_release": baseline,
        "expected_oreb_recommended": recommended,
        "expected_increment": recommended - baseline,
        "recommended_rate": recommended / count if count else None,
        "interpretation": "Modeled opportunities among observed defensive rebounds; not proven conversions or a causal effect.",
    }


# --- Real play against the plan, in points -----------------------------------
# A plan is only recommended when it is worth more than what the players really
# did: offensive-rebound value gained minus the rival's transition points
# conceded, per missed shot. Crashers and players back use the evidence screen's
# definitions, so the transition grid read here is the one measured there.
REAL_CRASH_RADIUS_M = 4.0
REAL_BACK_DEPTH_M = 6.75
# A plan has to beat the real play by at least this many points per miss.
BEATS_REAL_BY = 0.005


def _position_at(track: list, time_s: float, fallback: list) -> np.ndarray:
    """Tracked position at `time_s` after release, as the browser reads it."""
    if not track:
        return np.asarray(fallback, dtype=float)
    if time_s <= track[0][0]:
        return np.asarray(track[0][1:3], dtype=float)
    for before, after in zip(track, track[1:]):
        if after[0] < time_s:
            continue
        span = max(after[0] - before[0], 1e-9)
        share = (time_s - before[0]) / span
        return np.asarray(before[1:3], dtype=float) + share * (np.asarray(after[1:3], dtype=float) - np.asarray(before[1:3], dtype=float))
    return np.asarray(track[-1][1:3], dtype=float)


def plan_points(chance: float, crashers: int, back: int, grid: list[dict], value: float) -> dict:
    """Points per miss of a positioning: gained on the offensive glass, conceded in transition."""
    from .shotmap import _transition_points

    conceded, shots = _transition_points(grid, crashers, back)
    conceded = float(conceded or 0.0)
    gained = chance * value
    lost = (1.0 - chance) * conceded
    return {
        "chance": float(chance),
        "crashers": int(crashers),
        "back": int(back),
        "gainedPerMiss": float(gained),
        "transitionPointsPerMiss": float(lost),
        "netPerMiss": float(gained - lost),
        "transitionShots": int(shots),
    }


def real_play_points(payload: dict, surface: pd.DataFrame, rim_time_s: float, grid: list[dict], value: float) -> dict:
    """Modeled value of where the players really were when the ball reached the rim.

    The fitted contest is scored on release positions as the start and tracked
    rim-time positions as the end, the case it was fitted on. Crashers are the
    attackers within 4m of the rim at that moment, players back those more than
    6.75m out from it. A model estimate, never the observed outcome.
    """
    from .contest import contest_features, load_coefficients, win_probabilities

    attackers, defenders = payload["attackers"], payload["defenders"]
    players = [*attackers, *defenders]
    start = np.array([player["start"] for player in players], dtype=float)
    end = np.array([_position_at(player.get("track") or [], rim_time_s, player["start"]) for player in players])
    defender = np.r_[np.zeros(len(attackers)), np.ones(len(defenders))]
    coefficients = load_coefficients()
    shares = win_probabilities(
        contest_features(
            start, end, defender, surface[["x_m", "y_m"]].to_numpy(dtype=float), None,
            coefficients.friction_distance_m,
            surface["catch_s"].to_numpy(dtype=float) if "catch_s" in surface.columns else None,
        ),
        coefficients,
    )
    mass = surface["mass"].to_numpy(dtype=float)
    chance = float(np.dot(mass, shares[: len(attackers)].sum(axis=0)) / max(float(mass.sum()), 1e-12))
    attack_end = end[: len(attackers)]
    rim = np.array([HOOP_X_M, 0.0])
    crashers = int((np.linalg.norm(attack_end - rim, axis=1) < REAL_CRASH_RADIUS_M).sum())
    back = int(((attack_end[:, 0] - HOOP_X_M) > REAL_BACK_DEPTH_M).sum())
    points = plan_points(chance, crashers, back, grid, value)
    # Each player's share of the rebound over the same landings; the attackers' add up to the chance.
    each = shares @ mass / max(float(mass.sum()), 1e-12)
    points["shares"] = {str(player["id"]): round(float(share), 4) for player, share in zip(players, each)}
    return points
