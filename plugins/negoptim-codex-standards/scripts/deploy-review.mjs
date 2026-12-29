import {spawnSync} from './process.mjs';
import {fileURLToPath} from 'node:url';
import {runChecker} from './checks.mjs';
import {aiResult, writeReview} from './review-files.mjs';
import {notChecked} from './finish.mjs';
import {switchedOff} from './review-state.mjs';
import {readSession} from './scope.mjs';

export function beforeDeploy(root, session, cfg) {
    if(cfg.enabled===false) return {message:'Standards disabled. Org authorization still applies.',clean:false};
    const started=new Date().toISOString();
    const off=cfg.enforcement==='block'?{}:switchedOff(root);
    const r=off.checker?notChecked(root):runChecker(root,{trigger:'pre',sessionId:session});
    const strict=cfg.enforcement==='block';
    let result=null;
    if(r.status===1) result='skipped';
    else if(r.status===0 && cfg.aiReview!=='off' && !off.ai) {
        result=spawnSync(process.execPath,[fileURLToPath(new URL('./ai-review.mjs',import.meta.url)),root],
            {cwd:root,encoding:'utf8',timeout:500000,maxBuffer:20e6,windowsHide:true,
                env:{...process.env,NEGOPTIM_CODEX_TRIGGER:'pre',NEGOPTIM_CODEX_SESSION_ID:session,NEGOPTIM_CODEX_AUDIT_PATHS:''}});
    }
    const ai=aiResult(root,result,started,cfg,session);
    const report=writeReview(root,{r,ai,started});
    const message=(off.checker?'Automatic checker off. ':'')+(off.ai?'Automatic AI review off. ':'')+report.line+' AI review: '+ai.text+'. '+(r.status===3 ? 'Checker incomplete. ' : '')+
        (r.text || '').slice(0,3500)+'\n'+(ai.status==='fail' ? result.stdout.slice(0,3500) : '');
    if(r.status===1 || ai.status==='fail') throw Error(message+'\nFix only listed changed lines, or document why no approved choice fits in negoptim-codex-review/undecided.md.');
    if(strict && (r.status===3 || (ai.status==='error' && (cfg.aiReview||'required')==='required') || !readSession(root)))
        throw Error(message+'\nStrict policy requires completed checks and a snapshot.');
    return {message,clean:!off.checker && !off.ai && r.status===0 && !['error','fail','advisory'].includes(ai.status)};
}
