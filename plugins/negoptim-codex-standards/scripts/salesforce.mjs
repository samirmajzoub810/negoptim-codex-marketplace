// Salesforce CLI v2 only. Never dispatch user strings through a shell.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from './process.mjs';

function installedCli() {
    return process.platform==='win32' ? windowsCli(process.env) : ['sf'];
}

export function windowsCli(env) {
    // The native installer forwards through two cmd shims. Invoke its Node entry
    // point directly so no shell expands CLI arguments or substitutes redirects.
    const local = env.LOCALAPPDATA && path.isAbsolute(env.LOCALAPPDATA) ? path.join(env.LOCALAPPDATA, 'sf', 'client') : null;
    const roots = [path.join(env.ProgramFiles || 'C:/Program Files', 'sf', 'client')];
    if(local) try {
        const version = fs.readFileSync(path.join(local, 'bin', 'sf.cmd'), 'utf8').match(/\.\.\\([\w.-]+)\\bin\\sf\.cmd/i)?.[1];
        if (version && !version.includes('..')) roots.unshift(path.join(local, version));
    } catch { /* unversioned install */ }
    if(local) roots.push(local);
    for (const dir of roots) {
        const node = path.join(dir, 'bin', 'node.exe');
        if (!path.isAbsolute(node) || !fs.existsSync(node)) continue;
        // The native shim passes "bin/run" to Node, which also resolves a file named run.js.
        for(const name of ['run.js','run']) {
            const entry=path.join(dir,'bin',name);
            if(fs.existsSync(entry) && fs.statSync(entry).isFile()) return [node,'--no-deprecation',entry];
        }
    }
    if(env.APPDATA && path.isAbsolute(env.APPDATA)) {
        const npm = path.join(env.APPDATA, 'npm', 'node_modules', '@salesforce', 'cli', 'bin', 'run.js');
        if (fs.existsSync(npm)) return [process.execPath, npm];
    }
    throw Error('Salesforce CLI v2 entry point unavailable.');
}

export function sf(args, cwd, timeout = 60000) {
    const [bin, ...prefix] = installedCli();
    const env = { ...process.env, SF_DISABLE_TELEMETRY: 'true', SF_AUTOUPDATE_DISABLE: 'true', SF_REDIRECTED: '1' };
    const privateKeys=new Set(['SF_TEMP_SHOW_SECRETS','OPENAI_API_KEY','NEGOPTIM_CODEX_OPENAI_API_KEY','NODE_OPTIONS','SF_ORG_API_VERSION']);
    for(const k of Object.keys(env)) if(privateKeys.has(k.toUpperCase())) delete env[k];
    env.SF_TEMP_SHOW_SECRETS='false';
    return spawnSync(bin, [...prefix, ...args, '--json'], {
        cwd, encoding:'utf8', env, timeout, maxBuffer:32e6, windowsHide:true, shell:false, stdio:['ignore','pipe','pipe']
    });
}

