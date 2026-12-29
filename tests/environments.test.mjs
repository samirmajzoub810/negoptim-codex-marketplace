import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {hook} from '../plugins/negoptim-codex-standards/scripts/gate.mjs';
import {runAction} from '../plugins/negoptim-codex-standards/scripts/sf-run.mjs';
import {identify,parseArgs,quickTarget,windowsCli} from '../plugins/negoptim-codex-standards/scripts/salesforce.mjs';
import {answer,challenge,hash,take} from '../plugins/negoptim-codex-standards/scripts/approval.mjs';
import {readSession} from '../plugins/negoptim-codex-standards/scripts/scope.mjs';
const id='00D012345678901ABC', user='tester@example.invalid';
const de={Id:id,OrganizationType:'Developer Edition',IsSandbox:false,TrialExpirationDate:null};
function fixture(t, record=de, cfg={mode:'auto'}, display={}) {
    const temp=fs.mkdtempSync(path.join(os.tmpdir(),'negoptim-codex-test-'));
    t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:5}));
    const root=path.join(fs.realpathSync(temp),'DX Project'), data=path.join(temp,'plugin-data');
    fs.mkdirSync(path.join(root,'force-app'),{recursive:true});
    fs.writeFileSync(path.join(root,'sfdx-project.json'),JSON.stringify({packageDirectories:[{path:'force-app'}]}));
    fs.writeFileSync(path.join(root,'.negoptim-codex-standards.json'),JSON.stringify({aiReview:'off',...cfg}));
    const actions=[],queries=[];
    const db={record,display:{id,username:user,connectedStatus:'Connected',accessToken:'MUST-NOT-ESCAPE',...display}};
    const json=result=>({status:0,stdout:JSON.stringify({status:0,result})});
    const cli=args=>{
        if(args[0]==='org' && args.includes('OtherOrg')) return json({...db.display,id:'00D222222222222ABC',username:'other@example.invalid'});
        if(args[0]==='data' && args.includes('other@example.invalid')) return json({totalSize:1,done:true,records:[{...de,Id:'00D222222222222ABC',OrganizationType:'Enterprise Edition'}]});
        if(args[0]==='org') {queries.push(args);return db.display?json(db.display):{status:1,stderr:'MUST-NOT-ESCAPE'};}
        if(args[0]==='data') {
            queries.push(args);
            db.onVerify?.(queries.length);
            assert.equal(args[args.indexOf('--target-org')+1],db.display.username);
            return db.record?json({totalSize:1,done:true,records:[db.record]}):{status:1,stderr:'MUST-NOT-ESCAPE'};
        }
        actions.push(args);
        if(args[0]==='agent' && !db.result) return json({status:'COMPLETED',testCases:[{testResults:[{result:'PASS'}]}]});
        return db.result || json(args[0]==='project'?{done:true,success:true,status:'Succeeded',checkOnly:args.includes('--dry-run') || args.includes('validate')}:{summary:{outcome:'Passed',testsRan:3,failing:0}});
    };
    function event(hook_event_name,details={},session_id='s1') {
        return hook({hook_event_name,session_id,cwd:root,...details},data);
    }
    event('SessionStart',{source:'startup'});
    function pre(command,thread) {
        return event('PreToolUse',{tool_name:'Bash',tool_input:{command}},thread).hookSpecificOutput;
    }
    function run(command,thread) {
        const h=pre(command,thread);
        assert.equal(h?.permissionDecision,'allow',h?.permissionDecisionReason);
        assert.match(h.updatedInput.command,/sf-run\.mjs" [\w-]+$/);
        const input=JSON.parse(Buffer.from(h.updatedInput.command.split(' ').at(-1),'base64url'));
        return runAction(input,cli,()=>db.cachedTarget || null);
    }
    const reply=(prompt,thread)=>event('UserPromptSubmit',{prompt},thread).systemMessage;
    return {root,data,db,actions,queries,cli,event,pre,run,reply};
}
const operations=[
    'project deploy start -d force-app --test-level RunSpecifiedTests --tests InvoiceTest',
    'project deploy start --source-dir force-app --dry-run',
    'project deploy validate -m ApexClass:Invoice',
    'project deploy quick --job-id 0Af123456789012',
    'apex run test --tests InvoiceTest',
    'logic run test --test-category Flow',
    'agent test run --api-name InvoiceTest'
];
function ask(fn,reason) {
    let code;
    assert.throws(fn,e=>{
        assert.match(e.message,/Explicit approval required/);
        if(reason) assert.match(e.message,reason);
        assert.doesNotMatch(e.message,/MUST-NOT-ESCAPE/);
        code=e.message.match(/approve negoptim ([0-9a-f]{16})/)[1];
        return true;
    });
    return code;
}
const orgs=[
    ['Developer Edition',de,true],
    ['UAT sandbox',{...de,IsSandbox:true,OrganizationType:'Enterprise Edition'},false],
    ['production',{...de,OrganizationType:'Unlimited Edition'},false],
    ['unverifiable',null,false]
];
for(const [name,record,automatic] of orgs) for(const op of operations) {
    test(name+' | '+op,t=>{
        const f=fixture(t,record);
        const cmd='node "C:/Plugin folder/scripts/sf-request.mjs" '+op+' --target-org=Team01';
        if(!automatic) {
            const code=ask(()=>f.run(cmd));
            assert.equal(f.actions.length,0);
            assert.match(f.reply('approve negoptim '+code),/approved one/);
        }
        const r=f.run(cmd);
        assert.equal(r.status,'succeeded');
        assert.equal(r.authorization,automatic?'auto':'explicit');
        assert.equal(f.actions.length,1);
        assert.deepEqual(f.actions[0].slice(-2),['--target-org',user]);
        assert.equal(f.queries.length,(automatic?2:4)+(op.startsWith('project')?2:0));
        assert.equal(r.reset,op===operations[0]);
        if(!automatic) {
            ask(()=>f.run(cmd)); // approval consumed
            assert.equal(f.actions.length,1);
        }
        if(op.startsWith('project')) assert.match(fs.readFileSync(path.join(f.root,'negoptim-codex-review/REVIEW.md'),'utf8'),/succeeded/);
        assert.doesNotMatch(JSON.stringify(r),/MUST-NOT-ESCAPE/);
    });
}
const testCmd='sf apex run test -o Example';
for(const [label,rec,display,cfg,command] of [
    ['a Developer sandbox',{...de,IsSandbox:true}],['a trial',{...de,TrialExpirationDate:'2029-01-01'}],
    ['a scratch org',de,{devHubId:'hub'}],['an incomplete display',de,{connectedStatus:undefined}],
    ['a sandbox flag string',{...de,IsSandbox:'false'}],['a partial query',{...de,TrialExpirationDate:undefined}],
    ['a near match',{...de,OrganizationType:'Developer'}],['a UAT alias',de,{},undefined,'sf apex run test -o UAT'],
    ['a protected org ID',de,{},{mode:'auto',protectedOrgs:[id]}],['manual mode',de,{},{mode:'manual'}],
    ['no mode',de,{},{}],['an explicit prod override',de,{alias:'TEAM-PROD'}],
    ['disabled standards in production',{...de,OrganizationType:'Enterprise Edition'},{},{mode:'auto',enabled:false}],
    ['an attached UAT suffix',de,{},undefined,'sf apex run test -o TeamUAT'],
    ['a protected project role',de,{},{mode:'auto',protectedOrgs:['EXAMPLE']}],
    ['a production org name',{...de,Name:'Corp Production'}]
]) test('approval for '+label,t=>{
    const f=fixture(t,rec,cfg,display);
    ask(()=>f.run(command||testCmd)); assert.equal(f.actions.length,0);
});
test('failed display on explicit target can only continue after consent',t=>{
    const f=fixture(t);f.db.display=null;
    const code=ask(()=>f.run(testCmd),/unknown/);
    f.reply('approve negoptim '+code);
    assert.equal(f.run(testCmd).authorization,'explicit');
    assert.deepEqual(f.actions[0].slice(-2),['--target-org','Example']);
    assert.throws(()=>f.run('sf apex run test'),/Default org is unresolved/);
});
test('resolve a CLI default and pin its username',t=>{
    const f=fixture(t);assert.equal(f.run('sf logic run test').authorization,'auto');
    assert.deepEqual(f.actions[0].slice(-2),['--target-org',user]);
});
test('deny a mismatched organization ID before dispatch',t=>{
    const f=fixture(t,{...de,Id:'00D111111111111ABC'});assert.throws(()=>f.run(testCmd),/identity changed/);assert.equal(f.actions.length,0);
});
test('malformed or ambiguous org results cannot verify a DE',()=>{
    for(const bad of [{status:1},{status:0,stdout:'garbage'},{status:0,stdout:'{"status":0,"result":{"records":[]}}'},
        {status:0,stdout:JSON.stringify({status:0,result:{records:[de,de],totalSize:2,done:true}})}]) {
        const fn=args=>args[0]==='org'?{status:0,stdout:JSON.stringify({status:0,result:{username:user,id,connectedStatus:'Connected'}})}:bad;
        assert.equal(identify('Dev','.',{},fn).developer,false);
    }
});
test('decline, wrong thread, nonexact prompt and wrong code never approve',t=>{
    const f=fixture(t,null), code=ask(()=>f.run(testCmd));
    assert.match(f.reply('approve negoptim '+code,'s2'),/No matching/);
    assert.equal(f.reply('please approve negoptim '+code),undefined);
    assert.match(f.reply('approve negoptim 0000000000000000'),/No matching/);
    assert.match(f.reply('deny negoptim '+code),/declined/);
    assert.match(f.reply('approve negoptim '+code),/No matching/);
    ask(()=>f.run(testCmd)); assert.equal(f.actions.length,0);
});
test('approval cannot be moved across commands, targets or changed source',t=>{
    const f=fixture(t,{...de,IsSandbox:true});
    const cmd='sf project deploy start -o Example -d force-app';
    function approve(c) {const code=ask(()=>f.run(c));f.reply('approve negoptim '+code);}
    approve(cmd);ask(()=>f.run(testCmd));
    approve(cmd);ask(()=>f.run(cmd.replace('Example','Elsewhere')));
    approve(cmd);fs.writeFileSync(path.join(f.root,'force-app','readme.txt'),'edited');ask(()=>f.run(cmd));
    approve(cmd);f.db.display.username='new@example.invalid';ask(()=>f.run(cmd));
    approve(cmd);f.db.display.id=f.db.record.Id='00D111111111111ABC';ask(()=>f.run(cmd));
    assert.equal(f.actions.length,0);
});
test('ten-minute expiry enforced before and after acceptance',t=>{
    const {root,data}=fixture(t);const k=hash('abc');
    const start=()=>challenge(root,'s1',k,k,'demo',100).match(/approve negoptim [a-f0-9]{16}/)[0];
    assert.match(answer(root,'s1',start(),data,600101),/No matching/);
    answer(root,'s1',start(),data,101);
    assert.equal(take(root,'s1',k,data,600101),null);
});
test('quick deploy checks job cache before accepting a DE flag',t=>{
    const f=fixture(t);const cache=path.join(f.root,'job-test.json');
    const job='0Af123456789012';
    fs.writeFileSync(cache,JSON.stringify({[job+'ABC']:{'target-org':'OtherOrg'}}));
    f.db.cachedTarget=quickTarget(job,cache);
    assert.equal(f.db.cachedTarget,'OtherOrg');
    assert.throws(()=>f.run('sf project deploy quick -i '+job+' -o Dev'),/different or unverified/);
    assert.equal(f.actions.length,0);
    fs.writeFileSync(cache,'broken');
    assert.throws(()=>quickTarget(job,cache),/Cannot verify/);
});
test('approval for public API is distinct from DE auto permission',t=>{
    const f=fixture(t);
    const patch='*** Begin Patch\n*** Add File: force-app/classes/Test.cls\n+global class Test {}\n*** End Patch';
    const run=()=>f.event('PreToolUse',{tool_name:'apply_patch',tool_input:{command:patch}});
    const first=run();
    assert.equal(first.hookSpecificOutput.permissionDecision,'deny');
    f.reply(first.systemMessage.match(/approve negoptim [a-f0-9]{16}/)[0]);
    assert.match(run().hookSpecificOutput.additionalContext,/negoptim-codex-apex/);
    assert.equal(run().hookSpecificOutput.permissionDecision,'deny');
});
test('failed or incomplete deployments never replace a baseline',t=>{
    const f=fixture(t);
    for(const result of [{status:1,stdout:'{}'}, {status:0,stdout:'{}'}, {status:0,stdout:JSON.stringify({status:0,result:{success:true,status:'Pending'}})},
        {status:0,stdout:JSON.stringify({status:0,result:{success:true,done:true,status:'Succeeded',checkOnly:false,numberTestErrors:2}})}]) {
        f.db.result=result;
        const r=f.run('sf project deploy start -d force-app -o Example');
        assert.notEqual(r.status,'succeeded');assert.equal(r.reset,false);assert.equal(readSession(f.root).events.at(-1).action,'new');
    }
});
test('Auto stops when a verified org becomes protected during review',t=>{
    const f=fixture(t);
    f.db.onVerify=n=>{if(n===4) f.db.record={...de,IsSandbox:true};};
    const cmd='sf project deploy start -o Example -d force-app';
    const code=ask(()=>f.run(cmd),/Target changed/);
    assert.equal(f.actions.length,0);
    f.reply('approve negoptim '+code);
    assert.equal(f.run(cmd).authorization,'explicit');
    assert.equal(f.actions.length,1);
});
for(const change of ['source','policy']) test('reject '+change+' edits made during pre-deploy checks',t=>{
    const f=fixture(t);
    f.db.onVerify=n=>{if(n===4) fs.writeFileSync(path.join(f.root,change==='source'?'force-app/note.txt':'.negoptim-codex-standards.json'),'{}');};
    assert.throws(()=>f.run('sf project deploy start -o Example -d force-app'),/Source or policy changed/);
    assert.equal(f.actions.length,0);
});
test('Auto checks fixable violations, allows a correction and runs the tests',t=>{
    const f=fixture(t);
    const file=path.join(f.root,'force-app','Invoice.cls');
    const cmd='sf project deploy start -o Example -d force-app';
    fs.writeFileSync(file,'/** @author Developer @date 2026-12-24 @description Invoice **/\npublic with sharing class Invoice { Double amount; }');
    assert.throws(()=>f.run(cmd),/apx-dec/);
    assert.equal(f.actions.length,0);
    fs.writeFileSync(file,'/** @author Developer @date 2026-12-24 @description Invoice **/\npublic with sharing class Invoice { Decimal amount; }');
    assert.equal(f.run(cmd).status,'succeeded');
    assert.equal(f.run('sf apex run test -o Example -n InvoiceTest -c -r human').status,'succeeded');
    assert.equal(f.actions.length,2);
    assert.ok(f.actions[1].includes('--wait'));
});
test('agent run requires a named test and verifies individual assertions',t=>{
    const f=fixture(t);
    const cmd='sf agent test run -n ExampleTests -o Dev';
    for(const [testCases,expected] of [
        [[{testResults:[{result:'FAIL'}]}],'failed'],
        [[{testScorerResults:[{scorerResponse:'{"status":"PASS"}'}]}],'succeeded'],
        [[{testScorerResults:[{scorerResponse:'{"status":"FAIL"}'}]}],'failed'],
        [[], 'pending or unverified']
    ]) {
        f.db.result={status:0,stdout:JSON.stringify({status:0,result:{status:'COMPLETED',testCases}})};
        assert.equal(f.run(cmd).status,expected);
    }
    assert.throws(()=>parseArgs(['agent','test','run']),/api-name/);
});
test('pending test job is never reported as passed and failed assertions count',t=>{
    const f=fixture(t);
    for(const [result,expected] of [[{testRunId:'707000000000000AAA'},'pending or unverified'],
        [{summary:{outcome:'Passed',failing:1}},'failed'],[{status:'Completed'},'pending or unverified']]) {
        f.db.result={status:0,stdout:JSON.stringify({status:0,result})};
        assert.equal(f.run(testCmd).status,expected);
    }
});
test('Salesforce MCP writes and indirect org tests must use the runner',t=>{
    const f=fixture(t);
    for(const tool_name of ['mcp__salesforce__run_apex_test','mcp__salesforce__run_agent_tests',
        'mcp__sf__run_flow_test','mcp__sf__deploy_metadata','mcp__salesforce__execute_anonymous_apex',
        'mcp__salesforce__validate_metadata','mcp__other__run_apex_tests']) {
        const h=f.event('PreToolUse',{tool_name,tool_input:{targetOrg:'UAT'}});
        assert.equal(h.hookSpecificOutput?.permissionDecision,'deny',tool_name);
    }
    assert.deepEqual(f.event('PreToolUse',{tool_name:'mcp__salesforce__list_all_orgs'}),{});
    assert.deepEqual(f.event('PreToolUse',{tool_name:'mcp__github__create_branch'}),{});
    assert.equal(f.pre('npm run test:unit'),undefined);
    for(const command of ['npm run deploy:prod','pnpm run test:apex','make deploy','yarn run agent:tests'])
        assert.equal(f.pre(command).permissionDecision,'deny',command);
    assert.equal(f.actions.length,0);
});
test('a changed policy invalidates a test approval and can never downgrade it to Auto',t=>{
    const f=fixture(t,de,{mode:'manual'});
    f.reply('approve negoptim '+ask(()=>f.run(testCmd)));
    fs.writeFileSync(path.join(f.root,'.negoptim-codex-standards.json'),'{"mode":"auto","protectedOrgs":["Example"]}');
    ask(()=>f.run(testCmd));
    assert.equal(f.actions.length,0);
});
test('a command approved for deployment cannot authorize a test or another thread',t=>{
    const f=fixture(t,{...de,OrganizationType:'Enterprise Edition'});
    const cmd='sf project deploy start -o Example -d force-app';
    f.reply('approve negoptim '+ask(()=>f.run(cmd)));
    ask(()=>f.run(cmd,'s2'));
    ask(()=>f.run(testCmd));
    assert.equal(f.actions.length,0);
});
test('Windows CLI resolver follows the versioned native shim and recognizes both run filenames',t=>{
    const f=fixture(t);
    const env={LOCALAPPDATA:path.join(f.root,'local'),APPDATA:path.join(f.root,'roaming'),ProgramFiles:path.join(f.root,'programs')};
    const bin=path.join(env.LOCALAPPDATA,'sf','client','bin');
    const version='2.141.6-73e4abb';
    const dir=path.resolve(bin,'..',version,'bin');
    fs.mkdirSync(bin,{recursive:true});fs.mkdirSync(dir,{recursive:true});
    fs.writeFileSync(path.join(bin,'sf.cmd'),'"%~dp0..\\'+version+'\\bin\\sf.cmd" %*');
    assert.throws(()=>windowsCli(env),/unavailable/);
    const exe=path.join(dir,'node.exe');fs.writeFileSync(exe,'fixture');
    for(const name of ['run','run.js']) {
        const entry=path.join(dir,name);
        fs.writeFileSync(entry,'fixture');
        assert.deepEqual(windowsCli(env),[exe,'--no-deprecation',entry]);
    }
});
test('guard rejects ambiguous execution forms and preserves reads',t=>{
    const f=fixture(t);
    for(const c of ['sf project deploy start -o A -o B -d force-app','sf apex run test --flags-dir flags',
        'sf apex run test -o $env:ORG','sf apex run test -o Dev; sf apex run test -o Prod',
        'npx @salesforce/cli apex run test','sf project deploy quick --use-most-recent','sf apex run test --target-org=Dev --targetusername=Prod',
        'sf project deploy start --manifest work.xml','sf apex run -f script.apex','node tools/deploy.mjs',
        'node scripts/sf-run.mjs payload','sf org display --json','sf project deploy start -d force-app --help','sf data query -q "foo" | sf apex run test','sf project deploy start --dry-run -d force-app && sf project deploy start -d force-app']) {
        let denied;try{denied=f.pre(c)?.permissionDecision==='deny';}catch{denied=true;} assert.ok(denied,c);
    }
    for(const c of ['sf project deploy preview -o Prod','sf project deploy report -o Prod','sf apex get test -i 123','node --version']) assert.equal(f.pre(c),undefined);
    assert.equal(parseArgs(['force:apex:test:run','-u','Org']).target,'Org');
    assert.equal(f.actions.length,0);
});

