"""Two lines of plain language explaining a recommended plan.

The first line is the instruction: who attacks the rebound, roughly where, who
gets back, and what it is worth. The second line is the binding reason, the one
constraint or margin that decided the plan rather than a list of everything
considered. Both are built from the plan the model already produced, so the
text cannot drift from the numbers on screen.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .landing import HOOP_X_M, ROLE_BALANCE, ROLE_REBOUND, ROLE_TRANSITION

MIDDLE_WIDTH_M = 1.5


def _surname(name: str) -> str:
    parts = str(name).strip().split()
    return parts[-1] if parts else str(name)


def _join(names: list[str]) -> str:
    if not names:
        return ""
    if len(names) == 1:
        return names[0]
    return f"{', '.join(names[:-1])} and {names[-1]}"


def _percent(value: float) -> str:
    return f"{round(100 * float(value))}%"


SIDE_WIDTH_M = 1.0
COUNT_WORDS = {1: "", 2: "both", 3: "all three", 4: "all four", 5: "all five"}


def _side(y_m: float, shot_y_m: float) -> str:
    """Name the side of the floor the way a coach would, relative to the shot."""
    if abs(y_m) <= SIDE_WIDTH_M:
        return "middle"
    if shot_y_m * y_m > 0:
        return "shooting side"
    return "weak side"


def _placement(targets: list[tuple[float, float]], shot_y_m: float) -> str:
    """Describe where the plan actually sends the rebounders."""
    if not targets:
        return ""
    gaps = [float(np.hypot(x - HOOP_X_M, y)) for x, y in targets]
    # An average hides a plan that stages one player at the rim and another at
    # the arc, so a wide spread is reported as a range.
    distance = (
        f"about {float(np.mean(gaps)):.1f} m out"
        if max(gaps) - min(gaps) <= 1.0
        else f"{min(gaps):.1f} to {max(gaps):.1f} m out"
    )
    sides = {_side(y, shot_y_m) for _, y in targets}
    if len(sides) == 1:
        side = sides.pop()
        word = COUNT_WORDS.get(len(targets), "all")
        prefix = f"{word} " if word else ""
        if side == "middle":
            return f"{prefix}through the middle, {distance}".strip()
        return f"{prefix}on the {side}, {distance}".strip()
    if len(targets) == 2:
        return f"one either side of the rim, {distance}"
    return f"spread either side of the rim, {distance}"


def _candidate(detail: dict, count: int) -> dict | None:
    for item in detail.get("candidates", []):
        if int(item["rebounders"]) == count:
            return item
    return None


def _points(value: float) -> str:
    """Percentage points, pluralised, so the text never reads "1 points"."""
    rounded = round(100 * float(value))
    return f"{rounded} point" if rounded == 1 else f"{rounded} points"


def _action_line(recommendation: pd.DataFrame, detail: dict, shot_y_m: float) -> str:
    crashing = [row for row in recommendation.itertuples() if row.role == ROLE_REBOUND]
    rebounders = [_surname(row.player) for row in crashing]
    targets = [(float(row.x_target), float(row.y_target)) for row in crashing]
    back = [_surname(row.player) for row in recommendation.itertuples() if row.role == ROLE_TRANSITION]
    long = [_surname(row.player) for row in recommendation.itertuples() if row.role == ROLE_BALANCE]
    long_line = f" {_join(long)} {'takes' if len(long) == 1 else 'take'} the long rebound." if long else ""
    probability = _percent(detail.get("expectedOffensiveRebound", 0.0))
    if not rebounders:
        if back:
            return (
                f"Send nobody to the rebound: {_join(back)} protect the transition instead, "
                f"because crashing does not improve on holding here.{long_line}"
            )
        return "Hold release positions: there is nothing to gain by moving."
    cover = (
        f"{_join(back)} {'gets' if len(back) == 1 else 'get'} back."
        if back
        else "Nobody is left to protect the transition."
    )
    return (
        f"{_join(rebounders)} attack the rebound, {_placement(targets, shot_y_m)}.{long_line} "
        f"{cover} Modeled offensive rebound {probability}."
    )


def _reason_line(recommendation: pd.DataFrame, detail: dict) -> str:
    count = int(detail.get("selectedRebounders", 0))
    unattended = [_surname(name) for name in detail.get("unattendedRunners") or []]
    running = [_surname(name) for name in detail.get("runningDefenders") or []]
    cap = int(detail.get("maximumRebounders", 5))
    gap = float(detail.get("nearMaxGap", 0.01))
    plan_coverage = float(detail.get("planAttackCoverage", 0.0))
    hold_coverage = float(detail.get("holdAttackCoverage", 0.0))
    current = _candidate(detail, count)
    better = _candidate(detail, count + 1)
    gain = (
        float(better["expectedOffensiveRebound"]) - float(current["expectedOffensiveRebound"])
        if better and current
        else 0.0
    )

    if unattended:
        return (
            f"No plan within reach gets goal-side of {_join(unattended)}, so this one still leaves "
            f"that outlet open; everything else was chosen around it."
        )
    if better and better.get("unattendedRunners"):
        blocked = [_surname(name) for name in better["unattendedRunners"]]
        worth = f", worth {_points(gain)} of rebound probability," if gain > 0.005 else ""
        return (
            f"One more crasher{worth} would leave {_join(blocked)} running free, "
            f"so the plan stops at {count}."
        )
    if count >= cap and running:
        return (
            f"{_join(running)} {'is' if len(running) == 1 else 'are'} already positioned to run, "
            f"so at least that many players stay back and the crash is capped at {cap}."
        )
    if detail.get("evidenceCapApplied") and better:
        worth = f"add {_points(gain)} in the model" if gain > 0.005 else "score higher in the model"
        return (
            f"A larger crash would {worth}, but the ten games hold only six misses with four "
            f"attackers at the rim and none with five, too few to back it, so the automatic plan "
            f"stops at {count}. Pick it on the curve below to see it."
        )
    reachable = max((int(item["rebounders"]) for item in detail.get("candidates") or [] if item.get("reachesArea", True)), default=5)
    if better is None and count == reachable and reachable < cap:
        if count == 0:
            return "Nobody can reach the rebounding area from where they stood at release, so everyone protects the transition."
        return (
            f"Only {count} {'attacker' if count == 1 else 'attackers'} can reach the rebounding area, within "
            f"4.5 m of the rim, from where they stood at release; the rest protect the transition."
        )
    if gain > 0.005:
        return (
            f"One more would add {_points(gain)} of rebound probability, inside the "
            f"{_points(gap)} band that counts as a tie, so the extra body stays back to protect "
            f"the transition."
        )
    if detail.get("coverageDecidedPlan"):
        return (
            f"Expected rebound is level across these plans, so the one covering most of the likely "
            f"landing area wins: it reaches {_percent(plan_coverage)} of that area."
        )
    if count == 0:
        return (
            "No number of crashers beats holding on either rebound probability or spatial coverage, "
            "so the transition is worth more than the contest."
        )
    if plan_coverage > hold_coverage + 0.005:
        return (
            f"A further crasher adds nothing material, and this plan already covers "
            f"{_percent(plan_coverage)} of the likely landing area against "
            f"{_percent(hold_coverage)} standing still."
        )
    return (
        f"A further crasher adds nothing material. The plan wins on the rebound race rather than on "
        f"ground covered, reaching {_percent(plan_coverage)} of the likely landing area."
    )


def describe_plan(
    recommendation: pd.DataFrame,
    detail: dict,
    shot_y_m: float = 0.0,
) -> dict[str, str]:
    """Return the two explanation lines for a recommended plan."""
    if recommendation.empty or not detail:
        return {"action": "", "reason": ""}
    return {
        "action": _action_line(recommendation, detail, float(shot_y_m)),
        "reason": _reason_line(recommendation, detail),
    }
