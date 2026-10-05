"""Browser-native pre-shot and rebound animation payload for the web app."""

from __future__ import annotations

import json

import numpy as np
import pandas as pd

HOOP_X_M = -41.75 * 0.3048
RIM_HEIGHT_M = 10.0 * 0.3048


def _tracking_transform(
    tracking: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
) -> float:
    """Match raw and normalized coordinates at release, never at rebound/end."""
    if tracking.empty:
        return 1.0
    release = pd.concat(
        [
            recommendations[["player_id", "x_current", "y_current"]],
            defender_positions[["player_id", "x_current", "y_current"]],
        ],
        ignore_index=True,
    ).set_index("player_id")
    # Full replay windows include the subsequent transition. The final frame
    # may belong to the opposite half, and must never choose the release camera.
    # Prefer the closest sampled frame to release; ties use the earlier frame.
    candidates = tracking.dropna(subset=["x_m", "y_m"]).copy()
    candidates["release_gap"] = (candidates["frame"] - candidates["shot_frame"]).abs()
    at_release = candidates.sort_values(["release_gap", "frame"]).groupby("player_id").head(1).set_index("player_id")
    common = release.index.intersection(at_release.index)
    if not len(common):
        return 1.0
    target = release.loc[common, ["x_current", "y_current"]].to_numpy(dtype=float)
    observed = at_release.loc[common, ["x_m", "y_m"]].to_numpy(dtype=float)
    direct = float(np.linalg.norm(observed - target, axis=1).mean())
    rotated = float(np.linalg.norm(-observed - target, axis=1).mean())
    return -1.0 if rotated < direct else 1.0


def observed_rim_arrival_s(tracking: pd.DataFrame, orientation: float) -> float | None:
    """Return the observed closest approach to the rim during initial flight."""
    required = {"frame", "shot_frame", "ball_x_m", "ball_y_m", "ball_z_m"}
    if tracking.empty or not required <= set(tracking.columns):
        return None
    shot_frame = int(tracking["shot_frame"].iloc[0])
    ball = tracking.drop_duplicates("frame").copy()
    ball = ball[
        ball["frame"].between(shot_frame, shot_frame + 45)
        & ball[["ball_x_m", "ball_y_m", "ball_z_m"]].notna().all(axis=1)
    ]
    if ball.empty:
        return None
    distance = np.sqrt(
        (orientation * ball["ball_x_m"] - HOOP_X_M) ** 2
        + (orientation * ball["ball_y_m"]) ** 2
        + (ball["ball_z_m"] - RIM_HEIGHT_M) ** 2
    )
    closest = distance.idxmin()
    if float(distance.loc[closest]) > 1.25:
        return None
    return round((int(ball.loc[closest, "frame"]) - shot_frame) / 25.0, 3)


def rebound_simulation_html(
    tracking: pd.DataFrame,
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
    available_time_s: float,
) -> str:
    """Return a self-contained dark Canvas analysis room with instant replay."""
    payload = rebound_simulation_payload(
        tracking,
        surface,
        recommendations,
        defender_positions,
        available_time_s,
    )
    payload_json = json.dumps(payload, ensure_ascii=True, separators=(",", ":"))
    payload_json = payload_json.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
    return _HTML.replace("__PAYLOAD__", payload_json)


