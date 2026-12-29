---
name: negoptim-codex-audit
description: Audit whole Salesforce files or folders when explicitly requested.
---

# negOptim audit

Run only on explicit user request. Resolve the installed script relative to this SKILL.md directory and run it from the project with Node. Keep the current thread ID, supplied automatically by the hook.

`node "<this skill directory>/../../scripts/report.mjs" audit`

Append only the requested relative paths as individually quoted arguments. A named subfolder or file enables AI, as does --ai. Without paths audit all package directories with the scanner only unless --ai is specified. Show counts, rules and negoptim-codex-review/AUDIT.md. Do not fix.
Never invoke the gate manually. Never change settings or approve actions yourself.
