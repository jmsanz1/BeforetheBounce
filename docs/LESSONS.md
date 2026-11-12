# Lessons learned

This file records corrections that reveal a reusable failure pattern. Its purpose is to prevent recurrence, not to preserve every bug or discussion.

## Admission rule

Add an entry only when all of these are true:

1. The problem actually occurred or was caught as a near miss.
2. Its cause is likely to recur in another task.
3. The prevention can be stated as a concrete decision, check, or test.

Do not add isolated styling preferences, temporary tool failures, reverted experiments, or information already captured adequately by a test or permanent rule. Search this file before adding a similar lesson.

## Lifecycle

- `Active`: the pattern remains relevant and should be checked in related work.
- `Encoded`: a test, agent rule, or automation now prevents it. Keep the entry as a short pointer.
- `Retired`: the affected feature no longer exists. Explain why before removing the entry at the next documentation cleanup.

When a lesson becomes a permanent product boundary, promote it to `AGENTS.md` or `docs/DECISIONS.md`. When it can be tested, prefer adding the test and link it from the lesson.

## Entry format

```markdown
### L-YYYY-MM-DD-NN — Short title

- Area:
- Status: Active | Encoded | Retired
- Symptom:
- Cause:
- Prevention:
- Verification:
- Encoded in:
```

## Lessons

### L-2026-10-02-01 — Distinguish a proposal from completed work

- Area: workflow, communication
- Status: Encoded
- Symptom: A proposed documentation structure could be understood as already implemented.
- Cause: The response described the intended result without stating explicitly that no files had changed.
- Prevention: Say whether work is proposed, in progress, or completed. A completion handoff must name the changed files and current Git state.
- Verification: Compare the handoff with `git status` and the latest commit.
- Encoded in: `.codex/skills/project-handoff/SKILL.md`

### L-2026-10-02-02 — Align rendered media, not only their containers

- Area: frontend, replay, positioning courts
- Status: Active
- Symptom: The video and court images occupied similarly sized panels but their visible playing surfaces had different dimensions or vertical alignment.
- Cause: Container dimensions were adjusted without measuring the rendered video/canvas content and its internal padding.
- Prevention: Treat the video and both courts as one visual system. At the target viewport, compare the actual rendered media bounds before changing panel proportions; do not resize one surface in isolation.
- Verification: Inspect a desktop screenshot and rendered element bounds after the frontend build.
- Encoded in: `.agents/frontend.md`, `.agents/quality.md`

### L-2026-10-02-03 — Defender response must cover every moved attacker

- Area: Play Designer, defender projection
- Status: Encoded
- Symptom: Moving the shooter updated the closeout defender, while defenders matched to other moved attackers remained static.
- Cause: Shooter closeout logic and ordinary matchup following were implemented as separate paths without a shared all-player invariant.
- Prevention: Rebuild release geometry for every manual move. Preserve the specialised rim-aware shooter closeout, but project one primary defender for each other moved attacker unless that defender was moved manually.
- Verification: Move multiple attackers independently and assert that each unmoved primary defender changes position while staying in bounds.
- Encoded in: `src/beforethebounce/designer.py`, `tests/test_designer.py`

### L-2026-10-02-04 — Recalculate roles from the edited layout

- Area: Play Designer, coaching profiles
- Status: Encoded
- Symptom: A player could remain stationary or keep an obsolete role after another attacker was removed from the rebound plan.
- Cause: A role budget was treated as a fixed player selection instead of rerunning the coordinated assignment on current positions and transition threats.
- Prevention: A profile fixes counts, not player identities. After any relevant coordinate or role change, rerun rebound-zone assignment and transition-cover selection from the edited geometry.
- Verification: Move an attacker and confirm that profile counts remain fixed while selected players or targets may change.
- Encoded in: `src/beforethebounce/landing.py`, `tests/test_player_roles.py`

### L-2026-10-04-01 — Presentation controls must not own playback time

