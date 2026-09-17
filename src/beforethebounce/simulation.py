"""Browser-native Monte Carlo rebound animation for the Streamlit demo."""

from __future__ import annotations

import json

import pandas as pd


def rebound_simulation_html(
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
) -> str:
    """Return a self-contained Canvas animation with instant replay."""
    shooter = recommendations.loc[recommendations["shooter"]].iloc[0]
    payload = {
        "surface": [
            [round(float(row.x_m), 3), round(float(row.y_m), 3), float(row.mass),
             round(float(row.relative_probability), 4), bool(row.likely)]
            for row in surface.itertuples()
        ],
        "attackers": [
            {
                "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
                "active": bool(row.active),
                "friction": 0.0 if pd.isna(row.contact_cost_m) else float(row.contact_cost_m),
                "colour": str(row.colour),
            }
            for row in recommendations.itertuples()
        ],
        "defenders": [
            {
                "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
            }
            for row in defender_positions.itertuples()
        ],
        "shotStart": [float(shooter["x_current"]), float(shooter["y_current"])],
    }
    payload_json = json.dumps(payload, ensure_ascii=True, separators=(",", ":"))
    payload_json = payload_json.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
    return _HTML.replace("__PAYLOAD__", payload_json)


_HTML = r"""
<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: transparent; font-family: Inter, ui-sans-serif, system-ui, sans-serif; color: #18212b; }
  .simulation { width: min(760px, 100%); margin: 0 auto; }
  .stage { overflow: hidden; border: 1px solid #dde2e7; border-radius: 12px; background: #fff; box-shadow: 0 1px 3px rgba(24,33,43,.08); }
  canvas { display: block; width: 100%; height: auto; aspect-ratio: 1000 / 660; }
  .controls { display: flex; align-items: center; gap: 12px; margin-top: 10px; }
  button { border: 0; border-radius: 8px; padding: 9px 15px; background: #ff4b4b; color: #fff; font: 600 14px/1.2 inherit; cursor: pointer; }
  button:hover { background: #e63f3f; }
  button:disabled { opacity: .58; cursor: default; }
  #status { color: #5d6772; font-size: 13px; }
</style>
</head>
<body>
<div class="simulation">
  <div class="stage"><canvas id="court" width="1000" height="660" aria-label="Simulación del rebote"></canvas></div>
  <div class="controls">
    <button id="play" type="button">▶ Nuevo escenario</button>
    <span id="status">Preparando simulación…</span>
  </div>
</div>
<script>
const data = __PAYLOAD__;
const canvas = document.getElementById("court");
const ctx = canvas.getContext("2d");
const playButton = document.getElementById("play");
const status = document.getElementById("status");
const W = canvas.width, H = canvas.height, margin = 42;
const xMin = -14.8, xMax = 0.5, yMin = -8.0, yMax = 8.0, hoopX = -41.75 * 0.3048;
const px = x => margin + (x - xMin) / (xMax - xMin) * (W - 2 * margin);
const py = y => H - margin - (y - yMin) / (yMax - yMin) * (H - 2 * margin);
const smooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const surname = name => name.trim().split(/\s+/).pop();

const background = document.createElement("canvas");
background.width = W; background.height = H;
const bg = background.getContext("2d");
function courtPath(context) {
  context.fillStyle = "#f7f1e7"; context.fillRect(0, 0, W, H);
  context.strokeStyle = "#98a0a8"; context.lineWidth = 2;
  context.strokeRect(px(-14.325), py(7.62), px(0) - px(-14.325), py(-7.62) - py(7.62));
  context.strokeRect(px(-14.325), py(2.45), px(-8.525) - px(-14.325), py(-2.45) - py(2.45));
  context.beginPath();
  for (let i = 0; i <= 80; i++) {
    const angle = -Math.PI / 2 + i * Math.PI / 80;
    const point = [hoopX + 6.75 * Math.cos(angle), 6.75 * Math.sin(angle)];
    if (i === 0) context.moveTo(px(point[0]), py(point[1])); else context.lineTo(px(point[0]), py(point[1]));
  }
  context.stroke();
  context.beginPath(); context.arc(px(hoopX), py(0), 14, 0, 2 * Math.PI);
  context.strokeStyle = "#d8782d"; context.lineWidth = 4; context.stroke();
}
courtPath(bg);
for (const cell of data.surface) {
  if (!cell[4]) continue;
  bg.beginPath(); bg.arc(px(cell[0]), py(cell[1]), 10, 0, 2 * Math.PI);
  bg.fillStyle = `rgba(239,126,36,${0.035 + 0.18 * cell[3]})`; bg.fill();
}

let cumulative = 0;
const cdf = data.surface.map(cell => { cumulative += cell[2]; return cumulative; });
function sampleLanding() {
  const draw = Math.random() * cumulative;
  let low = 0, high = cdf.length - 1;
  while (low < high) { const middle = (low + high) >> 1; if (cdf[middle] < draw) low = middle + 1; else high = middle; }
  const cell = data.surface[low];
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(Math.random(), 1e-9))) * Math.cos(2 * Math.PI * Math.random());
  return [cell[0] + 0.18 * normal(), cell[1] + 0.18 * normal()];
}
function gumbel() { const u = Math.min(.999999, Math.max(.000001, Math.random())); return -Math.log(-Math.log(u)); }
function newScenario() {
  const landing = sampleLanding();
  const candidates = [];
  data.attackers.forEach((player, index) => candidates.push({
    team: "Ataque", index, name: player.name,
    score: -distance(player.end, landing) / .82 - .40 * player.friction + (player.active ? .10 : -.25) + .48 * gumbel()
  }));
  data.defenders.forEach((player, index) => candidates.push({
    team: "Defensa", index, name: player.name,
    score: -distance(player.end, landing) / .82 + .32 + .48 * gumbel()
  }));
  return { landing, winner: candidates.reduce((best, item) => item.score > best.score ? item : best) };
}
function ballPosition(landing, progress) {
  if (progress <= .58) {
    const t = progress / .58, start = data.shotStart, control = [(start[0] + hoopX) / 2, start[1] / 2 + .45];
    return [(1-t)*(1-t)*start[0] + 2*(1-t)*t*control[0] + t*t*hoopX,
            (1-t)*(1-t)*start[1] + 2*(1-t)*t*control[1]];
  }
  return mix([hoopX, 0], landing, smooth((progress - .58) / .42));
}
function drawPlayer(position, name, colour, square, labelBelow) {
  const x = px(position[0]), y = py(position[1]);
  ctx.beginPath();
  if (square) ctx.rect(x - 10, y - 10, 20, 20); else ctx.arc(x, y, 11, 0, 2 * Math.PI);
  ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = "white"; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = square ? "#234e70" : "#222b33"; ctx.font = "600 12px Inter, sans-serif"; ctx.textAlign = "center";
  ctx.fillText(surname(name), x, y + (labelBelow ? 29 : -18));
}
function draw(scenario, progress) {
  ctx.clearRect(0, 0, W, H); ctx.drawImage(background, 0, 0);
  const movement = smooth(Math.min(progress / .88, 1));
  const attackPositions = data.attackers.map(p => mix(p.start, p.end, movement));
  const defensePositions = data.defenders.map(p => mix(p.start, p.end, movement));
  if (progress > .82) {
    const lunge = smooth((progress - .82) / .18), w = scenario.winner;
    if (w.team === "Ataque") attackPositions[w.index] = mix(attackPositions[w.index], scenario.landing, lunge);
    else defensePositions[w.index] = mix(defensePositions[w.index], scenario.landing, lunge);
  }
  data.attackers.forEach((p, i) => drawPlayer(attackPositions[i], p.name, p.active ? p.colour : "#8a929a", false, false));
  data.defenders.forEach((p, i) => drawPlayer(defensePositions[i], p.name, "#2e6f9e", true, true));
  const ball = ballPosition(scenario.landing, progress);
  ctx.beginPath(); ctx.arc(px(ball[0]), py(ball[1]), 9, 0, 2 * Math.PI); ctx.fillStyle = "#f28c28"; ctx.fill();
  ctx.strokeStyle = "#6b3a12"; ctx.lineWidth = 2; ctx.stroke();
  if (progress >= .82) {
    ctx.beginPath(); ctx.arc(px(scenario.landing[0]), py(scenario.landing[1]), 22, 0, 2 * Math.PI);
    ctx.strokeStyle = "#f28c28"; ctx.lineWidth = 4; ctx.stroke();
  }
  ctx.fillStyle = "#18212b"; ctx.font = "700 19px Inter, sans-serif"; ctx.textAlign = "left";
  ctx.fillText("Escenario probabilístico: tiro, cierre y rebote", 48, 34);
  if (progress >= .92) {
    const w = scenario.winner, label = `REBOTE ${w.team.toUpperCase()}: ${w.name}`;
    ctx.font = "700 17px Inter, sans-serif"; const width = ctx.measureText(label).width + 34;
    ctx.fillStyle = w.team === "Ataque" ? "#c44e36" : "#2e6f9e";
    ctx.beginPath(); ctx.roundRect((W-width)/2, 52, width, 42, 10); ctx.fill();
    ctx.fillStyle = "white"; ctx.textAlign = "center"; ctx.fillText(label, W/2, 79);
  }
}
let animationToken = 0;
function play() {
  const token = ++animationToken, scenario = newScenario(), started = performance.now();
  playButton.disabled = true; status.textContent = "Simulando…";
  function frame(now) {
    if (token !== animationToken) return;
    const progress = Math.min(1, (now - started) / 3800);
    draw(scenario, progress);
    if (progress < 1) requestAnimationFrame(frame);
    else { playButton.disabled = false; status.textContent = "Pulsa para generar otra caída y otro ganador"; }
  }
  requestAnimationFrame(frame);
}
playButton.addEventListener("click", play);
play();
</script>
</body>
</html>
"""
