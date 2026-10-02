---
name: project-handoff
description: Refresh Before the Bounce project memory after a milestone. Use when documenting progress, compacting context, closing a work session, or preparing the project to resume later.
---

# Project handoff

Create a truthful, compact restart point without editing product code.

## Inspect

Read `AGENTS.md`, `docs/PROJECT_STATE.md`, `CHANGELOG.md`, the current Git status/diff, and recent commits. Read another project document only if the changed work affects its subject.

## Refresh

- Rewrite `docs/PROJECT_STATE.md` to describe the present: verified product behaviour, stable decisions, active work, next priorities, and known limitations. Remove completed or obsolete items.
- Add only meaningful user-visible, methodological, deployment, or documentation changes under `CHANGELOG.md` → `Unreleased`. Do not log every styling tweak or refactor.
- Update `docs/DECISIONS.md` only for a durable decision or an explicit reversal.
- Update `docs/LESSONS.md` only when a real correction reveals a likely recurring cause and a concrete prevention. Search for duplicates first; prefer linking a regression test when one exists.
- Update `README.md` only when public behaviour, setup, results, or navigation changed.
- Preserve uncertainty. Never describe planned or unverified work as complete.

Do not commit, push, or change implementation unless the user separately requested it.

## Verify and report

Run `git diff --check`, inspect the documentation diff, and check for obvious encoding corruption. Return:

- documents updated;
- evidence used;
- unresolved work;
- a short restart prompt that tells the next agent to read only `AGENTS.md`, `docs/PROJECT_STATE.md`, and task-relevant documentation.