- Area: frontend, Real play comparison
- Status: Active
- Symptom: Independent Still/Playback controls allowed the two sides of one comparison to communicate different moments or modes.
- Cause: Presentation was modelled as a per-court choice even though actual and recommended movement share one comparison timeline.
- Prevention: Keep stable canvas keys, one shared presentation mode, and one shared command stream. Phase navigation must seek both engines to deterministic frames derived from the same timeline. Still defaults to all completed routes; Playback defaults to the beginning.
- Verification: In Still and in paused Playback, select every central phase and confirm both courts show the same stage. Check the first frame for all four phase buttons, including Player routes and Shot & rebound. Separately verify that entering Still defaults to the last Player routes frame with all routes visible, and entering Playback resets to the beginning. While playback runs, confirm every phase button seeks both courts and leaves the replay running; only a route or overview selection pauses.
- Encoded in: `frontend/src/App.tsx`, `frontend/src/ReboundCanvas.tsx`

### L-2026-10-05-01 — Release orientation must not use later transition positions

- Area: Real play, tracking orientation
- Status: Encoded
- Symptom: At release, focusing on half court could swap the play to the opposite basket.
- Cause: The raw-to-normalized coordinate transform compared release positions with the last tracking frame, which may show a later counterattack.
- Prevention: Derive one transform from the tracking samples nearest release and keep it constant through build-up, half-court focus, and outcome. Camera focus only translates/crops; it must not choose a new coordinate orientation.
- Verification: Regression tests cover both attacking directions with later tracking crossing midcourt and with the exact release frame absent.
- Encoded in: `src/beforethebounce/simulation.py`, `tests/test_tracking_orientation.py`

### L-2026-10-10-01 — Mirror a shared geometry instead of re-deriving it

- Area: Real play, defender projection
- Status: Encoded
- Symptom: Real play placed the recommended defender on the perimeter side of their attacker's target, so attackers walked into the paint unopposed, while Play Designer correctly held the hoop-side position. The Real play docstring and `docs/METHODOLOGY.md` already claimed inside position.
- Cause: The two surfaces implemented the same close-out independently. The Real play version added the cushion along the outward radial instead of settling between the attacker and the basket, and a 15% defensive travel allowance was added to compensate for the longer chase it created.
- Prevention: When Play Designer and Real play describe the same physical response, port the geometry rather than re-deriving it, and assert the invariant the prose claims. A compensating constant added to make a projection "look right" is a signal that the underlying geometry is wrong.
- Verification: `tests/test_player_roles.py::test_recommended_defender_takes_the_inside_position` asserts every hoop-side defender stays hoop-side of the new target; the travel cap test keeps defensive travel at one-to-one.
- Encoded in: `src/beforethebounce/landing.py`, `tests/test_player_roles.py`

### L-2026-10-10-02 — A camera transform must not own the canvas overlays

- Area: frontend, Real play canvas
- Status: Active
- Symptom: With the half-court zoom enabled, route-name banners, coverage captions, the outcome banner, the progress bar, and player name labels were cropped at the canvas edge even though black margin remained in the panel.
- Cause: Captions and labels were positioned with fixed canvas coordinates while being drawn inside the zoom transform, and their clamps used the unscaled canvas height. The clip rectangle also used that height, leaving an unpaintable band.
- Prevention: Keep one camera description per frame. Court content draws inside it; captions, banners and progress bars draw after restoring it, mapping any court anchor through the camera. Every clamp derives from the visible world window, never from the raw canvas size.
- Verification: Step through Landing heatmap, Player routes, Heatmap coverage and Shot & rebound at desktop width and in fullscreen, and confirm no caption, banner or name is clipped.
- Encoded in: `frontend/src/ReboundCanvas.tsx`

### L-2026-10-13-01 — Constrain the feasible set, do not correct the answer

- Area: landing assignment, staging geometry
- Status: Encoded
- Symptom: Forbidding staging under and behind the basket was first implemented by clamping the chosen target after the optimiser had selected it. The optimiser kept choosing an illegal zone and receiving a corrected, worse position, and modelled coverage fell further than the constraint required.
- Cause: The constraint was applied to the output rather than to the candidate set, so the search was still optimising over positions it was not allowed to use.
- Prevention: Apply a positional constraint to the candidates the optimiser scores, and keep the output clamp only as a safety net for interpolated points.
- Verification: `tests/test_player_roles.py::test_plan_and_projected_defence_respect_the_rim_keep_out`, plus the per-shot share of targets inside the arc.
- Encoded in: `src/beforethebounce/landing.py`

