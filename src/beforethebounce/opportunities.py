"""Defensive-rebound opportunities, not claims of causal conversion."""

import pandas as pd

from .designer import simulated_offensive_rebound_probability
from .landing import (
    ROLE_TRANSITION,
    assign_attacker_zones,
    estimated_rim_arrival_s,
    leaking_defenders,
    project_defender_positions,
    team_heatmap_coverage,
)

NEAR_MAX_GAP = 0.01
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


def recommend_model_plan(
    choice_set,
    surface,
    available_time_s,
    near_max_gap=NEAR_MAX_GAP,
    coverage_gap=COVERAGE_GAP,
    evidence_cap=EVIDENCE_MAX_REBOUNDERS,
):
    """Choose the smallest plan that is materially best on probability and space.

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
    hold = assign_attacker_zones(choice_set, surface, available_time_s, crashers=0)
    hold_defenders = project_defender_positions(choice_set, hold, surface)
    hold_coverage = _plan_coverage(choice_set, surface, hold, hold_defenders, available_time_s)["attack"]
    candidates = []
    for count in range(6):
        try:
            initial = assign_attacker_zones(
                choice_set, surface, available_time_s, crashers=count, require_rebound_area=True
            )
        except ValueError:
            # Fewer than `count` attackers can reach the rebounding area.
            break
        rebounders = tuple(sorted(initial.loc[initial["active"], "player_id"].astype(int)))
        retreaters = tuple(player_id for player_id in attacker_ids if player_id not in rebounders)
        recommendation = assign_attacker_zones(
            choice_set, surface, available_time_s,
            selected_player_ids=rebounders, retreat_player_ids=retreaters,
        )
        defenders = project_defender_positions(choice_set, recommendation, surface)
        probability = simulated_offensive_rebound_probability(surface, recommendation, defenders)
        coverage = _plan_coverage(choice_set, surface, recommendation, defenders, available_time_s)
        unattended = _unattended_runners(recommendation, running_names)
        candidates.append((count, probability, recommendation, defenders, coverage, unattended, rebounders, retreaters))
    allowed = [item for item in candidates if item[0] <= max_rebounders] or candidates
    # Plans that leave a running defender unattended are not eligible at all.
    safe = [item for item in allowed if not item[5]]
    allowed = safe or allowed

    def choose(eligible):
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
        "transitionFloorApplied": any(item[0] > max_rebounders for item in candidates),
        "unattendedRunners": unattended,
        "coverCheckRejectedPlans": sum(1 for item in allowed_or_all(candidates, max_rebounders) if item[5]),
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
                "transitionSafe": item[0] <= max_rebounders and not item[5],
                # Inside the largest crash the observed games contain in number.
                "withinEvidence": item[0] <= evidence_cap,
            }
            for item in candidates
        ],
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
        "interpretation": "Modelled opportunities among observed defensive rebounds; not proven conversions or a causal effect.",
    }
