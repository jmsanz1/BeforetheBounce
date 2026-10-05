"""Defensive-rebound opportunities, not claims of causal conversion."""

import pandas as pd

from .designer import simulated_offensive_rebound_probability
from .landing import assign_attacker_zones, project_defender_positions

NEAR_MAX_GAP = 0.01


def recommend_model_plan(choice_set, surface, available_time_s, near_max_gap=NEAR_MAX_GAP):
    """Choose the fewest rebounders within a material gap of the best plan."""
    attacker_ids = tuple(sorted(
        choice_set.loc[choice_set["offense"].eq(1) & choice_set["player_id"].notna(), "player_id"].astype(int)
    ))
    candidates = []
    for count in range(6):
        initial = assign_attacker_zones(choice_set, surface, available_time_s, crashers=count)
        rebounders = tuple(sorted(initial.loc[initial["active"], "player_id"].astype(int)))
        retreaters = tuple(player_id for player_id in attacker_ids if player_id not in rebounders)
        recommendation = assign_attacker_zones(
            choice_set, surface, available_time_s,
            selected_player_ids=rebounders, retreat_player_ids=retreaters,
        )
        defenders = project_defender_positions(choice_set, recommendation, surface)
        probability = simulated_offensive_rebound_probability(surface, recommendation, defenders)
        candidates.append((count, probability, recommendation, defenders))
    maximum = max(item[1] for item in candidates)
    selected = min((item for item in candidates if item[1] >= maximum - near_max_gap), key=lambda item: item[0])
    count, probability, recommendation, defenders = selected
    return recommendation, defenders, {
        "selectedRebounders": count,
        "expectedOffensiveRebound": probability,
        "maximumExpectedOffensiveRebound": maximum,
        "nearMaxGap": near_max_gap,
        "candidates": [{"rebounders": item[0], "expectedOffensiveRebound": item[1]} for item in candidates],
    }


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
