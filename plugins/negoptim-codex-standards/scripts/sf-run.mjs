// Invoked only by the local PreToolUse rewrite. No shell, provider selector or
// test-only environment escape hatch. Tests inject an in-memory CLI at the module boundary.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash,challenge,authorized} from './approval.mjs';
import {sf,identify,parseArgs,quickTarget} from './salesforce.mjs';
import {projectRoot,sourceHash,inside} from './project-files.mjs';
import {stateDir,readConfig} from './project.mjs';
import {beforeDeploy} from './deploy-review.mjs';
import {recordDeployResult} from './review-files.mjs';
import {prepareStyles} from './finish.mjs';
import {automatic} from './org-approval.mjs';
import {commitDeployed} from './deploy-commit.mjs';
import {changedState} from './review-state.mjs';
import {notChecked} from './finish.mjs';
import {startSession,readSession} from './scope.mjs';
import {packageDirs,runChecker} from './checks.mjs';

export const requestKey=(root,cwd,session,argv)=>hash(['sf',root,cwd,session,argv]);
// A completed test job may still contain individual failed assertions.
function agentStats(result) {
    const cases=Array.isArray(result?.testCases)?result.testCases:[];
    let failed=0, verified=0;
    for(const tc of cases) {
        const scores=Array.isArray(tc?.testScorerResults) ? tc.testScorerResults.map(s=>{
            try {
                const r=s?.scorerResponse;
                return (typeof r==='string'?JSON.parse(r):r)?.status;
            } catch {return undefined;}
        }) : Array.isArray(tc?.testResults) ? tc.testResults.filter(x=>x?.name!=='output_latency_milliseconds')
            .map(x=>x?.status==='ERROR'?'ERROR':x?.result) : [];
        if(tc?.status==='ERROR' || scores.some(x=>x==='FAIL' || x==='ERROR')) failed++;
        else if(scores.length && scores.every(x=>x==='PASS')) verified++;
    }
    return {count:cases.length,failed,passed:verified>0 && verified===cases.length && result?.status==='COMPLETED'};
}
function outcome(action,r) {
    let json;
    try {json=JSON.parse(r.stdout);} catch { /* never echo opaque CLI output */ }
    const result=json?.result;
    const summary=result?.summary;
    const agent=action.kind==='agent-test'?agentStats(result):null;
    const failure = agent?.failed>0 || !!r.error || r.status!==0 || json?.status!==0 || result?.success===false ||
        Number(result?.numberComponentErrors)>0 || Number(result?.numberTestErrors)>0 ||
        Number(summary?.failing)>0 || /^(Failed|Canceled|Error|FailedToCompile)$/i.test(result?.status || summary?.outcome);
    const passed = action.deployment ? result?.success===true && result?.status==='Succeeded' && result?.done===true :
        agent ? agent.passed : /^(Passed|Succeeded)$/i.test(summary?.outcome || result?.status);
    const status=failure?'failed':passed?'succeeded':'pending or unverified';
    const job = result?.id || result?.runId || summary?.testRunId || result?.testRunId || (typeof result==='string'?result:'');
    const id = /^[a-zA-Z0-9]{15,18}$/.test(job) ? job : '';
    const issues=[].concat(result?.details?.componentFailures || [],result?.details?.runTestResult?.failures || [],
        (Array.isArray(result?.tests) ? result.tests.filter(t=>t.Outcome==='Fail') : []));
    const notes=issues.slice(0,10).map(o=>[o.fullName || o.name || o.MethodName, o.lineNumber,o.problem || o.message || o.Message].filter(Boolean).join(' '));
    if(failure && !notes.length) notes.push(json?.message || 'Salesforce CLI failed or timed out. Verify status before retrying.');
    const safe=s=>String(s).replace(/(?:accessToken|refreshToken|password|sfdxAuthUrl|Bearer|force:\/\/|00D\w+!)[^\n]*/gi,'[redacted]').slice(0,500);
    return {status,id,checkOnly:result?.checkOnly,componentErrors:result?.numberComponentErrors,
        testFailures:agent?.failed ?? result?.numberTestErrors ?? summary?.failing,tests:agent?.count ?? summary?.testsRan ?? result?.numberTestsCompleted,
        details:notes.map(safe)};
}