def rebound_simulation_payload(
    tracking: pd.DataFrame,
    surface: pd.DataFrame,
    recommendations: pd.DataFrame,
    defender_positions: pd.DataFrame,
    available_time_s: float,
) -> dict:
    """Return the compact, JSON-safe analysis payload used by every UI."""
    shooter = recommendations.loc[recommendations["shooter"]].iloc[0]
    shot_frame = int(tracking["shot_frame"].iloc[0]) if not tracking.empty else 0
    orientation = _tracking_transform(tracking, recommendations, defender_positions)
    rim_arrival = observed_rim_arrival_s(tracking, orientation)

    def player_track(player_id: int) -> list[list[float]]:
        if tracking.empty:
            return []
        player = tracking[tracking["player_id"] == player_id].sort_values("frame")
        return [
            [round((int(row.frame) - shot_frame) / 25.0, 3),
             round(orientation * float(row.x_m), 3), round(orientation * float(row.y_m), 3)]
            for row in player.itertuples()
        ]

    ball_track: list[list[float]] = []
    if not tracking.empty:
        ball = tracking.drop_duplicates("frame").sort_values("frame")
        ball = ball[ball["ball_x_m"].notna() & ball["ball_y_m"].notna()]
        ball_track = [
            [round((int(row.frame) - shot_frame) / 25.0, 3),
             round(orientation * float(row.ball_x_m), 3), round(orientation * float(row.ball_y_m), 3)]
            for row in ball.itertuples()
        ]

    return {
        "surface": [
            [round(float(row.x_m), 3), round(float(row.y_m), 3), float(row.mass),
             round(float(row.relative_probability), 4), bool(row.likely)]
            for row in surface.itertuples()
        ],
        "attackers": [
            {
                "id": int(row.player_id), "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
                "active": bool(row.active),
                "movementDelayS": float(getattr(row, "movement_delay_s", 0.0)),
                "friction": 0.0 if pd.isna(row.contact_cost_m) else float(row.contact_cost_m),
                "coverage": 0.0 if pd.isna(row.zone_coverage) else float(row.zone_coverage),
                "colour": str(row.colour), "track": player_track(int(row.player_id)),
            }
            for row in recommendations.itertuples()
        ],
        "defenders": [
            {
                "id": int(row.player_id), "name": str(row.player),
                "start": [float(row.x_current), float(row.y_current)],
                "end": [float(row.x_target), float(row.y_target)],
                "matchup": str(row.matchup),
                "role": str(row.role),
                "distance": float(row.distance_m),
                "track": player_track(int(row.player_id)),
            }
            for row in defender_positions.itertuples()
        ],
        "ballTrack": ball_track,
        "shotStart": [float(shooter["x_current"]), float(shooter["y_current"])],
        "flightTime": float(available_time_s),
        "observedRimTimeS": rim_arrival,
        "orientation": orientation,
    }


