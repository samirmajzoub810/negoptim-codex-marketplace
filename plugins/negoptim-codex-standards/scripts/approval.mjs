import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { stateDir } from './project.mjs';

export const hash = obj => crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
const lifetime = 10 * 60 * 1000;
const location = (root,session) => path.join(stateDir(root),'pending-'+hash(session)+'.json');
const receipt = (root,session,data) => path.join(data,'approval-'+hash([root,session])+'.json');
function read(file) {
    try { return JSON.parse(fs.readFileSync(file,'utf8')); } catch { return null; }
}
function valid(p,now) {
    return !!p && Number.isSafeInteger(p.created) && p.created <= now && now - p.created < lifetime &&
        /^[a-f0-9]{64}$/.test(p.digest) && /^[a-f0-9]{64}$/.test(p.request);
}
export function challenge(root,session,request,digest,summary,now=Date.now()) {
    const code=crypto.randomBytes(8).toString('hex');
    const file=location(root,session);
    const record={code,created:now,request,digest};
    fs.writeFileSync(file+'.'+code,JSON.stringify(record),{mode:0o600,flag:'wx'});
    fs.renameSync(file+'.'+code,file);
    return 'Explicit approval required. '+summary+'\nNo action ran. Ask the developer to send exactly "approve negoptim '+code+
        '" in this thread within 10 minutes, or "deny negoptim '+code+'". Never send it yourself.';
}
// Only called by UserPromptSubmit, never by a model tool or a CLI option.
export function answer(root,session,prompt,data,now=Date.now()) {
    const m=/^(approve|deny) negoptim ([a-f0-9]{16})$/.exec(String(prompt).trim());
    if (!m) return null;
    const file=location(root,session), p=read(file);
    if (!valid(p,now) || p.code!==m[2] || !data) return 'No matching active approval request. Nothing authorized.';
    fs.unlinkSync(file);
    fs.mkdirSync(data,{recursive:true,mode:0o700});
    const out=receipt(root,session,data);
    fs.rmSync(out,{force:true});
    if(m[1]==='deny') return 'Developer declined. Do not retry.';
    fs.writeFileSync(out,JSON.stringify(p),{mode:0o600,flag:'wx'});
    return 'Developer approved one exact request. Retry the unchanged action once.';
}
export function take(root,session,request,data,now=Date.now()) {
    if (!data) return null;
    const file=receipt(root,session,data);
    const claim=file+'.'+crypto.randomUUID();
    try { fs.renameSync(file,claim); } catch { return null; }
    const p=read(claim);
    fs.rmSync(claim,{force:true});
    return valid(p,now) && p.request===request ? {digest:p.digest,expires:p.created+lifetime} : null;
}
export const authorized = (grant,digest,now=Date.now()) => !!grant && grant.digest===digest && grant.expires>now;
