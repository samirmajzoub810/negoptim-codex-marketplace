"""Run the local release checks. Synthetic CLI and Responses fixtures only."""
import hashlib
import os
import re
import subprocess
import sys
from build import ROOT, PLUGIN, build, expect

if sys.argv[1:] not in ([], ['--public']):
    raise SystemExit('Usage: python tools/verify.py [--public]')
public=sys.argv[1:]==['--public']
if not __debug__:
    raise RuntimeError('Tests require Python assertions. Run without -O.')
env={k:v for k,v in os.environ.items() if not any(s in k.upper() for s in
     ['OPENAI_API_KEY','NEGOPTIM_CODEX_','NODE_OPTIONS','PYTHONOPTIMIZE','SFDX_','SF_','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE'])}
env.update(PYTHONDONTWRITEBYTECODE='1',PYTHONUTF8='1',GIT_TERMINAL_PROMPT='0',NO_COLOR='1')
python=[sys.executable,'-B','-X','utf8']
def run(name,args,timeout=600):
    print('Running',name,flush=True)
    r=subprocess.run(args,cwd=ROOT,env=env,capture_output=True,text=True,encoding='utf8',errors='replace',timeout=timeout)
    if r.returncode!=0:
        print(r.stdout[-5000:],r.stderr[-2000:])
        raise SystemExit(name+' failed')
    return r.stdout

artifact=build()
# Never consult the operator's saved Developer Edition approvals during tests.
home=ROOT/'.verify'/'empty-home'
home.mkdir(parents=True,exist_ok=True)
env.update(USERPROFILE=str(home),HOME=str(home))
digest=hashlib.sha256(artifact.read_bytes()).digest()
for file in sorted((PLUGIN/'scripts').glob('*.mjs')):
    subprocess.run(['node','--check',str(file)],cwd=ROOT,env=env,check=True,timeout=30)
print('All Node entry points parsed.')
out=run('environment, review and project tests',['node','--test','--test-isolation=none','--test-reporter=spec',
    'tests/environments.test.mjs','tests/review.test.mjs','tests/project.test.mjs'])
print('\n'.join(out.splitlines()[-8:]),flush=True)
expect(re.search('skipped 0',out) and re.search('fail 0',out),'Check for skipped tests')
out=run('isolated installation and simulated actions',python+['tests/install.py',str(artifact)])
print(out.strip(),flush=True)
out=run('standards and design regression tests',python+['tests/standards.py'],timeout=1200)
passed=sum(line.startswith('PASS') for line in out.splitlines())
expect(passed>=277 and '0 failures' in out,'Standards coverage decreased')
print('Standards assertions passed',passed,flush=True)
if public:
    print('Public test suite selected. Separate internal evaluation fixtures excluded.')
else:
    out=run('screen mutation checks',python+['eval/design-checks/run.py'])
    expect('untouched screens: clean' in out and '43/44 found' in out and 'BY AI  D21-' in out,'Unexpected design results')
    print('Four clean screens, 43 deterministic detections and one AI-only case.')
    out=run('labelled reviewer cases, deterministic checks only',python+['eval/ai-review-accuracy/run.py','--dry'])
    expect(out.count('checker errors:')==27,'Expected 27 fixtures')
    print('27 reviewer fixtures checked without model calls.',out.strip().splitlines()[-1],flush=True)
expect(hashlib.sha256(build().read_bytes()).digest()==digest,'Release changed during validation')
print('Release verified. No live Salesforce actions, paid reviews or publication.')

