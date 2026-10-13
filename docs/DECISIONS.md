# Decision log

This file records durable choices that future work should not silently reverse. It is not a chronological implementation log; see `CHANGELOG.md` for product history.

| Date | Decision | Reason |
|---|---|---|
| 2026-09-29 | Use React/FastAPI as the only interface. | The Streamlit prototype was replaced by a deployable application with finer visual control. |
| 2026-09-29 | Keep observed tracking immutable and separate. | A recommendation must never be mistaken for real player movement. |
| 2026-09-29 | Support aggressive, balanced, and defensive risk profiles. | Coaches need explicit trade-offs rather than one supposedly universal optimum. |
| 2026-09-29 | Recalculate roles from current positions. | Who should rebound or get back depends on reachability, defenders, and outlet threats. |
| 2026-09-29 | Allow random and chosen rebound landings. | Users need both exploratory variation and controlled scenario testing. |
| 2026-09-29 | Exclude height and other external player data. | The competition entry must remain reproducible from the allowed dataset. |
| 2026-09-29 | Postpone player-specific rebounding talent. | Ten games with mostly different teams cannot separate talent from role and opportunity credibly. |
| 2026-09-29 | Remove evidence strength from the main interaction. | It increased information density without improving the coaching decision; validation remains available elsewhere. |
| 2026-09-29 | Use 0.75 m cells for free designer coordinates. | The sample supports local zones, not probability at an exact continuous point. |
| 2026-10-04 | Compare actual and recommended movement against the same recorded miss, then project the recommended winner. | Holding shot timing, ball track, and landing fixed isolates the positioning change. The observed court shows the real rebounder; Recommended labels the highest deterministic contest score as a projected, not observed, winner. |
| 2026-10-05 | Use one synchronized presentation mode, playback control, and timeline for the two Real play courts. | Actual and recommended movement are one comparison, so their Still/Playback state must never diverge. Still defaults to completed routes; Playback resets to the beginning. When paused or in Still, every phase button shows its first frame in both courts; the completed-routes overview is reserved for entering Still. |
| 2026-10-04 | Focus both Real play views on the active half court at release. | The full court provides build-up context, while the synchronized half-court view makes each observed and recommended route readable without changing its coordinates. |
| 2026-10-04 | Isolate one assigned mover per route-explanation step. | A coach must scan both courts, so the active player stays lit for 2.1 model seconds while non-moving players fade and Hold roles skip the sequence. |
| 2026-10-05 | Let Real play choose a near-maximal 0–5 rebounder plan. | Fixed counts are Play Designer risk choices. The default recommendation uses the fewest rebounders within one percentage point of the maximum modelled OREB probability, preserving transition balance when another player adds negligible value. |
| 2026-10-05 | Let the shooter move halfway through estimated flight. | Local tracking puts median ball-to-rim time at 1.32 s. A distance-only flight estimate keeps the recommendation release-time safe while giving the shooter realistic reaction time. |

## How to change a decision

- 2026-10-10: User-requested UI extension adds Heatmap coverage as a fifth shared phase. Seeking Coverage shows completed planned positions immediately; this is an explicit exception to the opening-frame rule. The left coverage frame uses release positions, not future observed positions. Role edits retain Coverage.
- 2026-10-10: Recommended defenders follow their matched attacker's target with travel capped before scoring; the same endpoints and progress are used by playback. Rebound and Get back both retain their defenders; Hold preserves release positions. The matched defender stays highlighted during individual route explanations.
- 2026-10-13: The rebounding position is contested, not assigned. The release-time radial advantage decides who ends up in front: the defender keeps the inside only when they start nearer the basket, an attacker who starts nearer keeps it, and a level pair finishes alongside each other. This replaces an unconditional hoop-side clamp that made the defence unbeatable. Who owns the inside is now modelled; how much separation is won is not, and that gap is recorded in `docs/MODEL_REVIEW.md`.
- 2026-10-13: The attack is never left outnumbered in transition. Defenders beyond the arc on the midcourt side of the free-throw line extended are counted as running, and the automatic plan may not send so many rebounders that fewer attackers get back than that. Read as "never fewer", on the strength of the worked example that one defender at midcourt requires at least one attacker back; a strict two-for-one rule is a one-line change.
- 2026-10-13: Plan selection resolves a probability tie on spatial coverage before falling back to the fewest-rebounders rule, because coverage is what the interface puts in front of a coach. A plan is only presented as an improvement when it covers more landing mass than the observed positioning did; otherwise the interface states that no change is recommended. That comparison reads observed movement and therefore gates presentation only, never the construction of the plan or the aggregate opportunity report.
- 2026-10-13: Phase buttons seek during playback instead of being disabled. A phase pressed while the replay runs jumps there and keeps playing; selecting an individual route or the all-routes overview still pauses, because those are inspections.
- 2026-10-10: A recommended defender never concedes the inside. The projected close-out keeps the measured tangential shade but settles between the attacker's target and the hoop, mirroring Play Designer, and defensive travel stays capped one-to-one by the matched attacker's travel. Where the attacker already holds inside position at release, the defender stays behind: release-time geometry is not overridden.
- 2026-10-10: Entering the restricted area is not free. A rebounder's release-time reach is reduced by up to 1.4 m for the metres of its candidate route inside the paint that a hoop-side defender can deny, in addition to the existing corridor contact cost. This is a geometric resistance term, not a learned contest model, and it changes previously reported OREB and coverage figures.
- 2026-10-10: Team coverage is landing probability mass within 1.35 m of any team member, counted once per team. It is descriptive spatial coverage, separate from rebound probability. The heatmap phase uses stronger contrast without purple or rectangular overlays. The embedded half-court keeps the original player scale.

- 2026-10-04: Freeze UI after removing additional fullscreen half-court enlargement and adding one second to the heatmap pause.
- 2026-10-05: Reversal of the earlier four-player cap and fixed one-second shooter delay: all five attackers are eligible, and the shooter delay is half the release-time flight estimate.
- 2026-10-04: Evaluate opportunities on observed defensive rebounds only, but retain both outcomes in training/reference data. Report heuristic expected opportunities and signed gains versus an explicit holding-position baseline, never guaranteed or causal conversions.

If new evidence or competition requirements justify a reversal, update the implementation, this entry, `PROJECT_STATE.md`, and the methodology in the same milestone. Do not preserve an obsolete decision merely for historical consistency; Git retains its earlier form.
