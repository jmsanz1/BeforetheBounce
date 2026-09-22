"""Interactive landing-zone view for Before the Bounce."""

from __future__ import annotations

import sys
from pathlib import Path

import pandas as pd
import streamlit as st

PROJECT_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PROJECT_ROOT / "src"))

from beforethebounce.data import (  # noqa: E402
    build_choice_dataset,
    default_data_root,
    load_pre_shot_tracking_windows,
    shot_catalog,
)
from beforethebounce.landing import (  # noqa: E402
    assign_attacker_zones,
    estimate_landing_surface,
    project_defender_positions,
)
from beforethebounce.simulation import rebound_simulation_html  # noqa: E402
from beforethebounce.viz import landing_assignment_chart  # noqa: E402

st.set_page_config(
    page_title="Before the Bounce",
    page_icon=":material/sports_basketball:",
    layout="wide",
)


@st.cache_data(show_spinner=False)
def load_choices(data_root: str) -> pd.DataFrame:
    return build_choice_dataset(data_root)


@st.cache_data(show_spinner=False, max_entries=10)
def load_tracking_windows(data_root: str, game_id: int, shot_frames: tuple[int, ...]) -> pd.DataFrame:
    return load_pre_shot_tracking_windows(data_root, game_id, shot_frames)


st.markdown(
    """
    <style>
    .stApp { background: radial-gradient(circle at 70% 0%, #151a22 0%, #090b0f 42%, #07090c 100%); }
    [data-testid="stHeader"] { background: transparent; }
    [data-testid="stSidebar"] { border-right: 1px solid #252b34; }
    [data-testid="stMetric"] { background:#11151b; border:1px solid #272e38; border-radius:12px; padding:15px 17px; }
    [data-testid="stMetricLabel"] { color:#8d97a4; text-transform:uppercase; letter-spacing:.08em; }
    [data-testid="stMetricValue"] { color:#f6f7f9; }
    .hero-kicker { color:#ff7847; font-size:.72rem; font-weight:800; letter-spacing:.17em; }
    .hero-title { color:#f6f7f9; font-size:2.35rem; line-height:1.05; font-weight:800; margin:.2rem 0 .45rem; }
    .hero-copy { color:#9aa3af; max-width:800px; font-size:1rem; }
    div[data-testid="stVerticalBlockBorderWrapper"] { background:rgba(15,18,24,.78); border-color:#282f39; }
    </style>
    <div class="hero-kicker">PYSPORT ANALYTICS CUP · REBOUND DECISION LAB</div>
    <div class="hero-title">Before the Bounce</div>
    <div class="hero-copy">Del tracking real a la decisión: anticipamos dónde caerá el balón y qué rutas ofensivas sobreviven al cierre defensivo.</div>
    """,
    unsafe_allow_html=True,
)

with st.sidebar:
    st.header("Datos", icon=":material/database:")
    data_root = st.text_input(
        "Carpeta de datos de SkillCorner",
        value=str(default_data_root(PROJECT_ROOT)),
        help="La ruta debe terminar en opendata-basketball/data.",
    )

data_slot = st.container()
try:
    with data_slot.skeleton(height=150):
        choices = load_choices(data_root)
except (FileNotFoundError, ValueError) as exc:
    st.error(str(exc), icon=":material/error:")
    st.stop()

catalog = shot_catalog(choices)
with st.sidebar:
    st.header("Tiro", icon=":material/tune:")
    shot_scope = st.segmented_control(
        "Tiros analizados",
        options=["Triples", "Todos"],
        default="Triples",
    )
    filtered_catalog = catalog[catalog["three"] == 1] if shot_scope == "Triples" else catalog
    game_id = st.selectbox(
        "Partido",
        sorted(filtered_catalog["game_id"].unique()),
        format_func=lambda value: f"Partido {value}",
    )
    game_catalog = filtered_catalog[filtered_catalog["game_id"] == game_id]
    shot_label = st.selectbox("Lanzamiento", game_catalog["label"].tolist())
    crashers = st.slider(
        "Jugadores que cargan el rebote",
        min_value=1,
        max_value=4,
        value=2,
        help="El resto mantiene su posición para conservar balance y espaciado.",
    )

shot_id = str(game_catalog.loc[game_catalog["label"] == shot_label, "shot_id"].iloc[0])
choice_set = choices[choices["shot_id"] == shot_id].copy()
game_shot_frames = tuple(sorted(choices.loc[choices["game_id"] == game_id, "frame"].astype(int).unique()))
with st.spinner("Cargando los segundos previos de tracking real…"):
    game_tracking = load_tracking_windows(data_root, int(game_id), game_shot_frames)
