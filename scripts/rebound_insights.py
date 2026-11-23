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
from beforethebounce.insights import all_findings, load_game_context, load_rebound_events  # noqa: E402


def _pct(value: float) -> str:
    return f"{100 * value:.1f}%"


def _ci(interval, scale: float = 1.0, digits: int = 2, suffix: str = "") -> str:
    low, high = interval
    return f"[{low * scale:.{digits}f}{suffix}, {high * scale:.{digits}f}{suffix}]"


def _render_importance(f: dict) -> list[str]:
    lines = ["WHY IT MATTERS"]
    if "frequency" in f:
        q = f["frequency"]
        lines += [
            "A. How much of the game is a rebound",
            f"   chances ending in a missed field goal {_pct(q['missed_field_goal_share_of_chances'])}"
            f" {_ci(q['missed_field_goal_share_ci'], 100, 1, '%')} (n={q['chances']});"
            f" {q['rebound_opportunities_per_game']:.1f} rebound opportunities per game",
            f"   second-chance points {q['second_chance_points_per_team_game']:.2f} per team-game,"
            f" {_pct(q['second_chance_share_of_points'])} of all points {_ci(q['second_chance_share_ci'], 100, 1, '%')}",
            f"   second-chance points exceed the final margin in {q['games_second_chance_points_exceed_margin'][0]}"
            f"/{q['games_second_chance_points_exceed_margin'][1]} games (median margin {q['median_margin']:.1f});"
            f" the team with the higher OREB rate won {q['games_higher_rate_team_won'][0]}/{q['games_higher_rate_team_won'][1]}",
        ]
    if "second_chance" in f:
        s = f["second_chance"]
        names = {"second_chance": "after an offensive rebound", "half_court": "half court, first chance", "transition": "transition"}
        lines += ["B. What a second chance is worth"]
        lines += [
            f"   {names[kind]:<26} {row['points_per_chance']:.3f} points per chance, median {row['median_duration_s']:.1f} s,"
            f" shooting foul {_pct(row['shooting_foul_rate'])} (n={row['chances']})"
            for kind, row in s["by_kind"].items()
        ]
        lines += [
            f"   second chance minus half court {s['second_chance_minus_half_court']:+.3f} {_ci(s['second_chance_minus_half_court_ci'], 1, 3)}",
            f"   shot within {s['putback_window_s']:.0f} s of the rebound on {_pct(s['putback_share_of_offensive_rebounds'])} of offensive"
            f" rebounds, worth {s['putback_points_per_chance']:.2f} points; median {s['median_delay_to_shot_s']:.1f} s to the shot;"
            f" {_pct(s['restricted_area_share_of_shots'])} of those shots in the restricted area (n={s['offensive_rebounds']})",
        ]
    if "second_chance" in f:
        s = f["second_chance"]
        lines += [
            f"   points per possession {s['points_per_possession']:.3f}; after a defensive rebound"
            f" {s['points_per_possession_after_defensive_rebound']:.3f} (n={s['possessions']})",
        ]
    t = f["potential"]
    lines += [
        f"P. Per team and game: {t['misses_per_team_game']:.1f} misses; won {t['per_team_game']['won']:.1f},"
        f" lost contested {t['per_team_game']['lost_contested']:.1f}, lost with no attacker within {t['radius_m']:.0f} m"
        f" {t['per_team_game']['lost_uncontested']:.1f}, out of play {t['per_team_game']['lost_out_of_play']:.1f}",
    ]
    h = f["helpers"]
    lines += [
        "H. Teammates of the shooter in the shot type's zone when the ball arrives",
        f"   +{h['pp_per_helper']:.1f} pp per teammate {_ci(h['pp_per_helper_ci'], 1, 1)}, shot type held fixed,"
        f" positive in {h['stable_games'][0]}/{h['stable_games'][1]}; overall "
        + ", ".join(f"{r['label']}: {_pct(r['rate'])} (n={r['shots']})" for r in h["rates"]),
    ]
    lines += [
        f"   {c['label']:<5} zone {c['radius_m']:.0f} m (75% of rebounds within {c['rebound_p75_m']:.1f} m): "
        + ", ".join(f"{r['label']}: {_pct(r['rate'])} (n={r['shots']})" for r in c["rates"])
        + f"; {c['pp_per_helper']:+.1f} pp per teammate; shooter takes {_pct(c['shooter_share_of_offensive_rebounds'])} of OREBs"
        for c in h["by_class"]
    ]
    p = f["presence"]
    lines += [
        "C. Presence in the rebounding zone",
        f"   within {p['radius_m']:.0f} m of the rim: attackers {p['attackers_at_release']:.2f} at release, {p['attackers_at_rim']:.2f} at the rim;"
        f" defenders {p['defenders_at_release']:.2f} and {p['defenders_at_rim']:.2f}",
        "   attackers in the zone at the rim: " + ", ".join(f"{r['label']}: {_pct(r['share'])}" for r in p["attacker_distribution"]),
        f"   the defense outnumbers the attack in the zone on {_pct(p['outnumbered_share'])} {_ci(p['outnumbered_share_ci'], 100, 1, '%')} of misses",
        "   OREB rate by attackers relative to defenders: "
        + ", ".join(f"{r['label']}: {_pct(r['rate'])} (n={r['shots']})" for r in p["by_balance"]),
        f"   adjusted odds ratio per body of balance {p['odds_ratio_per_body_of_balance']:.2f} {_ci(p['odds_ratio_ci'])},"
        f" positive in {p['stable_games'][0]}/{p['stable_games'][1]}",
    ]
    k = f["quick_strike"]
    lines += [
        f"D. The transition basket after a defensive rebound (chances SkillCorner tags as transition, first shot at a median"
        f" {k['tag_shot_delay_median_s']:.1f} s, 90% within {k['tag_shot_delay_p90_s']:.1f} s; n={k['defensive_rebounds']})"
    ]
    for title, key in (("crashers", "by_crashers"), (f"attackers back beyond {k['back_depth_m']:.2f} m", "by_attackers_back")):
        lines += [
            f"   {r['label']} {title}: transition {_pct(r['opponent_transition_rate'])}, quick shot {_pct(r['quick_shot_rate'])},"
            f" quick score {_pct(r['quick_score_rate'])}, quick points {r['quick_points']:.2f} (n={r['shots']})"
            for r in k[key]
        ]
    lines += [
        f"   quick score per extra crasher, attackers back held fixed: {k['quick_score_pp_per_crasher']:+.1f} pp"
        f" {_ci(k['quick_score_pp_per_crasher_ci'], 1, 1)}",
        f"   quick score per extra attacker back, crashers held fixed: {k['quick_score_pp_per_attacker_back']:+.1f} pp"
        f" {_ci(k['quick_score_pp_per_attacker_back_ci'], 1, 1)}, negative in"
        f" {k['attacker_back_stable_games'][0]}/{k['attacker_back_stable_games'][1]}",
        "   crashers x back, quick score: "
        + "; ".join(f"{g['crashers']} crash/{g['back']} back {_pct(g['quick_score_rate'])} (n={g['shots']})" for g in k["grid"]),
        "   attackers back minus defenders already back: "
        + ", ".join(f"{r['label']}: {_pct(r['quick_score_rate'])} (n={r['shots']})" for r in k["by_surplus_over_defenders_back"]),
        "   one attacker back, who: " + ", ".join(f"{r['label']}: {_pct(r['quick_score_rate'])} (n={r['shots']})" for r in k["one_back_by_who"]),
        "   deepest attacker: " + ", ".join(f"{r['label']}: {_pct(r['quick_score_rate'])} (n={r['shots']})" for r in k["by_deepest_attacker"]),
    ]
    u = f["uncontested"]
    lines += [
        "E. Rebounds nobody contested",
        f"   defensive rebounds with no attacker within {u['radius_m']:.0f} m of the rebounder {_pct(u['uncontested_defensive_share'])}"
        f" {_ci(u['uncontested_defensive_ci'], 100, 1, '%')} (n={u['defensive_rebounds']});"
        f" offensive rebounds with no defender that near {_pct(u['uncontested_offensive_share'])} (n={u['offensive_rebounds']})",
        f"   attackers closing under 0.5 m on the rim during the flight {_pct(u['attackers_closing_under_half_metre'])},"
        f" over 1 m {_pct(u['attackers_closing_over_one_metre'])}",
        f"   non-shooting attackers {u['in_range_band_m'][0]:.0f}-{u['in_range_band_m'][1]:.0f} m from the rim at release:"
        f" {u['in_range_attackers_per_miss']:.2f} per miss, {_pct(u['in_range_reached_zone'])} reach the zone",
        "   uncontested by shot type: " + ", ".join(f"{r['label']}: {_pct(r['share'])} (n={r['shots']})" for r in u["by_shot_class"]),
        "   uncontested by rebound distance from the rim: " + ", ".join(f"{r['label']}: {_pct(r['share'])} (n={r['shots']})" for r in u["by_rebound_length"]),
    ]
    return lines


