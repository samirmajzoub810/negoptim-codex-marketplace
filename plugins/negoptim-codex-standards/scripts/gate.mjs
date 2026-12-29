const wantsBoxes = (p) => /\bn?-?toolkit\b|\bindicators?[\s_-]*box(es)?\b|\baggregate[\s_-]*box(es)?\b|\bKPIs?\b|(?<!\b(?:text|check|combo|list|dialog|input|search|mail)[\s_-]?)\bboxes\b/i.test(p);
import {finish,notChecked} from './finish.mjs';
import {changedSinceFinish} from './review-state.mjs';
import {packageDirs} from './checks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {hash,challenge,answer,take,authorized} from './approval.mjs';
import {guidance,interfaces,patchFiles,reset,scripts} from './context.mjs';
import {projectRoot,inside} from './project-files.mjs';
import {findRoot,readConfig} from './project.mjs';
import {requestKey} from './sf-run.mjs';
import {parseArgs} from './salesforce.mjs';
import {startSession,readSession} from './scope.mjs';
import {ensureReviewFiles} from './review-files.mjs';
import {addMissingModules} from './ui-kit.mjs';

const output=(hookEventName,additionalContext,rest={})=>({hookSpecificOutput:{hookEventName,...(additionalContext?{additionalContext}:{}),...rest}});
const deny=message=>({...output('PreToolUse','',{permissionDecision:'deny',permissionDecisionReason:message}),systemMessage:message});
const protectedFile=/(^|[\\/])(?:\.negoptim-codex-ci[\\/]|\.github[\\/]workflows[\\/]negoptim-codex\.yml|\.negoptim-codex(?:[\\/]|$|-[\w-]+\.json)|negoptim-codex-review[\\/](?:REVIEW|AUDIT)\.md|\.codex[\\/](?:config\.toml|hooks\.json)|\.agents[\\/]plugins[\\/]marketplace\.json|negoptim-codex-standards[\\/](?:scripts|hooks|skills)[\\/])/i;
const sfPattern=/(?:^|[^a-z0-9_-])(?:sf|sfdx)(?:\.(?:cmd|exe|ps1))?(?=["'\s:;&|]|$)|@salesforce[\\/]cli\b|force:(?:source|apex|mdapi|data):|sf-request\.mjs\b/i;
const direct=/\b(?:org-approval|validation-switch|sf-run|gate|approval|deploy-review|salesforce|init-project)\.mjs\b|--update-baseline|(?:^|[\\/\s])deploy\.(?:m?js|ps1|cmd|sh|bat)\b/i;
const readOnly=/^(?:org (?:list|display)|project (?:deploy (?:report|preview)|retrieve (?:start|preview|report))|apex get test|logic get test|agent test resume|data (?:query|get record)|sobject (?:list|describe)|config (?:list|get)|alias list|version|help|--version)(?: |$)/i;
function literalWords(s) {
    if (/[\r\n|;&<>$%!^\x60]/.test(s.replace(/^\s*&\s+/,''))) throw Error('Run one literal Salesforce command at a time without shell expansions.');
    const words=s.trim().replace(/^&\s+/,'').match(/"[^"]*"|'[^']*'|[^\s"']+/g) || [];
    if(words.join(' ').replace(/\s+/g,' ')!==s.trim().replace(/^&\s+/,'').replace(/\s+/g,' ')) throw Error('Use separate literal Salesforce arguments.');
    return words.map(t=>/^['"]/.test(t)?t.slice(1,-1):t);
}
function requestArgs(cmd) {
    const words=literalWords(cmd);
    if(/(?:^|[\\/])node(?:\.exe)?$/i.test(words[0]) && /(?:^|[\\/])sf-request\.mjs$/i.test(words[1])) return words.slice(2);
    if(/^(?:sf|sfdx)(?:\.(?:cmd|exe|ps1))?$/i.test(words[0])) {
        const args=words.slice(1);
        if(/^org display(?: |$)/.test(args.join(' '))) throw Error('Raw org display can expose credentials. Use the guarded request for target verification.');
        if(readOnly.test(args.join(' ')) || args.length===1 && args[0]==='--help') return null;
        return args;
    }
    throw Error('Use sf-request.mjs with a literal command. Salesforce wrappers and indirect shell commands are not supported.');
}

function rewrite(root,cwd,session,argv,data) {
    parseArgs(argv);
    if(!root || !session) return deny('Salesforce actions need a Codex session and an identified DX project. No action authorized.');
    const grant=take(root,session,requestKey(root,cwd,session,argv),data);
    const payload=Buffer.from(JSON.stringify({root,cwd,session,argv,grant})).toString('base64url');
    const tool=path.join(scripts,'sf-run.mjs').replace(/\\/g,'/');
    if(/["$\x60%!\r\n]/.test(tool)) throw Error('Unsupported plugin location.');
    return output('PreToolUse','',{permissionDecision:'allow',updatedInput:{command:'node "'+tool+'" '+payload}});
}

function pre(input,root,cwd,session,data,active) {
    const tool=input.tool_name, cmd=input.tool_input?.command || '';
    if(tool==='apply_patch') {
        const files=patchFiles(cmd);
        if(!files.length) return deny('Cannot inspect this patch. Use a standard Codex patch.');
        if(files.some(f=>[f.name,f.old].filter(Boolean).some(p=>protectedFile.test(path.resolve(cwd,p)))))
            return deny('Standards policy, plugin, approval state and generated reports are owner-controlled.');
        if(!active) return {};
        const api=interfaces(files);
        if(api.length) {
            if(!session) return deny('A Codex session is required for public API confirmation.');
            const request=hash(['patch',root,cwd,session,cmd]);
            if(!authorized(take(root,session,request,data),request))
                return deny(challenge(root,session,request,request,'Public API edit: '+api.join(', ')+'.'));
        }
        return output('PreToolUse',guidance(root,session,files));
    }
    if(tool!=='Bash') {
        if(/^mcp__/i.test(tool)) {
            const salesforce=/(?:salesforce|__sf(?:dx)?__|apex|agentforce|mulesoft_dx|[._-]metadata)/i.test(tool);
            const write=/(?:deploy|(?:run|execute|start|launch|submit).*test|test.*(?:run|start|execute)|execute.*(?:apex|anonymous)|(?:create|delete|update|upsert|write|insert|apply|push|publish|validate|activate|run.*apex|invoke))/i.test(tool);
            if(salesforce && write || active && /deploy|(?:run|execute|start).*?(?:apex|flow|agent).*?test/i.test(tool))
                return deny('Use the guarded Salesforce CLI workflow. No Salesforce action is authorized through this tool.');
        }
        return {};
    }
    if(root && /\b(?:npm|pnpm|yarn|bun|make|npx|task|gulp|ant|gradle)\b[^;&|\r\n]*\b(?:deploy\w*|validate[-_:](?:org|deploy|sf|metadata)|(?:test|run)[-_:](?:apex|flow|agent|sf|salesforce|org)|(?:apex|flow|agent|sf|salesforce|org)[-_:]tests?)\b/i.test(cmd))
        return deny('Use one guarded request for each Salesforce deployment or test. Package scripts cannot verify the org.');
    if(direct.test(cmd) && !/^(?:cat|Get-Content|rg) [^;&|><\n]+$/i.test(cmd)) return deny('Use the public negOptim Codex entry points. The runner and state are controlled by trusted hooks.');
    if(/\.negoptim-codex|negoptim-codex-review[\\/](?:REVIEW|AUDIT)\.md|\.codex[\\/](?:config\.toml|hooks\.json)|approval-\w+\.json|negoptim-codex-standards[\\/](?:scripts|hooks|skills)/i.test(cmd)
        && /(?:>|(?:^|\s)(?:rm|mv|cp|tee|del|sed|perl|touch|truncate|chmod|copy|move|ren|(?:Set|New|Add|Clear|Remove|Copy|Rename|Move)-Item|(?:Set|Add|Clear)-Content|Out-File)\b|writeFile|write_text|write_bytes|unlink|WriteAll)/i.test(cmd))
        return deny('Only a developer may change the negOptim Codex policy and internal files.');
    if(root && session && /^(?:node(?:\.exe)?|".*?[\\/]node\.exe")\s+["']?[^"';&|]*[\\/]report\.mjs["']?\s+/i.test(cmd)) {
        const words=literalWords(cmd);
        const file=path.resolve(cwd,words[1]);
        if(file===path.join(scripts,'report.mjs')) {
            if(!/^[a-z0-9_-]+$/i.test(session) || words.includes('--session') || words.includes('--root'))
                return deny('Use the active thread and project for manual checks.');
            return output('PreToolUse','',{permissionDecision:'allow',updatedInput:{command:cmd.trim()+' --session '+session}});
        }
    }
    if(sfPattern.test(cmd)) {
        const argv=requestArgs(cmd);
        if(argv) return rewrite(root,cwd,session,argv,data);
    }
    return {};
}
export function hook(input,data=process.env.PLUGIN_DATA) {
    const event=input.hook_event_name, session=input.session_id;
    const cwd=fs.realpathSync(input.cwd || process.cwd());
    const root=projectRoot(cwd);
    const active=root && findRoot(cwd)===root;
    if(event==='PreToolUse') return pre(input,root,cwd,session,data,active);
    if(!root || !session) return {};
    if(event==='UserPromptSubmit') {
        const msg=answer(root,session,input.prompt,data);
        if(msg) return {...output(event,msg),systemMessage:msg};
        const hints=[];
        if(active && /grid[\s_-]*(?:settings?|templates?)/i.test(input.prompt)) hints.push('Load $negoptim-codex-grid-settings before asking questions or writing a table.');
        if(active && wantsBoxes(input.prompt||'')) hints.push('Load $negoptim-codex-toolkit before asking questions or writing boxes.');
        if(hints.length) return output(event,hints.join(' '));
        if(active && /\b(?:deploy|validate|run .*tests?|salesforce|apex|lwc|soql|metadata)\b/i.test(input.prompt || ''))
            return output(event,'Use the negoptim-codex skills for all relevant areas. For deployments and org tests use node "'+path.join(scripts,'sf-request.mjs')+'" followed by sf arguments without the sf prefix. Pass through approval requests exactly and wait for the developer.');
        return {};
    }
    if(!active) return {};
    if(event==='SessionStart') {
        reset(root,session);
        const s=(['compact','resume'].includes(input.source) && readSession(root)) || startSession(root,{sessionId:session,dirs:packageDirs(root)});
        if(!['resume','compact'].includes(input.source)) changedSinceFinish(root,notChecked(root).scope?.files);
        ensureReviewFiles(root);
        const own=Object.keys(s.own||{}).length;
        const mode=({auto:'Auto for verified Developer Edition only',manual:'manual approval'})[readConfig(root).mode] || 'manual unless a verified Developer Edition org has machine approval';
        return {...output(event,'negOptim Salesforce standards apply to lines changed since commit '+(s.baseline||s.startedAt)+'. Use the negoptim-codex skills, load all relevant rules before editing, maintain the task manifest and check changed lines only. Org actions: '+mode+'. Use node "'+path.join(scripts,'sf-request.mjs')+'" followed by Salesforce arguments. Only run requested work and use explicit source scope. Agent tests may consume credits and require a specific user request. Check each result. Fix approved violations and retry after correction, or document why none fits. Do not repeat a pending job or claim it succeeded. Never run an alternate deploy or test path. Ask the developer for the exact approval text if requested. Never approve for them.'),systemMessage:'negOptim Codex active ('+mode+'). Reports in negoptim-codex-review/.'+(own?' '+own+' pre-existing files in scope. Commit unchanged personal work separately to exclude it.':'')};
    }
    if(event==='PostCompact') {reset(root,session);return {};}
    if(event==='PostToolUse') {
        const patch=input.tool_name==='apply_patch';
        if(!patch) return {};
        const files=patchFiles(input.tool_input?.command || '').map(f=>path.resolve(cwd,f.name))
            .filter(f=>inside(root,f) && fs.existsSync(f) && inside(root,fs.realpathSync(f)));
        const kit=files.flatMap(f=>addMissingModules(root,f));
        return kit.length?output(event,'Added '+kit.join(', ')+'. Include new modules in package.xml.'):{}; 
    }
    if(event==='Stop') return finish(root,session,input.stop_hook_active);
    return {};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
    let input;
    try {
        input=JSON.parse(fs.readFileSync(0,'utf8'));
        console.log(JSON.stringify(hook(input)));
    } catch(e) {
        const msg='negOptim Codex: '+e.message;
        if(!input || input.hook_event_name==='PreToolUse') console.log(JSON.stringify(deny(msg)));
        else console.log(JSON.stringify({systemMessage:msg}));
    }
}