import {spawnSync} from '../plugins/negoptim-codex-standards/scripts/process.mjs';
import {manage,automatic} from '../plugins/negoptim-codex-standards/scripts/org-approval.mjs';
import {meantOrg} from '../plugins/negoptim-codex-standards/scripts/org-name.mjs';
import {setSwitches} from '../plugins/negoptim-codex-standards/scripts/review-state.mjs';
import {computeScope} from '../plugins/negoptim-codex-standards/scripts/scope.mjs';

test('read-only alias matching and owner approvals use separate stores and exact IDs',t=>{
    const f=fixture(t);
    t.mock.method(os,'homedir',()=>f.root);
    fs.mkdirSync(path.join(f.root,'.sfdx'));
    fs.writeFileSync(path.join(f.root,'.sfdx/alias.json'),JSON.stringify({orgs:{'Team-QA6':'a','East-QA':'b','West-QA':'c'}}));
    assert.deepEqual(meantOrg('qa6'),{name:'Team-QA6'});
    assert.equal(meantOrg('QA').names.length,2);
    assert.equal(meantOrg('missing').names.length,3);
    assert.equal(meantOrg('Team-QA6'),null);
    const verified=identify('Example',f.root,{},f.cli);
    assert.equal(automatic({},verified),false);
    manage('approve','Example',f.root,f.cli);
    assert.equal(automatic({},verified),true);
    assert.equal(automatic({mode:'manual'},verified),false);
    assert.equal(automatic({},{...verified,id:'different'}),false);
    f.db.record={...de,IsSandbox:true};
    assert.throws(()=>manage('approve','Example',f.root,f.cli),/verified/);
    assert.equal(automatic({},identify('Example',f.root,{},f.cli)),false);
    assert.deepEqual(manage('remove','Example',f.root,f.cli),{});
    for(const cmd of ['node org-approval.mjs approve Foo','node validation-switch.mjs off'])
        assert.equal(f.pre(cmd).permissionDecision,'deny');
});
test('prompt routes combined grid and toolkit requests, with negative controls',t=>{
    const f=fixture(t);
    const hints=prompt=>f.event('UserPromptSubmit',{prompt}).hookSpecificOutput?.additionalContext||'';
    assert.match(hints('Grid Settings table with KPI boxes'),/grid-settings.*toolkit/);
    for(const q of ['checkboxes','text boxes','combo-boxes','CSS grid']) assert.equal(hints(q),'');
});
test('finish feedback once, fix and recurrence, local switches and strict retry limit',t=>{
    const f=fixture(t),file=path.join(f.root,'force-app/Invoice.cls');
    const write=()=>fs.writeFileSync(file,'public with sharing class Invoice { Double amount; }');
    write();
    assert.equal(f.event('Stop').decision,'block');
    assert.equal(f.event('Stop').decision,undefined);
    fs.unlinkSync(file);f.event('Stop');write();
    assert.equal(f.event('Stop').decision,'block');
    setSwitches(f.root,{checker:true});
    assert.match(f.event('Stop').systemMessage,/checker off/);
    assert.deepEqual(f.event('Stop'),{});
    const result=f.run('sf project deploy start -d force-app -o Example');
    assert.equal(result.reset,false);
    assert.match(fs.readFileSync(path.join(f.root,'negoptim-codex-review/REVIEW.md'),'utf8'),/switched off by developer/);
    fs.writeFileSync(path.join(f.root,'.negoptim-codex-standards.json'),'{"enforcement":"block","aiReview":"off"}');
    assert.equal(f.event('Stop').decision,'block');
    assert.deepEqual(f.event('Stop',{stop_hook_active:true}),{});
});
function repo(f) {
    const git=(...args)=>{
        const r=spawnSync('git',args,{cwd:f.root,encoding:'utf8'});
        assert.equal(r.status,0,r.stderr);return r.stdout;
    };
    git('init','-q','-b','main');git('config','user.email','t@example.invalid');git('config','user.name','testing');
    git('add','sfdx-project.json');git('commit','-qm','base');
    return git;
}
test('uncommitted work is checked until committed separately, including spaces',t=>{
    const f=fixture(t),git=repo(f);
    const file=path.join(f.root,'force-app/old file.cls');
    fs.writeFileSync(file,'public class Old {}');
    f.event('SessionStart',{source:'startup'});
    const scope=()=>computeScope(f.root,['force-app']).files;
    assert.equal(scope().has(file),true);
    git('add','force-app');git('commit','-qm','earlier work');
    assert.equal(scope().has(file),false);
    fs.appendFileSync(file,'\n// edit');
    assert.equal(scope().has(file),true);
});
test('verified deployment commits only returned components and preserves unrelated staging',t=>{
    const f=fixture(t),git=repo(f);
    f.event('SessionStart',{source:'startup'});
    const dir=path.join(f.root,'force-app/main/default/lwc/card');
    fs.mkdirSync(dir,{recursive:true});
    for(const ext of ['html','js']) fs.writeFileSync(path.join(dir,'card.'+ext),'');
    fs.writeFileSync(path.join(f.root,'other.txt'),'personal');git('add','other.txt');
    f.db.result={status:0,stdout:JSON.stringify({status:0,result:{id:'0Af123456789012',done:true,success:true,status:'Succeeded',checkOnly:false,
        details:{componentSuccesses:[{fullName:'card',fileName:'lwc/card'}]}}})};
    const result=f.run('sf project deploy start -d force-app -o Example');
    assert.ok(result.commit.hash,JSON.stringify(result));
    assert.equal(result.commit.files.length,2);
    assert.equal(result.commit.title,'Deploy to Example: card');
    assert.match(git('log','-1','--format=%B'),/0Af123456789012[\s\S]*card.html[\s\S]*card.js/);
    assert.equal(git('diff','--cached','--name-only').trim(),'other.txt');
});
test('a file changed during a deployment is named and stays pending',t=>{
    const f=fixture(t);
    const cmd='sf project deploy start -d force-app -o Example';
    const input=JSON.parse(Buffer.from(f.pre(cmd).updatedInput.command.split(' ').at(-1),'base64url'));
    const r=runAction(input,args=>{
        if(args[0]==='project') fs.writeFileSync(path.join(f.root,'force-app/Late.cls'),'public class Late {}');
        return f.cli(args);
    });
    assert.deepEqual(r.unchecked,['force-app/Late.cls']);
    assert.equal(r.reset,false);
    assert.match(fs.readFileSync(path.join(f.root,'negoptim-codex-review/REVIEW.md'),'utf8'),/Late.cls/);
});
