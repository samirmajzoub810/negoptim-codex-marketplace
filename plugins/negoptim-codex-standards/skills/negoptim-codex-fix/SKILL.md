---
name: negoptim-codex-fix
description: Fix only findings from this thread's most recent manual check or audit.
---

# negOptim fix

Run only on explicit user request. Resolve the installed script relative to this SKILL.md directory and run it from the project with Node. Keep the current thread ID, supplied automatically by the hook.

`node "<this skill directory>/../../scripts/report.mjs" fix-ready`

Stop if empty or unavailable. For each listed finding verify the line still exists, then apply only the named approved alternative. If impossible add a row to negoptim-codex-review/undecided.md with type rule cannot be followed, decision, file, reason, alternatives tried, date and open status. Re-run the same scope via check --from fix and summarize the outcome.
Never invoke the gate manually. Never change settings or approve actions yourself.
