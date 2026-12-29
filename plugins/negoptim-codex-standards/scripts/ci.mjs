// Executed from the base commit with the PR checkout as working directory.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from './process.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)), base=path.resolve(here,'../..');
const ref=process.argv[2];
if(!/^[0-9a-f]{40,64}$/.test(ref || '')) throw Error('Expected a base commit ID.');
const root=process.cwd();
const dirs=JSON.parse(fs.readFileSync(path.join(base,'sfdx-project.json'),'utf8')).packageDirectories.map(d=>d.path);
for(const d of dirs) {
    const r=path.relative(root,fs.realpathSync(path.resolve(root,d)));
    if(r.startsWith('..') || path.isAbsolute(r)) throw Error('Invalid package path.');
}
const r=spawnSync(process.execPath,[path.join(here,'check-standards.mjs'),'--root',root,'--diff',ref,
    '--config',path.join(base,'.negoptim-codex-standards.json'),'--policy-root',base,
    '--log',path.join(process.env.RUNNER_TEMP || root,'negoptim-codex-findings.log'),...dirs.map(d=>path.resolve(root,d))],
    {cwd:root,encoding:'utf8',maxBuffer:32e6});
process.stdout.write(r.stdout||'');process.stderr.write(r.stderr||'');process.exitCode=r.status??2;
