import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {hook} from '../plugins/negoptim-codex-standards/scripts/gate.mjs';
import {spawnSync} from '../plugins/negoptim-codex-standards/scripts/process.mjs';
import {beforeDeploy} from '../plugins/negoptim-codex-standards/scripts/deploy-review.mjs';
import {reviewGroups} from '../plugins/negoptim-codex-standards/scripts/review-client.mjs';
import {readSession} from '../plugins/negoptim-codex-standards/scripts/scope.mjs';
import {runChecker} from '../plugins/negoptim-codex-standards/scripts/checks.mjs';
const scripts=fileURLToPath(new URL('../plugins/negoptim-codex-standards/scripts/',import.meta.url));
const mock=new URL('mock-review.mjs',import.meta.url).href;
const file='force-app/main/default/classes/InvoiceServices.cls';
const line='public static void second() { }';
const sample='/**\n * @author ULiT\n * @date 16-12-2026\n * @description Tests\n **/\npublic with sharing class InvoiceServices {\n    '+line+'\n}\n';
const finding={file:'InvoiceServices.cls',line:20,quote:line,decisionId:'apx-mname',problem:'incorrect verb',fix:'Use the approved method name',alternativeExists:true};
const response=(findings=[],undecided=[])=>({verdict:findings.length?'fail':'pass',findings,undecided});
function setup(t,git=false) {
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'negoptim-codex-review-test-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
    const root=fs.realpathSync(dir);
    function put(name,value){const p=path.join(root,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,value);}
    const get=name=>fs.readFileSync(path.join(root,name),'utf8');
    const config=obj=>put('.negoptim-codex-standards.json',JSON.stringify(obj));
    const cmd=(args,env={})=>spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',env:{...process.env,NEGOPTIM_CODEX_OPENAI_API_KEY:'',...env}});
    const g=(...args)=>{const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout;};
    if(git){g('init','-q','-b','main');g('config','user.email','test@example.invalid');g('config','user.name','test');}
    put('sfdx-project.json','{"packageDirectories":[{"path":"force-app"}]}');
    put('force-app/main/default/classes/Legacy.cls',sample.replace('InvoiceServices','Legacy').replace(line,'String a = System.Label.LBL_OLD;'));
    const event=(hook_event_name,input={})=>hook({hook_event_name,cwd:root,session_id:'abc',...input},path.join(root,'.data'));
    if(git){g('add','force-app');g('commit','-qm','existing code');}
    const initial=event('SessionStart',{source:'startup'});
    assert.ok(initial.systemMessage);
    put(file,sample);
    const review=(data=response())=>cmd(['--import',mock,path.join(scripts,'ai-review.mjs'),root],
        {MOCK_RESPONSE:JSON.stringify(data),NEGOPTIM_CODEX_OPENAI_API_KEY:'fake-key'});
    const report=(...args)=>cmd([path.join(scripts,'report.mjs'),...args],{CODEX_THREAD_ID:'abc'});
    return {root,put,get,cmd,config,review,g,event,report};
}

test('independent review uses only evidence, repairs a uniquely quoted line, and drops unrelated paths',t=>{
    const f=setup(t,true),r=f.review(response([finding,{...finding,file:'Outside.cls'}]));
    assert.equal(r.status,1,r.stdout+r.stderr);
    assert.match(r.stdout,/apx-mname.*InvoiceServices.cls:7/);
    assert.doesNotMatch(r.stdout,/Outside.cls/);
    const payload=JSON.parse(f.get('received.json'));
    assert.match(payload.input,/negoptim-codex-apex/);
    assert.match(payload.input,/\+7\|/);
    assert.doesNotMatch(payload.input,/LBL_OLD/);
    assert.doesNotMatch(f.get('.negoptim-codex/findings.log'),/fake-key/);
});
for(const [name,changes] of [['unproven rule',{decisionId:'apx-nonexistent'}],['missing quote',{quote:''}],
    ['invented quote',{quote:'not present'}],['no approved option',{alternativeExists:false}]])
    test(name+' never blocks',t=>{
        const f=setup(t);const r=f.review(response([{...finding,line:7,...changes}]));
        assert.equal(r.status,0,r.stdout+r.stderr);assert.match(r.stdout,/WARN/);
    });
