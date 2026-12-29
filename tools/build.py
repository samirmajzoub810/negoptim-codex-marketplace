"""Validate and pack a self-contained local marketplace. No publishing or sibling sources."""
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
NAME = 'negoptim-codex-standards'
PLUGIN = ROOT / 'plugins' / NAME
MARKET = ROOT / '.agents/plugins/marketplace.json'
EXPLICIT = {'check','fix','audit','snapshot'}
SKILLS = EXPLICIT | {'grid-settings','toolkit','apex','async','data-access','integration','legacy-ui','line-validation','lwc','metadata'}
EVENTS = {'SessionStart','UserPromptSubmit','PreToolUse','PostToolUse','PostCompact','Stop'}

def expect(condition, message):
    if not condition:
        raise ValueError(message)

def load(file):
    return json.loads(file.read_text(encoding='utf8'))

def validate():
    manifest = load(PLUGIN/'plugin.json')
    version = manifest['version']
    expect(re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', version), 'Use a semantic version')
    expect(manifest['name']==NAME,'Unexpected plugin name')
    expect(manifest['extensions']['com.openai']['hooks']=='./hooks/hooks.json','Unexpected hook entry')
    market = load(MARKET)
    expect(market['name']=='negoptim-codex' and len(market['plugins'])==1,'Unexpected marketplace')
    item = market['plugins'][0]
    expect(item['name']==NAME and item['source']==dict(source='local',path='./plugins/'+NAME),'Unexpected plugin source')
    for file in [ROOT/'README.md',PLUGIN/'README.md']:
        expect(file.read_text(encoding='utf8').splitlines()[0].endswith(' v'+version),'Update '+str(file))
    expect(next(line for line in (ROOT/'CHANGELOG.md').read_text(encoding='utf8').splitlines()
                if line.startswith('## ')).startswith('## '+version+' '),'Update CHANGELOG.md')
    hooks = load(PLUGIN/'hooks/hooks.json')['hooks']
    expect(set(hooks)==EVENTS,'Event set changed')
    for event in EVENTS:
        command = hooks[event][0]['hooks'][0]
        expect(command['type']=='command' and 'PLUGIN_ROOT' in command['command'] and 'PLUGIN_ROOT' in command['commandWindows'],
               'Hook missing a portable entry point for '+event)
    expect({d.name for d in (PLUGIN/'skills').iterdir()}=={'negoptim-codex-'+n for n in SKILLS},'Unexpected skills')
    for short in SKILLS:
        folder = PLUGIN/'skills'/('negoptim-codex-'+short)
        lines = (folder/'SKILL.md').read_text(encoding='utf8').splitlines()
        expect(lines[0]=='---' and lines[1]=='name: '+folder.name and lines[2].startswith('description:'),'Invalid '+short)
        if short in EXPLICIT:
            expect('allow_implicit_invocation: false' in (folder/'agents/openai.yaml').read_text(),'Missing explicit policy')
    for f in ['gate.mjs','apex-parser.bundle.mjs','apex-parser.LICENSE.txt','sf-request.mjs','sf-run.mjs',
              'approval.mjs','review-client.mjs','report.mjs','ci.mjs','init-project.mjs','check-standards.mjs']:
        expect((PLUGIN/'scripts'/f).stat().st_size>0,'Missing '+f)
    return version

def contents():
    paths = [MARKET,ROOT/'README.md',ROOT/'CHANGELOG.md']
    for file in PLUGIN.rglob('*'):
        rel = file.relative_to(PLUGIN)
        expect(not file.is_symlink() and file.resolve().is_relative_to(PLUGIN.resolve()),'External plugin file')
        expect(all(not part.startswith('.') and part not in {'node_modules','dist','work','tests','results','__pycache__'}
                   for part in rel.parts), 'Unexpected plugin path '+str(rel))
        if file.is_dir():
            continue
        expect(rel.as_posix() in {'plugin.json','README.md','hooks/hooks.json','templates/negoptim-codex.yml'} or
              (rel.parts[0]=='scripts' and (file.suffix=='.mjs' or file.name=='apex-parser.LICENSE.txt')) or
              (rel.parts[0]=='skills' and file.suffix in {'.yaml','.md','.template','.css','.html','.js','.xml'}),
              'Unexpected runtime file '+str(rel))
        paths.append(file)
    for file in sorted(paths):
        expect(file.resolve()==file and file.is_file(),'Invalid release path '+str(file))
        data=file.read_bytes()
        expect(not re.search(rb'(?i)(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|force://[a-z0-9:_-]{8,}|00D\w{12,15}!\S+|\bsk-[\w-]{20,})',data),
               'Check release content in '+str(file))
        yield file.relative_to(ROOT).as_posix(), data

def build():
    version=validate()
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,'w') as z:
        for name,data in contents():
            info=zipfile.ZipInfo(name,date_time=(1980,1,1,0,0,0))
            info.create_system=3
            info.external_attr=0o100644 << 16
            z.writestr(info,data,compress_type=zipfile.ZIP_DEFLATED,compresslevel=9)
    blob=buf.getvalue()
    digest=hashlib.sha256(blob).hexdigest()
    dest=ROOT/'dist'/('negoptim-codex-'+version+'.zip')
    dest.parent.mkdir(exist_ok=True)
    for file in (dest,dest.with_suffix('.zip.sha256')):
        expect(file.resolve()==file and not file.is_symlink(), 'Invalid release destination')
    dest.write_bytes(blob)
    dest.with_suffix('.zip.sha256').write_text(digest+'  '+dest.name+'\n',encoding='ascii',newline='\n')
    print('Built',dest.name, digest,flush=True)
    return dest

if __name__=='__main__':
    build()
