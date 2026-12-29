---
name: negoptim-codex-check
description: Run the negOptim checks and independent AI review for changed Salesforce lines.
---

# negOptim check

Run only on explicit user request. Resolve the installed script relative to this SKILL.md directory and run it from the project with Node. Keep the current thread ID, supplied automatically by the hook.

`node "<this skill directory>/../../scripts/report.mjs" check`

Show a short summary and open items. Do not fix or audit anything.
Never invoke the gate manually. Never change settings or approve actions yourself.
