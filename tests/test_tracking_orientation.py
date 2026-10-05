"""Camera orientation must belong to release, not the later transition."""
import pandas as pd
import pytest

from beforethebounce.simulation import _tracking_transform, observed_rim_arrival_s


@pytest.mark.parametrize("orientation", [-1.0, 1.0])
@pytest.mark.parametrize("release_frame_present", [False, True])
def test_orientation_uses_release_even_when_everyone_later_crosses_half_court(
    orientation, release_frame_present
):
    release = pd.DataFrame([
        dict(player_id=1, x_current=-10.0, y_current=3.0),
        dict(player_id=2, x_current=-9.0, y_current=-2.0),
    ])
    rows = []
    for player in release.itertuples():
        for frame, direction in [(98, orientation), (250, -orientation)]:
            rows.append(dict(player_id=player.player_id, shot_frame=100, frame=frame,
                             x_m=direction * player.x_current, y_m=direction * player.y_current))
        if release_frame_present:
            rows.append(dict(player_id=player.player_id, shot_frame=100, frame=100,
                             x_m=orientation * player.x_current, y_m=orientation * player.y_current))
    tracking = pd.DataFrame(rows)
    assert _tracking_transform(tracking, release.iloc[:1], release.iloc[1:]) == orientation


def test_missing_tracking_keeps_default_orientation():
    assert _tracking_transform(pd.DataFrame(), pd.DataFrame(), pd.DataFrame()) == 1.0


def test_observed_rim_arrival_uses_initial_three_dimensional_approach():
    tracking = pd.DataFrame([
        dict(frame=100, shot_frame=100, ball_x_m=-7.0, ball_y_m=0.0, ball_z_m=2.1),
        dict(frame=115, shot_frame=100, ball_x_m=-10.0, ball_y_m=0.2, ball_z_m=4.2),
        dict(frame=131, shot_frame=100, ball_x_m=-12.7, ball_y_m=0.1, ball_z_m=3.1),
        dict(frame=150, shot_frame=100, ball_x_m=-12.6, ball_y_m=0.2, ball_z_m=1.0),
    ])
    assert observed_rim_arrival_s(tracking, 1.0) == pytest.approx(1.24)
