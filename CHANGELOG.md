# Changelog

Meaningful product, methodology, and documentation changes are recorded here. Small visual adjustments and internal refactors are grouped with the feature they support.

## Unreleased

### Added

- Added a lessons-learned register for recurring errors, their causes, and testable prevention.

### Changed

- Real play now renders the full court and preserves each possession's original attacking direction. Recommended positioning presents only the matching left or right half-court without stretching the court geometry.
- Moved the analysis selector and Player roles into a persistent left sidebar, with the selected workspace on the right in every view.
- Rebalanced the three Real play cards: the replay remains the main visual, the recommendation is narrower, all cards share one height, and player cues and replay controls remain readable.
- Separated public documentation, current working state, architecture, methodology, decisions, and competition framing.
- Added a milestone handoff workflow for compacting project context.
- Centered the analysis-view selector and split the observed and recommended courts into distinct cards.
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
