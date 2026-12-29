"""Install locally into a disposable CODEX_HOME. No model request or real Salesforce endpoint."""
import hashlib, json, os, re, subprocess, tempfile, threading, shutil, sys, zipfile
from pathlib import Path

if not __debug__:
    raise RuntimeError('This smoke test requires assertions.')
repo=Path(__file__).resolve().parents[1]
plugin='negoptim-codex-standards'
selector=plugin+'@negoptim-codex'
version=json.loads((repo/'plugins'/plugin/'plugin.json').read_text())['version']
base=repo/'.verify'
base.mkdir(exist_ok=True)
tmp=tempfile.TemporaryDirectory(dir=base,ignore_cleanup_errors=True)
sandbox=Path(tmp.name).resolve()
dx=sandbox/'sample dx'
(dx/'force-app').mkdir(parents=True)
(dx/'sfdx-project.json').write_text('{"packageDirectories":[{"path":"force-app"}]}')
(dx/'.negoptim-codex-standards.json').write_text('{"mode":"auto","aiReview":"off"}')
env={k:v for k,v in os.environ.items() if not any(s in k.upper() for s in ['KEY','SECRET','PASSWORD','TOKEN','NODE_OPTIONS','SFDX_','SF_','PROGRAMFILES','APPDATA','GIT_CONFIG_COUNT','GIT_CONFIG_VALUE_','GIT_CONFIG_PARAMETERS'])}
env.update(CODEX_HOME=str(sandbox/'codex'),CODEX_DISABLE_ANALYTICS='1',CODEX_DISABLE_UPDATE_CHECK='1')
Path(env['CODEX_HOME']).mkdir()
def install(*args):
    cmd=['codex','plugin',*args,'--json']
    r=subprocess.run(cmd,env=env,cwd=dx,capture_output=True,timeout=90)
    if (r.returncode and os.name=='nt' and args[:2]==('marketplace','add') and
            b'SEC_E_NO_CREDENTIALS' in r.stderr and b'schannel' in r.stderr.lower()):
        # Some restricted Windows shells cannot start Schannel. Retry just this
        # public clone with Git for Windows OpenSSL and normal TLS verification.
        print('Schannel unavailable. Retrying the test clone with Git OpenSSL.',flush=True)
        r=subprocess.run(cmd,env={**env,'GIT_CONFIG_COUNT':'2','GIT_CONFIG_KEY_1':'http.sslBackend',
                         'GIT_CONFIG_VALUE_1':'openssl'},cwd=dx,capture_output=True,timeout=90)
    if r.returncode:
        raise RuntimeError('Codex plugin command failed. '+r.stderr.decode('utf8','replace')[-1300:])
    return json.loads(r.stdout)
# A fixture under .verify must never inherit the marketplace's Git baseline.
env.update(GIT_CEILING_DIRECTORIES=str(sandbox),GIT_TERMINAL_PROMPT='0')
source=repo
remote=sys.argv[1:2]==['--github']
if remote:
    if os.name=='nt':
        env.update(GIT_CONFIG_COUNT='1',GIT_CONFIG_KEY_0='core.longpaths',GIT_CONFIG_VALUE_0='true')
    if len(sys.argv)>3: raise SystemExit('Usage: tests/install.py --github [ref]')
    source='samirmajzoub810/negoptim-codex-marketplace'
    ref=sys.argv[2] if len(sys.argv)==3 else 'main'
    if not re.fullmatch(r'(?:main|v[0-9]+[.][0-9]+[.][0-9]+|[0-9a-f]{40})',ref):
        raise SystemExit('Expected main, release tag or exact commit.')
    print('Testing GitHub marketplace',source,ref,flush=True)
elif len(sys.argv)>1:
    source=sandbox/'release'
    with zipfile.ZipFile(sys.argv[1]) as package:
        assert package.testzip() is None
        for name in package.namelist():
            assert (source/name).resolve().is_relative_to(source)
        package.extractall(source)
    print('Testing extracted release',Path(sys.argv[1]).name)
install('marketplace','add',str(source),*(['--ref',ref] if remote else []))
inst=install('add',selector)
assert inst['version']==version
installed=Path(inst['installedPath'])
assert installed.resolve().is_relative_to(sandbox)
def inventory(directory):
    result={}
    for file in directory.rglob('*'):
        assert not file.is_symlink() and file.resolve().is_relative_to(directory.resolve())
        if file.is_file():
            result[file.relative_to(directory).as_posix()]=hashlib.sha256(file.read_bytes()).hexdigest()
    return result
