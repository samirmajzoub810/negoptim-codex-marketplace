// The org a person means: "QA6" for the alias NEGOPTIM2-QA6. Only for the read-only checks (grid-org.mjs, boxes-org.mjs), after the
// Salesforce CLI did not know the name. Never for a deployment: there the exact name is written in the command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// { name } when exactly one alias contains the word, { names } when several do or none does; null when the name is a known alias
export function meantOrg(word) {
    let names = [];
    try { names = Object.keys(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.sfdx', 'alias.json'), 'utf8')).orgs || {}); } catch { return null; }
    if (!names.length || names.includes(word) || word.includes('@')) return null;
    const parts = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), wanted = parts(word).join('');
    const found = names.filter((n) => /^[\w.@+-]+$/.test(n) && (parts(n).includes(wanted) || parts(n).join('') === wanted));
    return found.length === 1 ? { name: found[0] } : { names: found.length ? found : names };
}
export const unknownOrg = (word, meant) => `There is no org called ${word} on this computer. ${meant.names.length ? `Known names: ${meant.names.join(', ')}. ` : ''}Run this again with the right one, or ask the user which org it is.`;
