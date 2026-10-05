# Changelog

Meaningful product, methodology, and documentation changes are recorded here. Small visual adjustments and internal refactors are grouped with the feature they support.

## Unreleased

### Added

- Added a lessons-learned register for recurring errors, their causes, and testable prevention.

### Changed

- Refined comparison snapshots: Still defaults to all completed player routes and Playback resets to the beginning. Build-up and Landing heatmap phase selections show their opening frames; Player routes and Shot & rebound show their final frames. Removed the visible Speed label and moved the shot clock beside the Real play title.

- Replaced per-court presentation selectors with one shared `Still / Playback` control in the replay bar. The four central phases now act as synchronized frame selectors whenever playback is paused or Still is active.
- Replaced Real play's fixed four-player recommendation with an adaptive comparison of zero through five rebounders. It selects the smallest plan within one percentage point of the maximum expected OREB probability; manual roles can also send all five.
- Replaced the shooter's fixed one-second delay with half of a shot-distance flight estimate fitted from 485 local trajectories. The interface distinguishes observed ball-to-rim time from the estimate used by redesigned plays, and Play Designer's aggressive profile is now `5+0`.

- Fixed replay orientation using release-time tracking rather than the end of the tracking window. Focusing on half court now preserves the observed attacking end even when the later transition crosses midcourt; no layout or zoom sizes changed.

- Focused the selectable analysis on observed defensive rebounds while retaining both outcomes in model reference data. Added expected offensive-rebound probability and a reproducible held-out-game opportunity report with an explicit holding-position baseline.
- Made the shooter eligible for automatic rebound plans with a one-second post-release delay, reduced reachable distance, and matching recommended/simulation playback timing. Observed tracking is unchanged.
- Removed extra fullscreen half-court enlargement and extended the Real play heatmap pause by one second at 1x; the UI is now frozen pending a new design request.

- Moved the shared four-phase guide between the Real play courts as a vertical sequence with the current step highlighted. Reduced full-screen player labels and half-court enlargement.

- Balanced Real play typography across headings, media selectors, playback controls, phases, and the shared player-role sidebar. Both courts use matching player-label sizes and two-line outcome banners, with larger controls in full screen and unchanged court dimensions.

- Rebuilt Real play as two aligned full-court stages for actual and recommended movement on one synchronized timeline. The recommendation holds the recorded miss fixed while projecting attacker assignments and defensive reactions.
- Added a synchronized release zoom to the active half court, 2.1-second route steps for Rebound/Get-back players, a base-colour spotlight that dims every non-moving player, half-court-safe name labels, one shared four-phase rail, restrained unnumbered Still targets, and larger recommended movement cues. The final frame now contrasts the observed rebounder with the deterministic projected winner at the same landing point. Full screen preserves the original full-court scale, moderately enlarges only the focused half courts, and its button also exits that mode.
- Real play renders the full court with uniform FIBA proportions and preserves each possession's original attacking direction in every view.
- Moved the analysis selector and Player roles into a persistent left sidebar, with the selected workspace on the right in every view.
- Merged Real play and Recommended positioning into one centred comparison workspace, with the live shot clock beside the shared replay controls.
- Separated public documentation, current working state, architecture, methodology, decisions, and competition framing.
- Added a milestone handoff workflow for compacting project context.
- Replaced elapsed playback timing with the shot clock remaining.
- Removed the temporary competition badge from the product interface.
- Simplified the replay outcome cue: the rebounder now keeps the normal marker size and receives an orange name outline alongside the final rebound banner.
- Removed the custom-strategy implementation copy from Player roles, reserving methodology explanations for a future dedicated page.

## 2026-09-29

### Added

- Aggressive, balanced, and defensive coaching profiles in Play Designer.
- Random and manually selected rebound landings inside the redesigned play simulation.
- Draggable attackers and defenders with automatic primary-defender following.
- Expected offensive-rebound probability alongside expected possession value.

### Changed

- Transition cover now targets dangerous release-time outlet lanes.
- Shooter closeout geometry scales with shot distance, recentres toward the middle, mirrors across court sides, and remains in bounds.
- Player-specific rebounding talent was postponed because the public sample cannot support a credible rating.

### Fixed

- Real-movement overlays and defender routes no longer interfere with the observed replay.
- Get-back routes include the shooter when the selected strategy assigns that role.

## Earlier development

- Replaced the Streamlit prototype with a React frontend served by FastAPI.
- Added observed tracking replay, landing simulations, coordinated positioning recommendations, Docker deployment, and leave-one-game-out validation.
