// Deliberate fail-closed placeholder. A trusted Codex PreToolUse hook rewrites
// a literal request into the guarded runner with the active thread identity.
console.error('Salesforce action not executed. Install the local negOptim Codex plugin and review its hooks. Use one literal command.');
process.exitCode = 2;
