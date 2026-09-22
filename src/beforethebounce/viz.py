"""Altair half-court charts shared by the Streamlit demo."""

from __future__ import annotations

import altair as alt
import numpy as np
import pandas as pd

from .data import HOOP_X_FT

HOOP_X_M = HOOP_X_FT * 0.3048


def _court_lines() -> pd.DataFrame:
    lines: list[dict] = []

    def add(segment: str, points: list[tuple[float, float]]) -> None:
        for order, (x_m, y_m) in enumerate(points):
            lines.append({"segment": segment, "order": order, "x_m": x_m, "y_m": y_m})

    add("outline", [(-14.325, -7.62), (0, -7.62), (0, 7.62), (-14.325, 7.62), (-14.325, -7.62)])
    add("paint", [(-14.325, -2.45), (-8.525, -2.45), (-8.525, 2.45), (-14.325, 2.45)])
    arc = np.linspace(-np.pi / 2, np.pi / 2, 80)
    add("three", [(HOOP_X_M + 6.75 * np.cos(value), 6.75 * np.sin(value)) for value in arc])
    hoop = np.linspace(0, 2 * np.pi, 36)
    add("hoop", [(HOOP_X_M + 0.225 * np.cos(value), 0.225 * np.sin(value)) for value in hoop])
    return pd.DataFrame(lines)


def court_chart(state: pd.DataFrame, title: str, moves: pd.DataFrame | None = None) -> alt.LayerChart:
    players = state[state["player_id"].notna()].copy()
    players["role"] = np.select(
        [players["shooter"] == 1, players["offense"] == 1],
        ["Tirador", "Ataque"],
        default="Defensa",
    )
    players["surname"] = players["player"].str.split().str[-1]
    players["probability_pct"] = 100 * players.get("probability", 0.0)

    court = alt.Chart(_court_lines()).mark_line(color="#9EA4AA", strokeWidth=1.5).encode(
        x=alt.X("x_m:Q", scale=alt.Scale(domain=[-14.8, 0.5]), axis=None),
        y=alt.Y("y_m:Q", scale=alt.Scale(domain=[-8.0, 8.0]), axis=None),
        detail="segment:N",
        order="order:Q",
    ).properties(title=title, width="container", height=520)

    points = (
        alt.Chart(players)
        .mark_point(filled=True, size=330, stroke="#FFFFFF", strokeWidth=1.5)
        .encode(
            x=alt.X("x_m:Q", scale=alt.Scale(domain=[-14.8, 0.5]), axis=None),
            y=alt.Y("y_m:Q", scale=alt.Scale(domain=[-8.0, 8.0]), axis=None),
            color=alt.Color(
                "role:N",
                scale=alt.Scale(domain=["Tirador", "Ataque", "Defensa"], range=["#F3A712", "#E4572E", "#2E6F9E"]),
                legend=alt.Legend(orient="bottom", title=None),
            ),
            shape=alt.Shape(
                "role:N",
                scale=alt.Scale(domain=["Tirador", "Ataque", "Defensa"], range=["diamond", "circle", "cross"]),
                legend=None,
            ),
            tooltip=[
                alt.Tooltip("player:N", title="Jugador"),
                alt.Tooltip("role:N", title="Rol"),
                alt.Tooltip("distance_to_hoop_m:Q", title="Distancia al aro", format=".2f"),
                alt.Tooltip("probability_pct:Q", title="P(rebote)", format=".1f"),
            ],
        )
    )
    labels = (
        alt.Chart(players)
        .mark_text(dy=18, fontSize=11, color="#18212B")
        .encode(x="x_m:Q", y="y_m:Q", text="surname:N")
    )
    chart: alt.LayerChart = (court + points + labels).resolve_scale(color="independent", shape="independent")

    if moves is not None and not moves.empty:
        move_lookup = moves.set_index("player")
        arrows = players[players["player"].isin(move_lookup.index)].copy()
        arrows["x_observed"] = [row["x_m"] - move_lookup.loc[row["player"], "dx_m"] for _, row in arrows.iterrows()]
        arrows["y_observed"] = [row["y_m"] - move_lookup.loc[row["player"], "dy_m"] for _, row in arrows.iterrows()]
        arrows = arrows[np.hypot(arrows["x_m"] - arrows["x_observed"], arrows["y_m"] - arrows["y_observed"]) > 0.01]
        movement = (
            alt.Chart(arrows)
            .mark_rule(color="#6F42C1", strokeWidth=3, opacity=0.75)
            .encode(x="x_observed:Q", y="y_observed:Q", x2="x_m:Q", y2="y_m:Q")
        )
        chart = movement + chart

    return chart.configure_view(stroke=None).configure_title(anchor="start", fontSize=16, color="#18212B")