test('pending case only blocks if the reviewer identifies a fitting approved option',t=>{
    const f=setup(t);
    const notes='negoptim-codex-review/undecided.md';
    f.put(notes,f.get(notes)+'\n| 1 | name | rule cannot be followed | apx-mname | '+file+' | contract | checked options | today | open |\n');
    const r=f.review(response([finding]));assert.equal(r.status,1,r.stdout);assert.match(r.stdout,/but one fits/);
    f.config({rules:{'apx-mname':'warn'}});
    assert.equal(f.review(response([finding])).status,0);
});
test('review cache invalidates on changed policy and code',t=>{
    const f=setup(t);
    assert.equal(f.review().status,0);
    assert.match(f.review().stdout,/already approved/);
    f.config({rules:{'apx-mname':'off'}});
    assert.match(f.review(response([finding])).stdout,/1 findings ignored/);
    f.put(file,sample+'// new context\n');
    assert.doesNotMatch(f.review().stdout,/already approved/);
});
test('malformed model response does not pass or populate approvals',t=>{
    const f=setup(t);
    for(const data of [{},response([{...finding,quote:null}]),{...response(),unexpected:true},{...response(),verdict:'fail'}]) {
        assert.equal(f.review(data).status,3);
    }
    assert.equal(fs.existsSync(path.join(f.root,'.negoptim-codex/reviewed.json')),false);
});
test('refusals, errors and possible credentials stop the request',async t=>{
    const old=process.env.NEGOPTIM_CODEX_OPENAI_API_KEY;
    process.env.NEGOPTIM_CODEX_OPENAI_API_KEY='fake';
    t.after(()=>{if(old) process.env.NEGOPTIM_CODEX_OPENAI_API_KEY=old;else delete process.env.NEGOPTIM_CODEX_OPENAI_API_KEY;});
    const schema={type:'object',properties:{}};
    await assert.rejects(reviewGroups(['force://fake'],schema,()=>assert.fail()),/credentials/);
    await assert.rejects(reviewGroups(['x'.repeat(270000)],schema,()=>assert.fail()),/budget/);
    await assert.rejects(reviewGroups(['ok'],schema,async()=>({ok:false,status:429})),/429/);
    await assert.rejects(reviewGroups(['ok'],schema,async()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'refusal'}]}]})})),/refused/);
});
test('manual check, snapshot, audit and fix-ready share the correct scope',t=>{
    const f=setup(t,true);
    f.config({aiReview:'off'});
    assert.equal(f.report('fix-ready').status,1);
    assert.match(f.report('snapshot').stdout,/InvoiceServices/);
    const changed=f.report('check');assert.equal(changed.status,0,changed.stderr);
    assert.doesNotMatch(changed.stdout,/Legacy.cls/);
    assert.equal(fs.existsSync(path.join(f.root,'negoptim-codex-review/REVIEW.md')),false);
    const audit=f.report('audit');assert.match(audit.stdout,/Legacy.cls/);
    assert.match(f.get('negoptim-codex-review/AUDIT.md'),/apx-label/);
    assert.match(f.report('fix-ready').stdout,/Legacy.cls/);
    assert.match(f.report('check','--from','fix').stdout,/Audit of/);
    f.report('check');assert.doesNotMatch(f.report('fix-ready').stdout,/Legacy.cls/);
    assert.notEqual(f.report('audit','../').status,0);
});
test('commit baseline persists over local commits and reopen',t=>{
    const f=setup(t,true);
    const first=readSession(f.root);assert.ok(first.baseline && !first.warning);
    assert.equal(f.g('diff','--cached','--name-only'),'');
    f.put(file,sample.replace(line,'String bad = System.Label.LBL_NEW;'));
    f.g('add','force-app');f.g('commit','-qm','first');
    f.event('SessionStart',{source:'startup'});
    assert.equal(readSession(f.root).baseline,first.baseline);
    const r=runChecker(f.root);
    assert.match(r.text,/apx-label/);assert.doesNotMatch(r.text,/Legacy.cls/);
    assert.throws(()=>beforeDeploy(f.root,'abc',{aiReview:'off'}),/apx-label/);
    assert.match(f.get('negoptim-codex-review/REVIEW.md'),/apx-label/);
});
test('multi-file patch guidance refreshes after compaction and protects control files',t=>{
    const f=setup(t);
    const pre=command=>f.event('PreToolUse',{tool_name:'apply_patch',tool_input:{command}}).hookSpecificOutput;
    const patch='*** Begin Patch\n*** Update File: '+file+'\n+SELECT Id FROM Foo\n*** Add File: force-app/lwc/abc/abc.html\n+<template/>\n*** End Patch';
    const context=pre(patch).additionalContext;
    assert.match(context,/negoptim-codex-apex/);assert.match(context,/negoptim-codex-data-access/);assert.match(context,/negoptim-codex-lwc/);
    assert.equal(pre(patch).additionalContext,undefined);
    f.event('PostCompact');assert.ok(pre(patch).additionalContext);
    for(const file of ['.negoptim-codex-standards.json','negoptim-codex-review/REVIEW.md','.negoptim-codex/session.json','.codex/hooks.json'])
        assert.equal(pre('*** Begin Patch\n*** Add File: '+file+'\n+{}\n*** End Patch').permissionDecision,'deny');
});
test('pre-deploy review blocks a verified violation and can be explicitly advisory',t=>{
    const f=setup(t);
    const script=new URL('../plugins/negoptim-codex-standards/scripts/deploy-review.mjs',import.meta.url).href;
    const exec=aiReview=>{
        f.config({aiReview});
        const src="import {beforeDeploy} from '"+script+"';console.log(beforeDeploy(process.cwd(),'abc',{aiReview:'"+aiReview+"'}).message)";
        return f.cmd(['--input-type=module','-e',src],{NODE_OPTIONS:'--import='+mock,
            NEGOPTIM_CODEX_OPENAI_API_KEY:'mock-key',MOCK_RESPONSE:JSON.stringify(response([finding]))});
    };
    const prevent=exec('required');
    assert.equal(prevent.status,1);
    assert.match(prevent.stderr,/apx-mname/);
    const warn=exec('advisory');
    assert.equal(warn.status,0,warn.stderr);
    assert.match(warn.stdout,/advisory findings/);
    assert.match(f.get('negoptim-codex-review/REVIEW.md'),/Warning only/);
});
test('an explicit audit recheck keeps opt-in and another thread cannot use the findings',t=>{
    const f=setup(t);
    assert.match(f.report('audit','--ai').stdout,/Dedicated OpenAI API key/);
    assert.match(f.report('check','--from','fix').stdout,/Dedicated OpenAI API key/);
    const other=f.cmd([path.join(scripts,'report.mjs'),'fix-ready'],{CODEX_THREAD_ID:'other'});
    assert.equal(other.status,1);
});
test('review unavailable advises by default and strict mode holds the deploy',t=>{
    const f=setup(t,true);
    const old=process.env.NEGOPTIM_CODEX_OPENAI_API_KEY;
    delete process.env.NEGOPTIM_CODEX_OPENAI_API_KEY;
    t.after(()=>{if(old)process.env.NEGOPTIM_CODEX_OPENAI_API_KEY=old;});
    assert.match(beforeDeploy(f.root,'abc',{}).message,/Dedicated OpenAI API key/);
    assert.throws(()=>beforeDeploy(f.root,'abc',{enforcement:'block'}),/Strict policy/);
});