// No raw org display payload is returned to the user or included in project logs.
export function queryCli(call, args, cwd) {
    try {
        const r = call(args, cwd);
        if (r.error || r.status !== 0) return null;
        const v = JSON.parse(r.stdout);
        return v.status === 0 ? v.result : null;
    } catch { return null; }
}
const orgId = x => typeof x === 'string' && /^00D[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(x);
const targetName = x => typeof x === 'string' && /^[A-Za-z0-9_][\w.+@-]{0,254}$/.test(x);
const protectedName = x => /(?:uat|prod(?:uction)?|preprod|sandbox)(?:[^a-z]|$)|(?:^|[^a-z])(?:live|staging)(?:[^a-z]|$)/i.test(x || '') || /(?:^|[^a-z])(?:UAT|Prod|PROD|Production)(?=[A-Z][a-z])/.test(x || '');
export function identify(target, cwd, cfg, call = sf) {
    if (target && !targetName(target)) throw Error('Specify one literal Salesforce username or alias.');
    const display = queryCli(call, ['org','display', ...(target ? ['--target-org', target] : [])], cwd);
    const user = targetName(display?.username) && display.username.includes('@') ? display.username : null;
    const id = orgId(display?.id) ? display.id.slice(0,15) : null;
    if (!target && (!user || !id)) throw Error('Default org is unresolved. Specify --target-org to request approval for a named org.');
    const resolved = user || target;
    const base = { target:target || '(default)', resolved, id, type:'unknown', developer:false };
    if (!user || !id) return base;
    const result = queryCli(call, ['data','query','--target-org',user,'--query',
        'SELECT Id, Name, OrganizationType, IsSandbox, TrialExpirationDate FROM Organization LIMIT 1'], cwd);
    const rec = result?.records?.[0];
    if (!Array.isArray(result?.records) || result.records.length !== 1 || result.totalSize !== 1 ||
        result.done !== true || !orgId(rec?.Id)) return base;
    if (rec.Id.slice(0,15) !== id) throw Error('Org identity changed during verification. Reconnect the intended target and request approval again.');
    const roles = cfg.protectedOrgs ?? [];
    if (!Array.isArray(roles) || roles.some(x => typeof x !== 'string' || !x.trim())) throw Error('Invalid protectedOrgs. Require a list of org IDs, usernames or aliases.');
    if ((display.alias!=null && typeof display.alias !== 'string') || (rec.Name!=null && typeof rec.Name!=='string')) return base;
    const names = [target,user,display.alias,rec.Name].filter(x=>typeof x === 'string');
    const protectedRole = names.some(protectedName) || roles.some(x=>orgId(x) ? x.slice(0,15) === id : names.some(n=>n.toLowerCase() === x.toLowerCase()));
    const scratch = display.devHubId || display.devHubUsername || display.isScratchOrg || display.isScratch ||
        display.expirationDate || display.scratchOrgInfo || display.isSandbox || /(?:\.sandbox\.|\.scratch\.|--[a-z0-9]+\.sandbox\.)/i.test(display.instanceUrl || '');
    let type = 'unknown';
    if (protectedRole) type = 'protected UAT/production target';
    else if (rec.IsSandbox === true) type = 'sandbox / possible UAT';
    else if (scratch || rec.TrialExpirationDate) type = 'scratch, sandbox or trial';
    else if (rec.IsSandbox === false && rec.TrialExpirationDate === null && display.connectedStatus === 'Connected') {
        if (rec.OrganizationType === 'Developer Edition') type = 'Developer Edition';
        else if (typeof rec.OrganizationType === 'string' && rec.OrganizationType.trim()) type = 'non-Developer / possible production';
    }
    return {...base, type, developer:type === 'Developer Edition'};
}

// plugin-deploy-retrieve 3.24.54 resolves quick deploys from this global cache
// BEFORE honoring --target-org. Never expose other jobs or any cached values.
export function quickTarget(job,cache=path.join(os.homedir(),'.sf','deploy-cache.json')) {
    let entries;
    try { entries=JSON.parse(fs.readFileSync(cache,'utf8')); }
    catch(e) {
        if(e.code==='ENOENT') return null;
        throw Error('Cannot verify the quick deployment cache. Revalidate with an explicit source scope.');
    }
    if(!entries || Array.isArray(entries) || typeof entries!=='object') throw Error('Invalid quick deployment cache.');
    const keys=Object.keys(entries).filter(x=>job.length===15?x.startsWith(job):x===job);
    if(!keys.length) return null;
    const target=entries[keys[0]]?.['target-org'];
    if(keys.length!==1 || !targetName(target)) throw Error('Ambiguous quick deployment job. Revalidate the specific target.');
    return target;
}

// Parse a small, audited grammar. Reject extra commands, hidden flag files,
// conflicting targets, unscoped deploys, and options which could select a different job.
const commands = [
    ['project deploy start','deploy'], ['project deploy validate','validation'], ['project deploy quick','quick'],
    ['apex run test','test'], ['logic run test','test'], ['agent test run','agent-test']
];
const aliases = new Map([
    ['deploy metadata validate','project deploy validate'], ['deploy metadata quick','project deploy quick'],
    ['deploy metadata','project deploy start'], ['force apex test run','apex run test']
]);
const values = new Map(Object.entries({
    '-o':'--target-org','-u':'--target-org','--targetusername':'--target-org','-d':'--source-dir','-m':'--metadata',
    '-l':'--test-level','-t':'--tests','-w':'--wait','-i':'--job-id','-n':'--class-names','-s':'--suite-names'
}));
const options = new Set(['--target-org','--source-dir','--metadata','--test-level','--tests','--wait','--job-id',
    '--class-names','--suite-names','--test-category','--result-format','--api-name','--test-runner','--api-version','--poll-interval']);
const toggles = new Set(['--dry-run','--async','--synchronous','--code-coverage','--detailed-coverage','--concise','--verbose',
    '--ignore-conflicts','--ignore-warnings','--json']);
export function parseArgs(argv) {
    if (!Array.isArray(argv) || argv.some(a => typeof a !== 'string' || !a || /[\0\r\n]/.test(a))) throw Error('Malformed Salesforce command.');
    const args=[...argv];
    const verb=[];
    while (args.length && !args[0].startsWith('-')) verb.push(...args.shift().toLowerCase().split(':'));
    const key=verb.join(' ');
    const pair=commands.find(([n])=>n===(aliases.get(key) || key));
    if (!pair) throw Error('Unsupported Salesforce action. Use project deploy start/validate/quick, apex run test, logic run test or agent test run. Other org writes require separate human authorization outside this runner.');
    let [name,kind]=pair;
    const flags=[], seen=new Set(), dirs=[];
    const specific=kind==='test'?{'-i':'--poll-interval','-r':'--result-format','-c':'--code-coverage','-y':'--synchronous','-v':'--detailed-coverage'}:
        kind==='agent-test'?{'-n':'--api-name','-r':'--result-format'}:{'-c':'--ignore-conflicts','-g':'--ignore-warnings','-a':'--api-version'};
    let target, job;
    while(args.length) {
        const item=args.shift();
        const [short,inline]=item.split(/=(.*)/s);
        const flag=Object.hasOwn(specific,short) ? specific[short] : (values.get(short) || short);
        if (seen.has(flag) && !['--tests','--class-names','--suite-names','--metadata','--source-dir'].includes(flag))
            throw Error('Duplicate Salesforce flag: '+flag);
        seen.add(flag);
        if(toggles.has(flag) && inline===undefined) {
            if(flag==='--dry-run') {
                if(kind!=='deploy') throw Error('Use --dry-run only with project deploy start.');
                kind='validation';
            }
            if(flag!=='--json') flags.push(flag);
        } else if (options.has(flag)) {
            const v=inline ?? args.shift();
            if (!v || v.startsWith('-') || !/^[\w./:@,+\\ *-]+$/.test(v) || v!==v.trim()) throw Error('Use one literal value per flag: '+flag);
            if (flag==='--target-org') {
                if(!targetName(v)) throw Error('Invalid Salesforce target.');
                target=v;
            } else {
                if(flag==='--source-dir') dirs.push(v);
                if(flag==='--job-id' && !/^0Af[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/.test(v)) throw Error('Use an explicit validation job ID.');
                if(flag==='--job-id') job=v;
                flags.push(flag,v);
            }
        } else throw Error('Unsupported Salesforce flag: '+short+'. Use explicit source or metadata scope and an explicit target.');
    }
    if (kind==='quick' && !seen.has('--job-id')) throw Error('Quick deploy requires a specific --job-id.');
    if (['deploy','validation'].includes(kind) && !dirs.length && !seen.has('--metadata')) throw Error('Specify --source-dir or --metadata. Never deploy the task manifest.');
    if(kind==='agent-test' && !seen.has('--api-name')) throw Error('Agent tests require an explicit --api-name.');
    // The CLI otherwise returns a run ID immediately for asynchronous tests.
    if(['test','agent-test'].includes(kind) && !seen.has('--wait') && !seen.has('--synchronous')) flags.push('--wait','30');
    return { kind, target, dirs, job, args:[...name.split(' '),...flags], deployment:['deploy','validation','quick'].includes(kind) };
}
