import fs from 'node:fs';
import path from 'node:path';
import {stateDir,readConfig} from './project.mjs';
import {computeScope} from './scope.mjs';
import {runChecker,packageDirs} from './checks.mjs';
import {changedSinceFinish,remindOnce,changedState,switchedOff,unreviewed} from './review-state.mjs';
import {syncImports} from './kit-css.mjs';
const DOCUMENT = 'add a row to negoptim-codex-review/undecided.md: | <next #> | <the syntax you kept> | rule cannot be followed | <decision id> | <file path> | <why the code needs it> | <each approved option you checked and why it does not fit> | <today> | open |';
export function setImports(root) {
    try {
        const files = computeScope(root, packageDirs(root)).files;
        if (![...(files?.keys() || [])].some((f) => /[\\/]lwc[\\/]/.test(f))) return null;
        const r = syncImports(root, files.keys());
        return r.set.length || r.modules.length ? r : null;
    } catch (error) { throw Error("Unable to prepare shared styles. "+error.message); }
}
const importsText = (r) => [r.set.length ? `the style imports of ${r.set.map((s) => s.name).join(', ')} were set from the classes used` : '', r.modules.length ? `added to the project: ${r.modules.join(', ')}` : ''].filter(Boolean).join('; ');
// What stands in for a checker run when the developer switched the checker off: which code changed, and no findings.
export function notChecked(root) {
    let scope = null;
    try { scope = computeScope(root, packageDirs(root)); } catch { /* then the changed files are unknown */ }
    return { off: true, status: 0, text: '', scope, findings: [], notes: [], undecided: 0, pending: 0 };
}
const ADVICE = 'Errors must be resolved before deployment. Warnings are advisory. Fix the ones you can at their lines with the approved alternative named, without changing other code. '
    + 'If no approved alternative can work here, keep your code, ' + DOCUMENT + ' and continue. '
    + 'Mention what is left in your summary to the developer.';
// The findings at Stop (errors and design warnings, documented cases left out) in the files that changed since the last
// finish, and that Codex was not given before in this session. Counted per rule, file and message, without the line, which moves with every edit. A finding that was fixed is
// forgotten, so it is given again if it comes back.
function newFindings(root, sessionId, r, sending) {
    if (r.status === 3) return []; // the check could not run: keep what is recorded
    const file = path.join(stateDir(root), 'sent-back.json');
    let sent = {};
    try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (s.sessionId === sessionId) sent = s.sent; } catch { /* nothing sent yet */ }
    const touched = changedSinceFinish(root, r.scope?.files);
    const now = {}, given = {}, fresh = [];
    for (const f of r.findings) {
        if (!(f.level === 'ERROR' || /^ui-|-reuse$/.test(f.id)) || f.msg.includes('pending Tech Lead decision')) continue;
        const key = `${f.id}|${f.file}|${f.msg}`;
        now[key] = (now[key] || 0) + 1;
        const known = now[key] <= (sent[key] || 0);
        if (!known && touched.has(f.file)) fresh.push(f);
        if (known || (sending && touched.has(f.file))) given[key] = now[key];
    }
    fs.writeFileSync(file, JSON.stringify({ sessionId, sent: given }));
    return fresh;
}


export function finish(root,sessionId,retry) {
    const cfg=readConfig(root), strict=cfg.enforcement==='block';
    if(strict && retry) return {};
    const styles=setImports(root);
    const note=styles ? importsText(styles)+'. Include new modules in package.xml.\n' : '';
    if(!strict && switchedOff(root).checker) {
        const pending=changedState(root,notChecked(root).scope?.files);
        const text=note+(remindOnce(root,pending,'unchecked-reminder.json')?'Automatic checker off. Use $negoptim-codex-check.':'');
        return text?{systemMessage:text}:{};
    }
    const r=runChecker(root,{trigger:'stop',sessionId});
    if(strict && r.status) return {decision:'block',reason:note+r.text.slice(0,6000)};
    if(r.status===3) return {systemMessage:note+'Check incomplete. '+r.text};
    const fresh=strict?[]:newFindings(root,sessionId,r,!retry);
    if(!retry && fresh.length) return {decision:'block',reason:note+fresh.map(f=>f.level+' ['+f.id+'] '+f.file+':'+f.line+' '+f.msg).join('\n').slice(0,6000)+'\n'+ADVICE};
    let msg=note;
    if(r.status===1) msg+='Resolve remaining errors before deployment. ';
    if(!strict && cfg.aiReview!=='off' && remindOnce(root,unreviewed(root,r.scope?.files)))
        msg+='Pending AI review. Use $negoptim-codex-check when ready.';
    return msg?{systemMessage:msg}:{};
}

export function prepareStyles(root) {
    const changes=setImports(root);
    if(changes?.modules.length) throw Error('Nothing is wrong with your code. '+importsText(changes)+'. Include new modules in package.xml and retry with all required source directories.');
}