def render(report: dict) -> str:
    f = {item["id"]: item for item in report["findings"]}
    scope = report["scope"]
    lines = [f"Scope: {scope['missed_field_goals']} missed field goals, {scope['games']} games. Intervals: {scope['interval']}.", ""]

    lines += _render_importance({item["id"]: item for item in report["importance"]})

    v = f["value"]
    lines += [
        "",
        "HOW IT IS WON",
        "1. Value of the offensive rebound",
        f"   OREB rate {_pct(v['offensive_rebound_rate'])} {_ci(v['offensive_rebound_rate_ci'], 100, 1, '%')}",
        f"   points after OREB {v['points_after_offensive_rebound']:.2f}, then the opponent's next possession"
        f" {v['opponent_points_after_extra_possession']:.2f}; opponent points after DREB {v['points_after_defensive_rebound']:.2f}",
        f"   value of an OREB, net of the opponent's next possession in both cases, {v['value_points']:.2f} {_ci(v['value_ci'])},"
        f" positive in {v['value_stable_games'][0]}/{v['value_stable_games'][1]}; misses per team-game {v['misses_per_team_game']:.1f};"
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
        f"   long rebounds won by the offense {_pct(ln['long_offensive_rate'])} (n={ln['long_shots']})",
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
    parser.add_argument(
        "--output",
        type=Path,
        help="Also write the report as JSON, e.g. backend/insights.json, which the app's evidence screen reads.",
    )
    args = parser.parse_args()
    data_root = default_data_root(PROJECT_ROOT)
    shots, players = load_rebound_events(data_root, min_quality=args.min_quality)
    chances, team_games = load_game_context(data_root)
    report = all_findings(shots, players, chances, team_games)
    if args.output:
        args.output.write_text(json.dumps(report, indent=1, default=float) + "\n", encoding="utf-8", newline="\n")
    print(json.dumps(report, indent=2, default=float) if args.json else render(report))


if __name__ == "__main__":
    main()
