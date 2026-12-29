# negOptim Standards for Codex v0.2.0

A Codex plugin for Salesforce DX projects. It checks changed lines against negOptim standards, supplies Apex and LWC guidance, and guards Salesforce deployments and tests.

**Release candidate.** The automated tests use simulated Salesforce and reviewer responses. Live org validation and live model comparison are still pending.

## Install from GitHub

Use Git, Node.js 24 and a Codex CLI with plugin support. The Windows verification environment used Codex CLI 0.180.0. No Salesforce login or API key is needed to install.

```powershell
codex plugin marketplace add samirmajzoub810/negoptim-codex-marketplace --ref main
codex plugin add negoptim-codex-standards@negoptim-codex
codex plugin list --marketplace negoptim-codex
```

Open a new Codex session and review all six commands in [`/hooks`](https://learn.chatgpt.com/docs/hooks). Trust only the commands you have reviewed. Start a fresh session in a Salesforce DX project and check for the negOptim activation message. A fresh installation can list hooks before they are trusted.

To install from a downloaded release ZIP, extract it and run the following from the folder containing `.agents/plugins/marketplace.json`. Use this alternative in a profile where the marketplace has not already been added.

```powershell
codex plugin marketplace add .
codex plugin add negoptim-codex-standards@negoptim-codex
```

## Before using a project

Installation does not contact a Salesforce org. The plugin recognizes DX projects through `sfdx-project.json`. Project initialization is optional. The [operator guide](plugins/negoptim-codex-standards/README.md) describes the approval modes, validation switches, Git behavior and CI setup.

For a manual policy, run `node "<scripts>/init-project.mjs"` yourself in the intended project with the installed plugin's scripts directory. Add `--auto` only if you want automatic execution of requested actions on verified, unprotected Developer Edition orgs. A successful checked deployment can create a local Git commit for confirmed files. Set `"commitAfterDeploy": false` to disable that behavior.

Set protected UAT and production org IDs in `.negoptim-codex-standards.json`. This protects Developer Edition orgs used for those roles. The settings stay inside each DX project.

| Environment | Deploy and test behavior in Auto |
|---|---|
| Verified, unprotected Developer Edition | Runs without an extra approval |
| UAT, production, other editions or sandboxes | Requires approval for each action |
| Unknown org type with a named target | Requires approval for each action |
| Missing target or conflicting identity | Stops so the target can be identified |

Each approval applies to one action in one thread and expires after ten minutes. The plugin does not publish or contact an org during installation.

## Workflows

Choose `negoptim-codex-check`, `negoptim-codex-fix`, `negoptim-codex-audit` or `negoptim-codex-snapshot` from the skills picker. Ten domain skills cover Apex, data access, async, integrations, LWC, Grid Settings, Toolkit, line validation, legacy UI and metadata. Team reports go in `negoptim-codex-review/`.

The AI reviewer is a separate optional API call using `gpt-6.2-sol` with medium reasoning effort. It requires the dedicated `NEGOPTIM_CODEX_OPENAI_API_KEY`. Review is billable. See the [operator guide](plugins/negoptim-codex-standards/README.md).

## Test an installation

From a source checkout with Python 3.11 or later, use the following command to test the public GitHub installation in a disposable Codex profile. The test compares installed files with the checkout, lists hooks and skills, exercises the installed handlers with synthetic data, then uninstalls the test plugin.

```powershell
python -B -X utf8 tests/install.py --github main
```

For the local package build and public regression suite, run `python -B -X utf8 tools/verify.py --public`. The [release history](CHANGELOG.md) lists changes.

## Uninstall

```powershell
codex plugin remove negoptim-codex-standards@negoptim-codex
codex plugin marketplace remove negoptim-codex
```

Removal leaves project files and earlier Git commits in place.