_HTML = r"""
<!doctype html><html lang="es"><head><meta charset="utf-8">
<style>
*{box-sizing:border-box}body{margin:0;background:transparent;font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#f4f6f8}
.shell{width:min(980px,100%);margin:0 auto}.stage{overflow:hidden;border:1px solid #2a3039;border-radius:14px;background:#0b0d12;box-shadow:0 18px 50px rgba(0,0,0,.28)}
canvas{display:block;width:100%;height:auto;aspect-ratio:1000/700}.controls{display:flex;align-items:center;gap:12px;margin-top:10px}
button{border:1px solid #ff875b;border-radius:8px;padding:9px 16px;background:#ff7140;color:#fff;font:700 13px/1.2 inherit;cursor:pointer;letter-spacing:.02em}
button:hover{background:#ff845a}button:disabled{opacity:.55;cursor:default}#status{color:#8f98a5;font-size:12px}
</style></head><body><div class="shell"><div class="stage"><canvas id="court" width="1000" height="700"></canvas></div>
<div class="controls"><button id="play">▶ REPRODUCIR JUGADA</button><span id="status">Tracking real · pausa táctica · escenario probabilístico</span></div></div>
<script>
const data=__PAYLOAD__,canvas=document.getElementById("court"),ctx=canvas.getContext("2d"),button=document.getElementById("play"),status=document.getElementById("status");
const W=1000,H=700,hoopX=-41.75*.3048,xMin=-14.8,xMax=.5,yMin=-8,yMax=8,C={l:220,r:790,t:38,b:608};
const px=x=>C.l+(x-xMin)/(xMax-xMin)*(C.r-C.l),py=y=>C.b-(y-yMin)/(yMax-yMin)*(C.b-C.t);
const clamp=x=>Math.max(0,Math.min(1,x)),smooth=x=>{x=clamp(x);return x*x*(3-2*x)},mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]),surname=n=>n.trim().split(/\s+/).pop();
function rounded(x,y,w,h,r,fill,stroke){ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill){ctx.fillStyle=fill;ctx.fill()}if(stroke){ctx.strokeStyle=stroke;ctx.stroke()}}
function text(value,x,y,size=12,colour="#f4f6f8",weight=600,align="left"){ctx.font=`${weight} ${size}px Inter, sans-serif`;ctx.fillStyle=colour;ctx.textAlign=align;ctx.fillText(value,x,y)}
const bg=document.createElement("canvas");bg.width=W;bg.height=H;const b=bg.getContext("2d");
function makeBackground(){
 b.fillStyle="#0b0d12";b.fillRect(0,0,W,H);b.fillStyle="#11151c";b.fillRect(C.l-12,C.t-12,C.r-C.l+24,C.b-C.t+24);
 b.strokeStyle="#515965";b.lineWidth=1.5;b.strokeRect(px(-14.325),py(7.62),px(0)-px(-14.325),py(-7.62)-py(7.62));
 b.strokeRect(px(-14.325),py(2.45),px(-8.525)-px(-14.325),py(-2.45)-py(2.45));b.beginPath();
 for(let i=0;i<=80;i++){const a=-Math.PI/2+i*Math.PI/80,p=[hoopX+6.75*Math.cos(a),6.75*Math.sin(a)];i?b.lineTo(px(p[0]),py(p[1])):b.moveTo(px(p[0]),py(p[1]))}b.stroke();
 b.beginPath();b.arc(px(hoopX),py(0),8,0,2*Math.PI);b.strokeStyle="#ff7847";b.lineWidth=3;b.stroke();
 for(const c of data.surface){if(!c[4])continue;b.beginPath();b.arc(px(c[0]),py(c[1]),7,0,2*Math.PI);b.fillStyle=`rgba(255,105,56,${.025+.19*c[3]})`;b.fill()}
}
makeBackground();
let cumulative=0;const cdf=data.surface.map(c=>{cumulative+=c[2];return cumulative});
function landing(){const d=Math.random()*cumulative;let l=0,h=cdf.length-1;while(l<h){const m=(l+h)>>1;cdf[m]<d?l=m+1:h=m}const c=data.surface[l],n=()=>Math.sqrt(-2*Math.log(Math.max(Math.random(),1e-9)))*Math.cos(2*Math.PI*Math.random());return[c[0]+.18*n(),c[1]+.18*n()]}
function gumbel(){const u=Math.min(.999999,Math.max(.000001,Math.random()));return-Math.log(-Math.log(u))}
function bases(point){const out=[];data.attackers.forEach((p,i)=>out.push({team:"Ataque",index:i,name:p.name,score:-dist(p.end,point)/.82-.4*p.friction+(p.active?.1:-.25)}));data.defenders.forEach((p,i)=>out.push({team:"Defensa",index:i,name:p.name,score:-dist(p.end,point)/.82+.32}));return out}
function scenario(){const point=landing(),players=bases(point).map(p=>({...p,score:p.score+.48*gumbel()}));return{landing:point,winner:players.reduce((a,p)=>p.score>a.score?p:a)}}
function expectedOreb(){let total=0;for(const c of data.surface){const q=bases(c),mx=Math.max(...q.map(x=>x.score/.48)),den=q.reduce((s,x)=>s+Math.exp(x.score/.48-mx),0),attack=q.filter(x=>x.team==="Ataque").reduce((s,x)=>s+Math.exp(x.score/.48-mx),0);total+=c[2]*attack/den}return total/cumulative}
const oreb=expectedOreb(),coverage=data.attackers.filter(p=>p.active).reduce((s,p)=>s+p.coverage,0)/Math.max(1,data.attackers.filter(p=>p.active).length);
function at(track,t,fallback){if(!track.length)return fallback;if(t<=track[0][0])return track[0].slice(1);if(t>=track.at(-1)[0])return track.at(-1).slice(1);for(let i=1;i<track.length;i++)if(track[i][0]>=t){const a=track[i-1],b=track[i],u=(t-a[0])/(b[0]-a[0]);return mix(a.slice(1),b.slice(1),u)}return fallback}
function arrow(a,z,colour,alpha=1){const x1=px(a[0]),y1=py(a[1]),x2=px(z[0]),y2=py(z[1]),ang=Math.atan2(y2-y1,x2-x1);ctx.globalAlpha=alpha;ctx.strokeStyle=colour;ctx.fillStyle=colour;ctx.lineWidth=3;ctx.setLineDash([9,6]);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(x2,y2);ctx.lineTo(x2-13*Math.cos(ang-.48),y2-13*Math.sin(ang-.48));ctx.lineTo(x2-13*Math.cos(ang+.48),y2-13*Math.sin(ang+.48));ctx.closePath();ctx.fill();ctx.globalAlpha=1}
function player(pos,name,colour,square=false){const x=px(pos[0]),y=py(pos[1]);ctx.beginPath();square?ctx.roundRect(x-9,y-9,18,18,4):ctx.arc(x,y,10,0,2*Math.PI);ctx.fillStyle=colour;ctx.fill();ctx.strokeStyle="#e7ebef";ctx.lineWidth=1.5;ctx.stroke();const label=surname(name),w=Math.max(42,ctx.measureText(label).width+12);rounded(x-w/2,y+(square?14:-29),w,19,5,"rgba(7,9,13,.88)","#343b46");text(label,x,y+(square?28:-15),10,"#e9edf1",650,"center")}
function ballPath(point,p){if(p<=.58){const t=p/.58,s=data.shotStart,c=[(s[0]+hoopX)/2,s[1]/2+.45];return[(1-t)**2*s[0]+2*(1-t)*t*c[0]+t*t*hoopX,(1-t)**2*s[1]+2*(1-t)*t*c[1]]}return mix([hoopX,0],point,smooth((p-.58)/.42))}
function card(y,label,value,accent){rounded(24,y,168,54,8,"#121720","#29313d");text(label.toUpperCase(),38,y+19,9,"#7f8997",700);text(value,38,y+42,19,accent,750)}
function chrome(phase,clock){text("BEFORE THE BOUNCE",24,34,13,"#ff7a4b",800);text("REBOUND DECISION LAB",24,52,9,"#7d8794",700);card(82,"P. rebote ataque",`${Math.round(oreb*100)}%`,"#ff7a4b");card(146,"Tiempo al rebote",`${data.flightTime.toFixed(2)} s`,"#63d4ff");card(210,"Cobertura media",`${Math.round(coverage*100)}%`,"#f4c95d");card(274,"Cargadores",`${data.attackers.filter(p=>p.active).length} / 5`,"#72d49b");
 text("FASE",822,55,9,"#7f8997",750);const phases=["1  JUGADA REAL","2  PAUSA TÁCTICA","3  ATAQUE AL REBOTE"];phases.forEach((v,i)=>{rounded(815,72+i*52,162,38,7,i===phase?"#222a34":"#11151c",i===phase?"#ff7547":"#29313d");text(v,829,96+i*52,10,i===phase?"#fff":"#77818e",700)});
 text(clock.label,896,260,30,"#f5f7f9",800,"center");text("TIEMPO DE SECUENCIA",896,280,8,"#687280",700,"center");const x=220,y=651,w=570;ctx.fillStyle="#1d232c";ctx.fillRect(x,y,w,5);const cuts=[.365,.57,1],cols=["#5aa8ff","#ffb052","#ff7043"];let last=0;cuts.forEach((c,i)=>{ctx.fillStyle=cols[i];ctx.fillRect(x+w*last,y,w*(c-last),5);last=c});const progress=phase===0?clock.raw*.365:phase===1?.365+clock.raw*.205:.57+clock.raw*.43;ctx.beginPath();ctx.arc(x+w*progress,y+2.5,7,0,2*Math.PI);ctx.fillStyle="#fff";ctx.fill();text("TRACKING REAL",220,676,8,"#788391",700);text("LECTURA",485,676,8,"#788391",700,"center");text("REACCIÓN",790,676,8,"#788391",700,"right")}
function draw(s,elapsed){ctx.clearRect(0,0,W,H);ctx.drawImage(bg,0,0);const PRE=3200,HOLD=1800,POST=3800;let phase,raw,attack,defense,ball,clock;
 if(elapsed<PRE){phase=0;raw=clamp(elapsed/PRE);const t=-3.2+3.2*raw;attack=data.attackers.map(p=>at(p.track,t,p.start));defense=data.defenders.map(p=>at(p.track,t,p.start));ball=at(data.ballTrack,t,data.shotStart);clock={raw,label:`${(-t).toFixed(1)} s`}}
 else if(elapsed<PRE+HOLD){phase=1;raw=clamp((elapsed-PRE)/HOLD);attack=data.attackers.map(p=>p.start);defense=data.defenders.map(p=>p.start);ball=data.shotStart;clock={raw,label:"TIRO"};data.attackers.filter(p=>p.active).forEach(p=>arrow(p.start,p.end,p.colour,.35+.65*smooth(raw)))}
 else{phase=2;raw=clamp((elapsed-PRE-HOLD)/POST);const m=smooth(Math.min(raw/.88,1));attack=data.attackers.map(p=>mix(p.start,p.end,m));defense=data.defenders.map(p=>mix(p.start,p.end,m));if(raw>.82){const l=smooth((raw-.82)/.18),w=s.winner;w.team==="Ataque"?attack[w.index]=mix(attack[w.index],s.landing,l):defense[w.index]=mix(defense[w.index],s.landing,l)}ball=ballPath(s.landing,raw);clock={raw,label:`+${(raw*data.flightTime).toFixed(1)} s`};if(raw<.32)data.attackers.filter(p=>p.active).forEach(p=>arrow(p.start,p.end,p.colour,1-raw/.32))}
 data.attackers.forEach((p,i)=>{if(phase>0&&p.active){ctx.beginPath();ctx.arc(px(p.end[0]),py(p.end[1]),19,0,2*Math.PI);ctx.fillStyle=p.colour+"35";ctx.fill();ctx.strokeStyle=p.colour;ctx.lineWidth=1.5;ctx.stroke()}player(attack[i],p.name,p.active?p.colour:"#737d88")});data.defenders.forEach((p,i)=>player(defense[i],p.name,"#3985d1",true));ctx.beginPath();ctx.arc(px(ball[0]),py(ball[1]),7,0,2*Math.PI);ctx.fillStyle="#ff8a45";ctx.fill();ctx.strokeStyle="#3a1d0d";ctx.stroke();
 if(phase===2&&raw>.82){ctx.beginPath();ctx.arc(px(s.landing[0]),py(s.landing[1]),18,0,2*Math.PI);ctx.strokeStyle="#ff7847";ctx.lineWidth=3;ctx.stroke()}if(phase===2&&raw>.92){const w=s.winner,label=`REBOTE ${w.team.toUpperCase()} · ${w.name}`;rounded(330,54,350,40,8,w.team==="Ataque"?"#b94f32":"#246aa7",null);text(label,505,80,13,"#fff",800,"center")};chrome(phase,clock)}
let token=0;function play(){const own=++token,s=scenario(),start=performance.now();button.disabled=true;status.textContent="Reproduciendo tracking real…";function frame(now){if(own!==token)return;const e=Math.min(8800,now-start);draw(s,e);status.textContent=e<3200?"Tracking real previo al tiro":e<5000?"Pausa: aparecen las recomendaciones":"Los jugadores atacan las zonas";if(e<8800)requestAnimationFrame(frame);else{button.disabled=false;status.textContent="Pulsa para generar otra caída y otro ganador"}}requestAnimationFrame(frame)}button.addEventListener("click",play);play();
</script></body></html>
"""