expected=inventory(repo/'plugins'/plugin)
received=inventory(installed)
assert expected==received,sorted(k for k in expected.keys()|received.keys() if expected.get(k)!=received.get(k))
print('Installed files match checkout:',len(received),flush=True)
assert any(x['pluginId']==selector and x['enabled'] and x['version']==version for x in install('list','--marketplace','negoptim-codex')['installed'])
print('Isolated install OK',version)
p=subprocess.Popen(['codex','app-server'],cwd=dx,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf8')
timer=threading.Timer(20,p.kill)
timer.start()
def rpc(i,method,params):
    d=dict(method=method,params=params)
    if i: d['id']=i
    p.stdin.write(json.dumps(d)+'\n');p.stdin.flush()
    if not i:return
    for l in p.stdout:
        x=json.loads(l)
        if x.get('id')==i:
            if x.get('error'):raise Exception(str(x['error'])[:250])
            return x['result']
    raise Exception('no reply')
try:
    rpc(1,'initialize',dict(clientInfo=dict(name='negoptim_local_test',version='0.1.0'),capabilities=dict(experimentalApi=True)))
    rpc(None,'initialized',{})
    for i,m in enumerate(['hooks','skills'],2):
        res=rpc(i,m+'/list',dict(cwds=[str(dx)]))

        entry=res['data'][0]
        assert not entry['errors'],entry['errors']
        if m=='hooks':
            hooks=[x for x in entry[m] if x.get('pluginId')==selector]
            assert {x['eventName'] for x in hooks}=={'preToolUse','postToolUse','stop','sessionStart','postCompact','userPromptSubmit'},hooks
            assert all(x['enabled'] for x in hooks)
            print('Six hooks discovered. Fresh install trust status',set(x['trustStatus'] for x in hooks))
        else:
            skills=[x for x in entry[m] if x['name'].startswith(plugin+':')]
            assert len(skills)==14,len(skills)
            print('Fourteen skills discovered')
finally:
    timer.cancel();p.terminate();p.wait()

# Run the actual installed hook handlers without marking them trusted on the user's machine.
env.update(PLUGIN_ROOT=str(installed),PLUGIN_DATA=str(sandbox/'plugin-data'),LOCALAPPDATA=str(sandbox/'local'),
    APPDATA=str(sandbox/'roaming'),ProgramFiles=str(sandbox/'programs'),CODEX_THREAD_ID='isolated-test')
fake=Path(env['APPDATA'])/'npm/node_modules/@salesforce/cli/bin/run.js' if os.name=='nt' else sandbox/'sf'
fake.parent.mkdir(parents=True,exist_ok=True)
fake.write_text("""#!/usr/bin/env node
const fs=require('node:fs');
const args=process.argv.slice(2), org=process.env.FIXTURE;
const id='00D012345678901ABC';
if(args.at(-1)!=='--json')process.exit(21);
if(process.env.SF_TEMP_SHOW_SECRETS!=='false' || process.env.NEGOPTIM_CODEX_OPENAI_API_KEY)process.exit(22);
function emit(result){console.log(JSON.stringify({status:0,result}));}
if(args.includes('--file')){
    const q=fs.readFileSync(args[args.indexOf('--file')+1],'utf8');
    const target=args[args.indexOf('--target-org')+1];
    if(['QA6','QA','missing'].includes(target)) {console.log('{"status":1}');process.exit(1);}
    let records=[];
    if(q.includes('InstalledSubscriberPackage')) records=[
        {SubscriberPackage:{NamespacePrefix:'Negoptim'},SubscriberPackageVersion:{MajorVersion:2,MinorVersion:org==='old'?73:77}},
        {SubscriberPackage:{NamespacePrefix:'nToolkit'},SubscriberPackageVersion:{MajorVersion:0,MinorVersion:org==='old'?10:12,PatchVersion:2}}
    ];
    if(q.includes('FROM Organization')) records=[{OrganizationType:'Developer Edition',IsSandbox:org==='uat'}];
    if(q.includes('MasterLabel')) records=[{DeveloperName:'Invoices',MasterLabel:'Invoices',Negoptim__Object_Name__c:'Invoice__c'}];
    if(q.includes('Columns__c')) records=[{Negoptim__Columns__c:'known-columns'}];
    emit({records});
} else if(args.includes('--dry-run') && process.env.PROBE_LOG) {
    fs.appendFileSync(process.env.PROBE_LOG,JSON.stringify(args)+'\\\\n');
    emit({success:true,status:'Succeeded',checkOnly:true,done:true});
} else if(args[0]==='org') {
    emit({id,username:'tester@example.invalid',accessToken:'sensitive-fixture',connectedStatus:'Connected',alias:'Team01'});
} else if(args[0]==='data'){
    if(org==='unknown'){ console.log('malformed');process.exit(1); }
    emit({done:true,totalSize:1,records:[{Id:id,Name:'Team',OrganizationType:org==='de'?'Developer Edition':'Enterprise Edition',IsSandbox:org==='uat',TrialExpirationDate:null}]});
} else {
    fs.appendFileSync('calls.log',JSON.stringify(args)+'\\\\n');
    emit(args[0]==='project'?{success:true,done:true,status:'Succeeded',checkOnly:false}:{summary:{testsRan:2,failing:0,outcome:'Passed'}});
}
""".replace('\\\\n','\\n'))
fake.chmod(0o755)
env['PATH']=str(sandbox)+os.pathsep+os.environ['PATH']
# No production path on Windows or POSIX can resolve to a real sf client in this fixture.
if os.name!='nt': assert Path(shutil.which('sf',path=env['PATH'])).resolve()==fake
# Managed Windows hosts may restore ProgramFiles when creating a child process.
# Set the test roots inside Node and check the selected binary before importing the runner.
guard=sandbox/'fixture-only.mjs'
guard.write_text('''import assert from "node:assert/strict";
import {windowsCli} from '''+json.dumps((installed/'scripts/salesforce.mjs').as_uri())+''';
Object.assign(process.env,'''+json.dumps({k:env[k] for k in ['APPDATA','LOCALAPPDATA','ProgramFiles']})+''');
if(process.platform==='win32') assert.equal(windowsCli(process.env).at(-1),'''+json.dumps(str(fake))+''');
''',encoding='utf8')
def handler(event,**kwargs):
    cmd=next(x['command'] for x in hooks if x['eventName'].lower()==event.lower())
    payload=dict(hook_event_name=event,session_id='isolated-test',cwd=str(dx),**kwargs)
    r=subprocess.run(cmd if os.name=='nt' else ['sh','-c',cmd],input=json.dumps(payload),text=True,encoding='utf8',cwd=dx,env=env,capture_output=True,timeout=30)
    assert not r.returncode, r.stderr
    return json.loads(r.stdout)
def run(command,expected):
    msg=handler('PreToolUse',tool_name='Bash',tool_input={'command':command})
    out=msg['hookSpecificOutput']
    assert out.get('permissionDecision')=='allow',msg
    cmd=out['updatedInput']['command']
    # Only dispatch our installed Node executable path, never a raw sf command.
    m=re.fullmatch(r'node "([^"]+/sf-run\.mjs)" ([a-zA-Z0-9_-]+)',cmd)
    assert m and Path(m[1]).resolve()==installed/'scripts'/'sf-run.mjs'
    r=subprocess.run(['node','--import',guard.as_uri(),m[1],m[2]],env=env,cwd=dx,timeout=45,capture_output=True,text=True,encoding='utf8')
    assert 'sensitive-fixture' not in r.stdout+r.stderr
    assert r.returncode==expected,(r.stdout,r.stderr)
    return r.stderr if expected else json.loads(r.stdout)
def log():
    return [json.loads(row) for row in (dx/'calls.log').read_text().splitlines()] if (dx/'calls.log').exists() else []
assert 'active' in handler('SessionStart',source='startup')['systemMessage']
for target in ['de','uat','production','unknown']:
    env['FIXTURE']=target
    for op in ['project deploy start -d force-app','apex run test --tests SampleTest']:
        command=f'node "{installed.as_posix()}/scripts/sf-request.mjs" {op} -o Team01'
        before=len(log())
        if target!='de':
            prompt=run(command,2)
            assert len(log())==before
            approve=re.search('approve negoptim [0-9a-f]{16}',prompt)[0]
            assert 'approved one' in handler('UserPromptSubmit',prompt=approve)['systemMessage']
        result=run(command,0)
        assert result['authorization']==('auto' if target=='de' else 'explicit')
        assert result['status']=='succeeded'
        assert len(log())==before+1 and log()[-1][-3:]==['--target-org','tester@example.invalid','--json']
        print('Installed flow OK',target,op,result['authorization'])
assert len(log())==8
assert handler('Stop')=={}
stub=subprocess.run(['node',str(installed/'scripts'/'sf-request.mjs'),'apex','run','test'],env=env,cwd=dx,capture_output=True)
assert stub.returncode==2 and len(log())==8
report=handler('PreToolUse',tool_name='Bash',tool_input={'command':f'node "{installed.as_posix()}/scripts/report.mjs" snapshot'})
assert report['hookSpecificOutput']['updatedInput']['command'].endswith(' --session isolated-test')
print('Inactive hooks cannot execute the request entry point. Manual checks use the active thread.')
# The lookup helpers get a fictitious alias file and a separate log for dry runs.
(sandbox/'.sfdx').mkdir(exist_ok=True)
(sandbox/'.sfdx/alias.json').write_text(json.dumps({'orgs':dict.fromkeys(['Team-QA6','West-QA','East-QA'],'user@example.invalid')}))
with guard.open('a',encoding='utf8') as stream:
    stream.write('\nimport os from "node:os"; os.homedir=()=>'+json.dumps(str(sandbox))+';\n')
probe=sandbox/'probe.log'
def lookup(tool,fixture,alias,*args):
    r=subprocess.run(['node','--import',guard.as_uri(),str(installed/'scripts'/(tool+'-org.mjs')),alias,*args],
        env={**env,'FIXTURE':fixture,'PROBE_LOG':str(probe)},cwd=dx,capture_output=True,text=True,encoding='utf8',timeout=30)
    assert r.returncode==0 and 'sensitive-fixture' not in r.stdout+r.stderr,(r.stdout,r.stderr)
    return r.stdout
for tool in ['grid','boxes']:
    assert 'Team-QA6 (you wrote QA6)' in lookup(tool,'de','QA6')
    assert 'West-QA, East-QA' in lookup(tool,'de','QA')
    assert 'Known names:' in lookup(tool,'de','missing')
assert 'Redraw: NO' in lookup('grid','old','Dev')
assert 'known-columns' in lookup('grid','de','Dev','Invoices')
assert 'Boxes: CUSTOM' in lookup('boxes','old','Dev')
assert 'Boxes: CUSTOM' in lookup('boxes','uat','Dev')
assert not probe.exists()
assert 'Boxes: TOOLKIT' in lookup('boxes','de','Dev')
calls=[json.loads(x) for x in probe.read_text().splitlines()]
assert len(calls)==1 and '--dry-run' in calls[0] and 'tester@example.invalid' in calls[0]
assert len(log())==8
print('Grid and Toolkit probes OK. Alias, ambiguity, version and sandbox controls passed.')
# Exercise all six installed hook commands with a real temporary DX tree.
combined=handler('UserPromptSubmit',prompt='Grid Settings table with KPI boxes')
hints=combined['hookSpecificOutput']['additionalContext']
assert 'negoptim-codex-grid-settings' in hints and 'negoptim-codex-toolkit' in hints
patch='*** Begin Patch\n*** Add File: force-app/Sample.cls\n+public with sharing class Sample { Double amount; }\n*** End Patch'
def before():
    return handler('PreToolUse',tool_name='apply_patch',tool_input={'command':patch}).get('hookSpecificOutput',{}).get('additionalContext','')
assert 'negoptim-codex-apex' in before() and not before()
assert handler('PostCompact')=={}
assert 'negoptim-codex-apex' in before()
(dx/'force-app/Sample.cls').write_text('public with sharing class Sample { Double amount; }\n')
assert handler('PostToolUse',tool_name='apply_patch',tool_input={'command':patch})=={}
feedback=handler('Stop')
assert feedback.get('decision')=='block' and 'apx-dec' in feedback['reason'],feedback
assert 'decision' not in handler('Stop',stop_hook_active=True)
(dx/'force-app/Sample.cls').unlink()
assert handler('Stop')=={}
assert len(log())==8
print('All six installed hook commands exercised. Skill reset and Apex feedback passed.')
install('remove',selector)
assert not any(x['pluginId']==selector for x in install('list','--marketplace','negoptim-codex')['installed'])
install('marketplace','remove','negoptim-codex')
print('Removed test plugin and test marketplace from disposable profile.')
tmp.cleanup()
