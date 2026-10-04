import pandas as pd
import pytest

from beforethebounce.opportunities import defensive_rebound_shots, summarize_opportunities


def test_cohort_excludes_offensive_and_unknown_outcomes_without_mutating_reference():
    reference = pd.DataFrame({"shooter": [1, 1, 1, 0], "actual_offensive_rebound": [0, 1, None, 0]})
    assert defensive_rebound_shots(reference).index.tolist() == [0]
    assert len(reference) == 4


def test_summary_counts_expectations_not_winners_and_keeps_negative_gains():
    result = summarize_opportunities([
        {"baseline": .2, "recommended": .7}, {"baseline": .4, "recommended": .1},
    ])
    assert result["defensive_rebounds"] == 2
    assert result["expected_oreb_recommended"] == pytest.approx(.8)
    assert result["expected_increment"] == pytest.approx(.2)
    assert summarize_opportunities([])["recommended_rate"] is None