### L-2026-10-13-02 — Check a safety rule per unit, not only in aggregate

- Area: transition cover
- Status: Encoded
- Symptom: A count-based cap guaranteed that as many attackers got back as defenders were running, yet a plan could still send a crasher who was the only player behind a particular runner.
- Cause: The rule was expressed as a total rather than as a per-defender obligation, so the aggregate was satisfied while an individual outlet stayed open.
- Prevention: When a safety rule names a unit (a defender, a lane, a player), check it per unit and report the units that fail, rather than trusting a count.
- Verification: `modelRecommendation.unattendedRunners` is empty for all but 1 of 60 catalogue shots, and the interface names the exception.
- Encoded in: `src/beforethebounce/opportunities.py`

### L-2026-10-10-03 — A payload field can be a model input

- Area: landing assignment, rebound probability
- Status: Encoded
- Symptom: Changing `contact_cost_m` to report the combined route cost, described and reviewed as a reporting change, silently doubled the contest penalty applied to rebounders. The plan sweep then recommended sending nobody to the rebound in 6 of the first 24 catalogue shots, with offensive-rebound probability falling monotonically as rebounders were added.
- Cause: `simulated_offensive_rebound_probability` reads `recommendations["contact_cost_m"]` as its friction term, so the field is simultaneously a UI column and a model coefficient input. The same cost was then charged once against reach and once against the contest.
- Prevention: Before widening the meaning of a payload field, grep for every consumer, not only the renderer. Keep a cost that already shortens a route out of the term that also scores the race, and add a new field instead of overloading one.
- Verification: Sweep `modelRecommendation.candidates` across catalogue shots and assert the probability curve is not monotonically decreasing in rebounder count for most plays.
- Encoded in: `src/beforethebounce/landing.py`, `src/beforethebounce/designer.py`

### L-2026-11-10-01 — Check an outcome flag against the possession it implies

- Area: rebound labels, data preparation, descriptive findings
- Status: Encoded
- Symptom: 13 of the 655 cohort misses were counted as offensive rebounds although the defence got the ball. All are team rebounds with `defensive: false` whose `teamId` is the defending team and whose next chance is that team's inbound. The published offensive-rebound rate was 33.4% instead of 31.5%.
- Cause: The label was read from the provider's `defensive` flag alone. The flag is reliable on player rebounds and unreliable on team rebounds; nothing cross-checked it against who had the ball next.
- Prevention: Derive who won a rebound from the rebounding team (`teamId` against the shot's `offTeamId`) and, for any provider outcome flag, cross-tabulate it once against the next possession before building on it. One shared helper does this for the choice model's cache and for the descriptive findings.
- Verification: `tests/test_insights.py::test_offensive_rebound_follows_the_rebounding_team_not_the_flag`.
- Encoded in: `src/beforethebounce/data.py` (`is_offensive_rebound`), used by `insights.py`

### L-2026-11-11-01 — Charge the opponent's next possession in both branches of a value

- Area: descriptive findings, value of an offensive rebound, evidence screen, README
- Status: Encoded
- Symptom: The value of an offensive rebound was published as a "2.18-point swing": 1.17 points after an offensive rebound plus 1.02 conceded after a defensive one. It inflated the per-game worth of ten points of offensive-rebound rate to about 7 points and the net of an extra crasher to +0.20 points per miss.
- Cause: The opponent's possession was charged only when the rebound was lost, although the opponent also gets the ball after the extra possession. A swing between two branches must subtract what both branches have in common.
- Prevention: Express any possession value as the difference of two complete branches, each followed to the same point (the opponent's next possession), and state the branches in the finding's text. The corrected value is 1.12 points [0.88, 1.38]; 10 pp of OREB is about 3.7 points per game; an extra crasher nets +0.12 [0.01, 0.22].
- Verification: `tests/test_insights.py::test_rebound_value_charges_the_opponents_next_possession_in_both_branches`.
- Encoded in: `src/beforethebounce/insights.py` (`finding_value_of_offensive_rebound`), `backend/insights.json`, `docs/INSIGHTS.md` ("An offensive rebound is worth about 1.1 points"), `README.md`
