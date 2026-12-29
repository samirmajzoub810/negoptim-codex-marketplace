# negOptim Codex operator guide v0.2.0

## Project setup

Install from the Codex marketplace and review the six hooks. Run setup as the developer in the intended Salesforce DX project. Replace `<scripts>` with the absolute path to this plugin's `scripts` directory.

```text
node "<scripts>/init-project.mjs" --auto
```

The optional `--ci` flag creates a separate GitHub pull request workflow and deterministic checker in `.github/workflows/negoptim-codex.yml` and `.negoptim-codex-ci/`. Setup records the existing baseline and known syntax and creates missing files only. Review and commit the settings, baseline, exceptions, known syntax, team reports and any requested CI files together. CI requires the base branch to contain the trusted policy and checker. Review any updates to the CI copy separately.

The following is a manual project policy. Change `manual` to `auto` for unattended actions in verified Developer Edition orgs.

```json
{
  "mode": "manual",
  "protectedOrgs": [],
  "aiReview": "required",
  "enforcement": "advise",
  "rules": {}
}
```

`protectedOrgs` accepts Salesforce org IDs, usernames and aliases. Prefer durable 15- or 18-character org IDs for any Developer Edition org that serves as UAT, staging or production. Such business roles may be invisible in Salesforce edition data. The list only increases protection. A name or alias alone can never establish Developer Edition.

`enabled: false` switches off the standards checks. The Salesforce approval guard still applies. Only a project owner should edit the policy, baseline, approved exceptions and CI. The plugin preserves unrelated settings, hooks, workflows and instructions.

## Deployments, validations and tests

Use one literal request at a time in Codex. The plugin resolves its installed location. Replace placeholders and narrow the scope to the requested work.

```text
node "<scripts>/sf-request.mjs" project deploy start -d force-app/main/default/classes/Invoice.cls -o MyTarget --test-level RunSpecifiedTests --tests InvoiceTest --wait 30
node "<scripts>/sf-request.mjs" project deploy start --dry-run -m ApexClass:Invoice -o MyTarget --wait 30
node "<scripts>/sf-request.mjs" project deploy validate -m ApexClass:Invoice -o MyTarget --test-level RunSpecifiedTests --tests InvoiceTest
node "<scripts>/sf-request.mjs" apex run test -o MyTarget --tests InvoiceTest --code-coverage
node "<scripts>/sf-request.mjs" logic run test --test-category Flow -o MyTarget
```

Quick deployment requires an explicit validation job ID via `project deploy quick --job-id <id> -o MyTarget`. The runner checks the CLI job cache for target conflicts. Only request `agent test run --api-name <name> -o MyTarget` when expressly asked for that specific test. Agent tests can consume credits. The runner supplies a 30-minute wait for tests unless a wait or synchronous execution is specified. Local Jest and deterministic checks have no Salesforce target.