def landing_assignment_chart(
    choice_set: pd.DataFrame,
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
) -> alt.LayerChart:
    """Draw landing probability and projected attacker/defender movement."""
    recommendations = recommendations.copy()
    defender_positions = defender_positions.copy()
    recommendations["short_name"] = recommendations["player"].str.split().str[-1]
    defender_positions["short_name"] = defender_positions["player"].str.split().str[-1]
    transition = defender_positions[defender_positions["transition_ready"]].copy()
    likely = surface[surface["likely"]].copy()
    step = float(np.diff(np.sort(surface["x_m"].unique())).min())
    likely["x0"] = likely["x_m"] - step / 2
    likely["x1"] = likely["x_m"] + step / 2
    likely["y0"] = likely["y_m"] - step / 2
    likely["y1"] = likely["y_m"] + step / 2

    x_scale = alt.Scale(domain=[-14.8, 0.5])
    y_scale = alt.Scale(domain=[-8.0, 8.0])
    heatmap = (
        alt.Chart(likely)
        .mark_rect(opacity=0.54)
        .encode(
            x=alt.X("x0:Q", scale=x_scale, axis=None),
            x2="x1:Q",
            y=alt.Y("y0:Q", scale=y_scale, axis=None),
            y2="y1:Q",
            color=alt.Color(
                "relative_probability:Q",
                title="Caída relativa",
                scale=alt.Scale(scheme="oranges", domain=[0, 1]),
                legend=alt.Legend(orient="bottom", format=".0%"),
            ),
            tooltip=alt.Tooltip("relative_probability:Q", title="Probabilidad relativa", format=".0%"),
        )
    )
    court = (
        alt.Chart(_court_lines())
        .mark_line(color="#596270", strokeWidth=1.5)
        .encode(
            x=alt.X("x_m:Q", scale=x_scale, axis=None),
            y=alt.Y("y_m:Q", scale=y_scale, axis=None),
            detail="segment:N",
            order="order:Q",
        )
    )
    defender_paths = (
        alt.Chart(defender_positions)
        .mark_rule(color="#4EA1F3", strokeWidth=2, strokeDash=[6, 5], opacity=0.78)
        .encode(
            x=alt.X("x_current:Q", scale=x_scale),
            y=alt.Y("y_current:Q", scale=y_scale),
            x2="x_target:Q",
            y2="y_target:Q",
            tooltip=["player:N", "role:N", "matchup:N"],
        )
    )
    defender_current = (
        alt.Chart(defender_positions)
        .mark_point(filled=False, shape="square", size=190, stroke="#4EA1F3", strokeWidth=2, opacity=0.55)
        .encode(
            x=alt.X("x_current:Q", scale=x_scale),
            y=alt.Y("y_current:Q", scale=y_scale),
            tooltip=["player:N"],
        )
    )
    defender_targets = (
        alt.Chart(defender_positions)
        .mark_point(filled=True, shape="square", size=280, color="#327FCA", stroke="#EAF3FC", strokeWidth=1.5)
        .encode(
            x=alt.X("x_target:Q", scale=x_scale),
            y=alt.Y("y_target:Q", scale=y_scale),
            tooltip=["player:N", "role:N", "matchup:N"],
        )
    )
    transition_paths = (
        alt.Chart(transition)
        .mark_rule(color="#20A39E", strokeWidth=2.5, strokeDash=[2, 5], opacity=0.85)
        .encode(
            x=alt.X("x_target:Q", scale=x_scale),
            y=alt.Y("y_target:Q", scale=y_scale),
            x2="x_transition:Q",
            y2="y_transition:Q",
            tooltip=["player:N", "role:N"],
        )
    )
    transition_targets = (
        alt.Chart(transition)
        .mark_point(filled=True, shape="triangle-right", size=180, color="#20A39E")
        .encode(
            x=alt.X("x_transition:Q", scale=x_scale),
            y=alt.Y("y_transition:Q", scale=y_scale),
            tooltip=["player:N", "role:N"],
        )
    )
    defender_names = (
        alt.Chart(defender_positions)
        .mark_text(dy=-15, fontSize=10, color="#73B9F5")
        .encode(x="x_target:Q", y="y_target:Q", text="short_name:N")
    )
    crashers = recommendations[recommendations["active"]].copy()
    balance = recommendations[~recommendations["active"]].copy()
    paths = (
        alt.Chart(crashers)
        .mark_rule(strokeWidth=2.5, opacity=0.85)
        .encode(
            x=alt.X("x_current:Q", scale=x_scale),
            y=alt.Y("y_current:Q", scale=y_scale),
            x2="x_target:Q",
            y2="y_target:Q",
            color=alt.Color("colour:N", scale=None, legend=None),
            tooltip=["player:N", alt.Tooltip("distance_m:Q", title="Desplazamiento", format=".1f")],
        )
    )
    target_areas = (
        alt.Chart(crashers)
        .mark_point(filled=True, shape="circle", size=2400, opacity=0.20, strokeWidth=4)
        .encode(
            x=alt.X("x_target:Q", scale=x_scale),
            y=alt.Y("y_target:Q", scale=y_scale),
            color=alt.Color("colour:N", scale=None, legend=None),
            tooltip=[
                "player:N",
                alt.Tooltip("zone_coverage:Q", title="Cobertura relativa", format=".0%"),
            ],
        )
    )
    balance_areas = (
        alt.Chart(balance)
        .mark_point(filled=True, shape="circle", size=1250, opacity=0.10, stroke="#6C757D", strokeWidth=3)
        .encode(
            x=alt.X("x_target:Q", scale=x_scale),
            y=alt.Y("y_target:Q", scale=y_scale),
            tooltip=["player:N", "role:N"],
        )
    )
    current = (
        alt.Chart(recommendations)
        .mark_point(filled=True, size=280, stroke="#FFFFFF", strokeWidth=1.5)
        .encode(
            x=alt.X("x_current:Q", scale=x_scale),
            y=alt.Y("y_current:Q", scale=y_scale),
            color=alt.Color("colour:N", scale=None, legend=None),
            shape=alt.Shape(
                "shooter:N",
                scale=alt.Scale(domain=[False, True], range=["circle", "diamond"]),
                legend=None,
            ),
            tooltip=["player:N", "role:N", alt.Tooltip("distance_m:Q", title="Desplazamiento", format=".1f")],
        )
    )
    names = (
        alt.Chart(recommendations)
        .mark_text(dy=17, fontSize=11, fontWeight="bold")
        .encode(x="x_current:Q", y="y_current:Q", text="short_name:N", color=alt.Color("colour:N", scale=None))
    )
    distances = (
        alt.Chart(crashers)
        .mark_text(fontSize=11, fontWeight="bold", color="#F7F8FA", stroke="#0F1218", strokeWidth=4)
        .encode(x="x_mid:Q", y="y_mid:Q", text="distance_label:N")
    )
    distance_foreground = (
        alt.Chart(crashers)
        .mark_text(fontSize=11, fontWeight="bold", color="#F7F8FA")
        .encode(x="x_mid:Q", y="y_mid:Q", text="distance_label:N")
    )
    return (
        (
            heatmap
            + court
            + defender_paths
            + paths
            + target_areas
            + balance_areas
            + defender_current
            + defender_targets
            + transition_paths
            + transition_targets
            + current
            + names
            + defender_names
            + distances
            + distance_foreground
        )
        .properties(width="container", height=650, title="Caída probable y estructura ofensiva recomendada")
        .configure(background="#0F1218")
        .configure_view(stroke=None, fill="#0F1218")
        .configure_title(anchor="start", fontSize=18, color="#F4F6F8")
        .configure_legend(labelColor="#AAB2BD", titleColor="#DDE2E8")
    )