export function runAction({cwd,root,session,argv,grant},call=sf,lookup=quickTarget) {
    if(!session || !root || projectRoot(cwd)!==root) throw Error('Real Salesforce DX project and Codex session required.');
    const action=parseArgs(argv);
    const cfg=readConfig(root);
    const request=requestKey(root,cwd,session,argv);
    const snapshot=()=>action.deployment ? sourceHash(root,cwd,action.dirs) : hash(cfg);
    if(action.deployment && cfg.enabled!==false) prepareStyles(root);
    const initial=snapshot();
    // Check authorization before spending review tokens or changing the last report.
    const verify=()=>{
        const org=identify(action.target,cwd,cfg,call);
        if(action.kind==='quick') {
            const cached=lookup(action.job);
            if(cached && cached!==org.resolved) {
                const other=identify(cached,cwd,cfg,call);
                if(!org.id || org.id!==other.id || org.resolved!==other.resolved)
                    throw Error('Quick deploy job points to a different or unverified org. No job submitted. Select the matching target and request approval.');
                if(!other.developer) {org.developer=false;org.type=other.type;}
            }
            org.cachedTarget=cached;
        }
        return org;
    };
    const org=verify();
    const digest=hash([request,org,initial,cfg]);
    const label=org.target+' ['+org.type+', org '+(org.id || 'unverified')+']';
    const human=!!grant || !automatic(cfg,org);
    if(human && !authorized(grant,digest)) {
        const summary=action.args.join(' ')+' on '+label+'.'+(action.kind==='agent-test'?' Agent testing may consume credits.':'');
        throw Error(challenge(root,session,request,digest,summary));
    }
    if(human) {
        // Prevent replay of even a captured rewritten command after the hook consumed the receipt.
        const marker=path.join(stateDir(root),'spent-'+hash([grant.digest,grant.expires])+'.json');
        try { fs.writeFileSync(marker,JSON.stringify({expires:grant.expires}),{flag:'wx'}); }
        catch { throw Error('Approval already consumed or unavailable. Request approval again.'); }
    }
    const checked=action.deployment ? beforeDeploy(root,session,cfg) : null;
    if(action.deployment) {
        const verified=verify();
        if((!human && !automatic(cfg,verified)) || hash(verified)!==hash(org) || (human && !authorized(grant,digest))) {
            const next=hash([request,verified,initial,cfg]);
            throw Error(challenge(root,session,request,next,'Target changed or approval expired. '+action.args.join(' ')+' on '+verified.target+' ['+verified.type+', org '+(verified.id || 'unverified')+'].'));
        }
    }
    if(snapshot()!==initial || hash(readConfig(root))!==hash(cfg)) throw Error('Source or policy changed. Re-run checks and obtain a fresh approval.');
    if(action.kind==='quick' && lookup(action.job)!==org.cachedTarget)
        throw Error('Quick deploy target changed. Recheck the validation job.');
    const args=[...action.args,'--target-org',org.resolved];
    const state=()=>changedState(root,notChecked(root).scope?.files);
    const seen=checked?state():{};
    const r=call(args,cwd,60*60*1000);
    const result=outcome(action,r);
    let reset=false,commit=null,unchecked=[];
    if(action.deployment && cfg.enabled!==false) {
        let stable=false;
        try {stable=initial===snapshot();} catch { /* deleted paths remain pending */ }
        if(!stable) {
            let after={};
            try {after=state();} catch { /* record incomplete comparison */ }
            unchecked=[...new Set([...Object.keys(seen),...Object.keys(after)])].filter(p=>seen[p]!==after[p]);
            if(!unchecked.length) unchecked=['Source or policy changed during the command'];
        }
        recordDeployResult(root,{...result,unchecked,kind:action.kind==='validation'?'validation':'deployment'});
        if(action.kind==='deploy' && result.status==='succeeded' && result.checkOnly===false &&
           stable && checked.clean && readSession(root)?.git && cfg.commitAfterDeploy!==false) {
            try {
                const details=JSON.parse(r.stdout).result.details;
                const components=[].concat(details?.componentSuccesses||[]).filter(c=>c?.fileName && c.fileName!=='package.xml')
                    .map(c=>({name:String(c.fullName||''),file:c.fileName.replaceAll('\\','/').replace(/^unpackaged\//,'')}));
                const dirs=action.dirs.length?action.dirs.map(d=>path.relative(root,path.resolve(cwd,d))||'.'):packageDirs(root);
                commit=commitDeployed(root,dirs,org.target,result.id,components);
            } catch {commit={problem:'Commit unavailable. Check Git status before committing manually.'};}
        }
        // Partial or quick deployments cannot prove all pending edits shipped.
        if(action.kind==='deploy' && result.status==='succeeded' && result.checkOnly===false &&
            checked.clean && !commit?.problem && stable && initial===snapshot() && packageDirs(root).every(p=>action.dirs.some(d=>inside(path.resolve(cwd,d),path.resolve(root,p)))) &&
            runChecker(root,{trigger:'post',sessionId:session}).status===0) {
            startSession(root,{force:true,dirs:packageDirs(root),sessionId:session,reason:'deploy'});
            reset=true;
        }
    }
    const event={at:new Date().toISOString(),session,action:action.kind,orgId:org.id,type:org.type,
        authorization:human?'explicit':'auto',status:result.status,job:result.id,reset,commit,unchecked};
    fs.appendFileSync(path.join(stateDir(root),'actions.jsonl'),JSON.stringify(event)+'\n');
    return {...event,review:checked?.message,...result};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
    try {
        const input=JSON.parse(Buffer.from(process.argv[2],'base64url').toString());
        if(fs.realpathSync(process.cwd())!==input.cwd) throw Error('Working directory changed. Run the request from the current DX project.');
        const result=runAction(input);
        console.log(JSON.stringify(result,null,2));
        process.exitCode=result.status==='succeeded'?0:result.status==='failed'?1:3;
    } catch(e) {
        console.error('negOptim Codex: '+e.message); process.exitCode=2;
    }
}