1. The trusted pre-tool hook rewrites a request to the guarded runner. The public request script alone exits without acting. Recognized literal `sf` commands also go through the guard. Shell chains, variables, flag files, conflicting targets, indirect deploy wrappers and unsupported actions are rejected. Keep the task manifest for handoff. Never use it to deploy.
2. The runner resolves the authenticated username using CLI JSON. It makes a fresh [Salesforce query](https://developer.salesforce.com/docs/platform/salesforce-cli-reference/guide/cli_reference_data_query.html) against `Organization` and compares the returned ID to the CLI identity. Only a connected matching org with exact `Developer Edition`, `IsSandbox=false`, null trial expiry and no contradictory scratch, sandbox or protected-role signal can use Auto.
3. The runner passes the verified username explicitly. Unknown types and lookup failures require approval for a named target. An unresolved default needs a named target first. Conflicting identities or an ambiguous quick-deployment job stop the request. Identify the intended org before retrying.
4. When approval is required, show the exact request and wait for the user to send `approve negoptim <code>` or `deny negoptim <code>` as a standalone message in the same thread. The plugin accepts one current request, expires it after ten minutes and consumes approval on use. Deploys that include tests disclose the test flags. A separate test command requires its own authorization.
5. Authorization covers the project, working directory, session, exact arguments, policy and target identity. A deployment also binds package contents and project inputs. Verification runs again after review. A change, expiry or failed review can require another request.
6. Fix a listed violation with an approved alternative and retry. When no approved option fits, record the rule, file, reason and options considered in `negoptim-codex-review/undecided.md`. UI findings warn by default.
7. Check the result. The snapshot advances only for a clean, completed, full-package deploy with unchanged inputs. Validation, quick deployment, partial scope, failed or pending jobs leave the snapshot intact. For a pending or unverified job check status with its ID. Never resubmit or mark a pending job passed.

The policy operates through trusted local Codex hooks and the guarded runner. Codex sandbox permissions, network policy and Salesforce permissions remain in effect. Commands outside Codex, arbitrary executable code, unsupported clients and untrusted hooks are outside this boundary. Restrict production credentials and Salesforce permissions independently. See [hook coverage and limitations](https://learn.chatgpt.com/docs/hooks).

## Daily development

Git projects start at the latest commit. Pre-existing uncommitted work remains in scope until committed separately without further edits. Local commits stay in scope across sessions. Without Git, content changes are checked as whole files.

The ten domain skills include Grid Settings and Toolkit. Before editing, load every matching skill. The plugin asks for confirmation on new public interfaces in patches. It adds missing imported UI modules after edits and synchronizes Base, Table, Form and Box imports before completion and deployment. Review the generated files and include new modules in the task manifest. A pre-deploy addition requires a retry. Stop returns fresh issues once and reminds you about unreviewed code. Compaction resets skill reminders.

By default a verified, checked deployment with stable source can create a local Git commit for confirmed components. It never pushes. Set `"commitAfterDeploy": false` to disable this. Missing component evidence, staged target files and changes during submission require manual review. Inspect the runner result and REVIEW.md before retrying.

### Developer controls

Run these directly from the DX project in your own terminal. The agent cannot grant itself approval.

```text
node "<scripts>/validation-switch.mjs" off ai
node "<scripts>/validation-switch.mjs" on
node "<scripts>/org-approval.mjs" approve DevAlias
node "<scripts>/org-approval.mjs" list
node "<scripts>/org-approval.mjs" remove DevAlias
```

Validation accepts on or off for checker, ai or both. Strict mode ignores local overrides. A manual check still follows project policy. The project mode `approved` or an absent mode uses machine approvals in ~/.negoptim-codex/approved-orgs.json. Manual always asks and Auto applies to all verified unprotected Developer Edition targets. Org eligibility is rechecked each time.

Run grid-org.mjs or boxes-org.mjs only with an authorized target. Alias abbreviations apply to discovery only. Toolkit version detection may submit a dry-run validation for an exact, automatically authorized Developer Edition target. Other targets fall back to custom boxes when layout is unknown.

Find these workflows in the Codex skills picker. Some clients prefix the skill name with `negoptim-codex-standards:`.

| Skill | Behavior |
|---|---|
| `negoptim-codex-check` | Check changed lines and report findings in chat. |
| `negoptim-codex-fix` | Use the last manual check or audit in this thread. Recheck its scope after corrections. |
| `negoptim-codex-audit` | Check complete files only on request. Naming a subfolder or file enables AI. Use `--ai` for full-project AI review. |
| `negoptim-codex-snapshot` | Show the baseline, file count and changed-line count. |

`negoptim-codex-review/REVIEW.md` records the most recent pre-deploy check and any submitted result. `AUDIT.md` records the last explicit audit. `undecided.md` collects new syntax and documented cases. Private state lives under `.negoptim-codex/`. Keep it local and protect the project from untrusted writers.

## Independent review

The reviewer calls the [OpenAI Responses API](https://developers.openai.com/api/docs/models/gpt-6.2-sol) with `gpt-6.2-sol` at medium reasoning effort. The coding session uses the developer's selected Codex model. The separate review has no tools and uses a strict JSON schema. Deterministic checks, org classification, approvals, version checks and the optional CI job use no model.

Set `NEGOPTIM_CODEX_OPENAI_API_KEY` in a trusted process environment only when source sharing and API billing are authorized. Never put the key into a repository or chat. A Codex login alone does not opt in. Review can send relevant standards, changed files with surrounding source, relative paths, checker findings and documented cases to OpenAI. Audits include existing code. The request sets `store: false`. Input screening is limited. Exclude confidential material before opting in. The client uses a conservative USD 3 estimate per invocation and a 480-second time limit. Actual billing and access depend on the account.

The plugin checks rule identifiers, file membership and changed-line quotes. It filters duplicates, baseline issues and approved exceptions. Unproven findings remain advisory. AI cannot approve an org action.

| Project policy | Outcome |
|---|---|
| `aiReview: "required"` and `enforcement: "advise"` | Default. Fixable findings hold deployment. An unavailable check is reported as incomplete. |
| `aiReview: "required"` and `enforcement: "block"` | Also hold deployment if a required check or snapshot is unavailable. |
| `aiReview: "advisory"` | Model findings warn. Deterministic rules remain active. |
| `aiReview: "off"` | Skip external review. |
| `rules` | Per-rule or family settings such as `"ui-*": "warn"` and `"apx-dec": "error"`. |

The Apex parser ships with its [BSD license](scripts/apex-parser.LICENSE.txt).
