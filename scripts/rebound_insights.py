"""Descriptive rebound findings from the ten public games, with uncertainty.

Every number in docs/INSIGHTS.md comes from this script. It reads only the
SkillCorner Dynamic Events, so it runs in seconds and needs no prepared cache.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import default_data_root  # noqa: E402
from beforethebounce.insights import all_findings, load_rebound_events  # noqa: E402


def _pct(value: float) -> str:
    return f"{100 * value:.1f}%"


def _ci(interval, scale: float = 1.0, digits: int = 2, suffix: str = "") -> str:
    low, high = interval
    return f"[{low * scale:.{digits}f}{suffix}, {high * scale:.{digits}f}{suffix}]"


def render(report: dict) -> str:
    f = {item["id"]: item for item in report["findings"]}
    scope = report["scope"]
    lines = [f"Scope: {scope['missed_field_goals']} missed field goals, {scope['games']} games. Intervals: {scope['interval']}.", ""]

    v = f["value"]
    lines += [
        "1. Value of the offensive rebound",
        f"   OREB rate {_pct(v['offensive_rebound_rate'])} {_ci(v['offensive_rebound_rate_ci'], 100, 1, '%')}",
        f"   points after OREB {v['points_after_offensive_rebound']:.2f}; opponent points after DREB {v['points_after_defensive_rebound']:.2f}",
        f"   swing per miss {v['swing_points']:.2f} {_ci(v['swing_ci'])}; misses per team-game {v['misses_per_team_game']:.1f};"
        f" +10 pp OREB = {v['points_per_team_game_per_10pp']:.2f} points per team-game",
    ]
    b = f["bodies"]
    lines += ["2. Bodies at the rim when the ball arrives"]
    lines += [f"   {r['label']} attackers within {b['radius_m']:.0f} m: OREB {_pct(r['rate'])} (n={r['shots']})" for r in b["rates"]]
    lines += [
        f"   adjusted odds ratio per attacker {b['odds_ratio_per_attacker']:.2f} {_ci(b['odds_ratio_ci'])}, positive in"
        f" {b['stable_games'][0]}/{b['stable_games'][1]} leave-one-game-out samples",
        "   same count at release (within 4 m): "
        + ", ".join(f"{r['label']}: {_pct(r['rate'])} (n={r['shots']})" for r in b["release_rates"])
        + f"; odds ratio {b['release_odds_ratio_per_attacker']:.2f}",
    ]
    c = f["crash_cost"]
    lines += ["3. What crashing costs in transition"]
    lines += [
        f"   {r['label']} crashers: OREB {_pct(r['offensive_rebound_rate'])}, opponent transition {_pct(r['opponent_transition_rate'])},"
        f" opponent points {r['opponent_points']:.2f} (n={r['shots']})"
        for r in c["by_crashers"]
    ]
    lines += [
        f"   per extra crasher: OREB {c['oreb_pp_per_crasher']:+.1f} pp {_ci(c['oreb_ci_pp'], 1, 1)},"
        f" transition {c['transition_pp_per_crasher']:+.1f} pp {_ci(c['transition_ci_pp'], 1, 1)},"
        f" opponent points {c['opponent_points_per_crasher']:+.2f} {_ci(c['opponent_points_ci'])}",
        f"   net points per miss per extra crasher {c['net_points_per_miss_per_crasher']:+.3f} {_ci(c['net_ci'], 1, 3)},"
        f" positive in {c['net_stable_games'][0]}/{c['net_stable_games'][1]} leave-one-game-out samples",
        f"   holding shot type and distance fixed {c['adjusted_net_points_per_miss_per_crasher']:+.3f} {_ci(c['adjusted_net_ci'], 1, 3)},"
        f" positive in {c['adjusted_net_stable_games'][0]}/{c['adjusted_net_stable_games'][1]}",
    ]
    i = f["inside"]
    lines += ["4. Owning the inside at the rim"]
    lines += [f"   {r['label']} attackers inside their matchup: OREB {_pct(r['rate'])} (n={r['shots']})" for r in i["rates"]]
    lines += [
        f"   adjusted odds ratio {i['odds_ratio_per_attacker']:.2f} {_ci(i['odds_ratio_ci'])},"
        f" positive in {i['stable_games'][0]}/{i['stable_games'][1]}"
    ]
    fl = f["flight"]
    lines += ["5. Won during the flight"]
    for moment in ("release", "rim"):
        m = fl[moment]
        lines.append(
            f"   at {moment}: nearest player's team wins {_pct(m['nearest_team_wins'])} {_ci(m['nearest_team_ci'], 100, 1, '%')},"
            f" nearest player is the rebounder {_pct(m['nearest_player_wins'])} (n={m['shots']})"
        )
    w = f["weak_side"]
    lines += [
        "6. The weak-side maxim",
        f"   side shots secured on the opposite side {_pct(w['weak_side_share'])} {_ci(w['weak_side_ci'], 100, 1, '%')} (n={w['shots']});"
        f" threes {_pct(w['three_weak_side_share'])}, twos {_pct(w['two_weak_side_share'])},"
        f" corners {_pct(w['corner_weak_side_share'])} (n={w['corner_shots']})",
    ]
    ln = f["length"]
    lines += [
        "7. Long shot, long rebound?",
        *[
            f"   {label}: median {ln[label]['median_m']:.2f} m from rim, within 3 m {_pct(ln[label]['within_3m'])},"
            f" beyond {ln['long_threshold_m']:.0f} m {_pct(ln[label]['beyond_long'])} (n={ln[label]['shots']})"
            for label in ("three", "two")
        ],
        f"   long rebounds won by the offence {_pct(ln['long_offensive_rate'])} (n={ln['long_shots']})",
    ]
    s = f["shooter"]
    lines += ["8. The shooter", f"   shooter share of player OREBs {_pct(s['shooter_share_of_offensive_rebounds'])} (n={s['offensive_rebounds']})"]
    t = f["teams"]
    lines += [
        "9. Team style",
        f"   correlation of mean crashers with OREB rate across {t['teams']} teams: {t['correlation']:.2f} {_ci(t['correlation_ci'])}",
        *[
            f"   {row['team']:<24} OREB {_pct(row['offensive_rebound_rate'])}  crashers {row['crashers']:.2f}  n={row['shots']}"
            for row in t["table"]
        ],
    ]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Print the machine-readable report.")
    parser.add_argument("--min-quality", type=int, default=3, help="Minimum SkillCorner chance quality index (default 3).")
    args = parser.parse_args()
    shots, players = load_rebound_events(default_data_root(PROJECT_ROOT), min_quality=args.min_quality)
    report = all_findings(shots, players)
    print(json.dumps(report, indent=2, default=float) if args.json else render(report))


if __name__ == "__main__":
    main()
