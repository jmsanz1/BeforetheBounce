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
- Verification: In Still and in paused Playback, select every central phase and confirm both courts show the same stage. Check the first frame for all four phase buttons, including Player routes and Shot & rebound. Separately verify that entering Still defaults to the last Player routes frame with all routes visible, and entering Playback resets to the beginning. While playback runs, confirm all four phase buttons are disabled.
- Encoded in: `frontend/src/App.tsx`, `frontend/src/ReboundCanvas.tsx`

### L-2026-10-05-01 — Release orientation must not use later transition positions

- Area: Real play, tracking orientation
- Status: Encoded
- Symptom: At release, focusing on half court could swap the play to the opposite basket.
- Cause: The raw-to-normalized coordinate transform compared release positions with the last tracking frame, which may show a later counterattack.
- Prevention: Derive one transform from the tracking samples nearest release and keep it constant through build-up, half-court focus, and outcome. Camera focus only translates/crops; it must not choose a new coordinate orientation.
- Verification: Regression tests cover both attacking directions with later tracking crossing midcourt and with the exact release frame absent.
- Encoded in: `src/beforethebounce/simulation.py`, `tests/test_tracking_orientation.py`