shot_tracking = game_tracking[game_tracking["shot_frame"] == int(choice_set["frame"].iloc[0])].copy()
surface, effective_samples, available_time_s = estimate_landing_surface(choices, shot_id)
recommendations = assign_attacker_zones(choice_set, surface, available_time_s, crashers=crashers)
defender_positions = project_defender_positions(choice_set, recommendations, surface)
likely_mass = float(surface.loc[surface["likely"], "mass"].sum())
active_recommendations = recommendations[recommendations["active"]]

with st.container(horizontal=True):
    st.metric("Tiros similares efectivos", effective_samples, border=True)
    st.metric("Tiempo estimado al rebote", f"{available_time_s:.2f} s", border=True)
    st.metric("Van al rebote", f"{len(active_recommendations)} de 5", border=True)
    st.metric("Quedan en balance", f"{5 - crashers} de 5", border=True)

if crashers == 4:
    st.warning(
        "Con cuatro jugadores cargando sólo queda un atacante para proteger la transición.",
        icon=":material/warning:",
    )

with st.container(border=True):
    st.altair_chart(
        landing_assignment_chart(choice_set, surface, recommendations, defender_positions),
        width="stretch",
    )

st.caption(
    "Naranja = área que concentra aproximadamente el 80 % de la caída estimada · "
    "círculos de color = zonas de preparación para el rebote · círculos grises = jugadores de balance · "
    "cuadrados azules = cierre defensivo antes del rebote · líneas azules discontinuas = movimiento defensivo · "
    "trazo verde = salida posterior cuando el rebote está controlado"
)

with st.container(border=True):
    st.subheader("Simulación probabilística", icon=":material/play_circle:")
    st.caption(
        "La secuencia empieza con 3,2 segundos de tracking real, se congela en el lanzamiento para mostrar las "
        "rutas recomendadas y continúa con una caída y un ganador probabilísticos."
    )
    st.iframe(
        rebound_simulation_html(
            shot_tracking,
            surface,
            recommendations,
            defender_positions,
            available_time_s,
        ),
        height=625,
    )

with st.container(border=True):
    st.subheader("Asignación de zonas", icon=":material/route:")
    table = recommendations[
        [
            "player",
            "role",
            "defender",
            "shooter",
            "active",
            "distance_m",
            "max_reach_m",
            "contact_cost_m",
            "effective_reach_m",
            "nearest_defender_m",
            "zone_coverage",
        ]
    ].copy()
    table = table.sort_values(["active", "distance_m"], ascending=[False, False]).drop(columns="active")
    st.dataframe(
        table,
        hide_index=True,
        column_config={
            "player": st.column_config.TextColumn("Jugador", pinned=True),
            "role": st.column_config.TextColumn("Función"),
            "defender": st.column_config.TextColumn("Defensor"),
            "shooter": st.column_config.CheckboxColumn("Tirador"),
            "distance_m": st.column_config.NumberColumn("Debe desplazarse", format="%.1f m"),
            "max_reach_m": st.column_config.NumberColumn("Alcance sin oposición", format="%.1f m"),
            "contact_cost_m": st.column_config.NumberColumn("Fricción defensiva", format="%.1f m"),
            "effective_reach_m": st.column_config.NumberColumn("Alcance efectivo", format="%.1f m"),
            "nearest_defender_m": st.column_config.NumberColumn("Espacio defensivo", format="%.1f m"),
            "zone_coverage": st.column_config.NumberColumn("Cobertura de caída", format="percent"),
        },
    )

st.caption(
    "El tiro seleccionado se excluye de su propia estimación. Las zonas de preparación pueden quedar fuera "
    "del área naranja: se valoran por cuánta caída probable permiten cubrir a su alrededor. Los jugadores que "
    "cargan se eligen por proximidad y por el tiempo que necesita la defensa para cerrar la zona. Cada defensor "
    "busca la posición interior con el mínimo movimiento posible; los defensores de los cargadores interceptan su "
    "recorrido. La salida verde comienza en la posición de cierre y representa una segunda fase, cuando un compañero "
    "ya está controlando o a punto de controlar el rebote. "
    "Los círculos se optimizan conjuntamente para cubrir zonas distintas y se separan más al añadir cargadores. "
    "El tiempo disponible usa el percentil 25 de tiros históricos similares; si un máximo queda fuera del alcance, "
    "el círculo se acerca al jugador hasta una posición físicamente alcanzable. El alcance sin oposición es "
    "ligeramente más optimista, pero se reduce cuando el defensor asignado o una ayuda pueden llegar a la "
    "trayectoria y provocar contacto; el optimizador también prefiere rutas menos congestionadas. "
    "En tiros exteriores, el tirador no se envía al rebote."
)
