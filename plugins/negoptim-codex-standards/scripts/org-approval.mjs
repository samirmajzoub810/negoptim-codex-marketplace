// Owner-run commands. The Codex hook never invokes these on behalf of the developer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {identify} from './salesforce.mjs';
import {projectRoot} from './project-files.mjs';
import {readConfig} from './project.mjs';

const file=()=>path.join(os.homedir(),'.negoptim-codex','approved-orgs.json');
function load() {
    const p=file();
    return fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):{};
}
export function automatic(cfg,org) {
    if(!org.developer || !org.id) return false;
    if(cfg.mode==='auto') return true;
    if(cfg.mode==='manual') return false;
    return (cfg.mode===undefined || cfg.mode==='approved') && Object.hasOwn(load(),org.id);
}
export function manage(action,target,root,call) {
    const orgs=load();
    if(action==='list') return orgs;
    if(!target || !/^[\w][\w.@+-]*$/.test(target)) throw Error('Specify the exact alias, username or saved ID.');
    if(action==='approve') {
        if(!root) throw Error('Run from a DX project.');
        const org=identify(target,root,readConfig(root),call);
        if(!org.developer) throw Error('Only a verified, unprotected Developer Edition org can be approved.');
        orgs[org.id]={name:target,at:new Date().toISOString()};
    } else if(action==='remove') {
        const ids=Object.keys(orgs).filter(id=>id===target || orgs[id].name===target);
        if(ids.length!==1) throw Error('Use list and remove by exact saved ID.');
        delete orgs[ids[0]];
    } else throw Error('Use list, approve ALIAS or remove ID.');
    fs.mkdirSync(path.dirname(file()),{recursive:true});
    fs.writeFileSync(file(),JSON.stringify(orgs,null,2)+'\n',{mode:0o600});
    return orgs;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
    try {console.log(JSON.stringify(manage(process.argv[2],process.argv[3],projectRoot(process.cwd())),null,2));}
    catch(e) {console.error(e.message);process.exitCode=2;}
}
