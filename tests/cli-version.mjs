// Optional read-only native launcher smoke test. Never supply org arguments here.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {windowsCli} from '../plugins/negoptim-codex-standards/scripts/salesforce.mjs';
import {spawnSync} from '../plugins/negoptim-codex-standards/scripts/process.mjs';
const [exe,...args]=process.platform==='win32'?windowsCli(process.env):['sf'];
const home=fs.mkdtempSync(path.join(os.tmpdir(),'negoptim-codex-cli-'));
try {
    const env={};
    for(const name of ['SystemRoot','SystemDrive','ComSpec','PATH','PATHEXT','WINDIR','ProgramFiles','LANG']) {
        if(process.env[name]) env[name]=process.env[name];
    }
    Object.assign(env,{HOME:home,USERPROFILE:home,TMP:home,TEMP:home,LOCALAPPDATA:home,APPDATA:home,
        XDG_DATA_HOME:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,SF_AUTOUPDATE_DISABLE:'true',SF_REDIRECTED:'1',
        SF_DISABLE_TELEMETRY:'true',SF_TEMP_SHOW_SECRETS:'false',NO_COLOR:'1'});
    const r=spawnSync(exe,[...args,'--version'],{cwd:home,env,timeout:30000,encoding:'utf8',shell:false});
    assert.equal(r.status,0,'Version check failed');
    const version=r.stdout.match(/@salesforce\/cli\/(\d+\.\d+\.\d+)/)?.[1];
    assert.ok(version,'Salesforce CLI version missing');
    console.log('Salesforce CLI',version,'resolved via',args.length?path.basename(args.at(-1)):'sf');
} finally {
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
}
