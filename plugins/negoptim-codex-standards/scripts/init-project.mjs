// Developer-run setup. No org, marketplace or client settings changes.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {packageDirs} from './checks.mjs';
import {learn} from './undecided.mjs';
import {projectRoot,inside} from './project-files.mjs';
import {spawnSync} from './process.mjs';
import {ensureReviewFiles} from './review-files.mjs';
import {stateDir} from './project.mjs';

const args=process.argv.slice(2), root=projectRoot(process.cwd());
const here=path.dirname(fileURLToPath(import.meta.url));
if(!root || args.some(a=>!['--auto','--ci'].includes(a))) throw Error('Usage from a DX project: node init-project.mjs [--auto] [--ci]');
const dirs=packageDirs(root);
if(!dirs.length || dirs.some(p=>!inside(root,fs.realpathSync(path.resolve(root,p))))) throw Error('Check DX package paths.');
function create(file,body) {
    const dest=path.join(root,file);
    if(fs.existsSync(dest)) { console.log('Kept '+file);return; }
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    if(!inside(root,fs.realpathSync(path.dirname(dest)))) throw Error('External directory is not a project destination.');
    fs.writeFileSync(dest,body,{flag:'wx'});
    console.log('Created '+file);
}
create('.negoptim-codex-standards.json',JSON.stringify({mode:args.includes('--auto')?'auto':'manual',protectedOrgs:[],aiReview:'required',enforcement:'advise',rules:{}},null,2)+'\n');
create('.negoptim-codex-exceptions.json','[]\n');
if(!fs.existsSync(path.join(root,'.negoptim-codex-known-syntax.json')))
    create('.negoptim-codex-known-syntax.json',JSON.stringify({known:learn(root,dirs)},null,2)+'\n');
if(!fs.existsSync(path.join(root,'.negoptim-codex-baseline.json'))) {
    const r=spawnSync(process.execPath,[path.join(here,'check-standards.mjs'),'--root',root,'--update-baseline',...dirs.map(d=>path.resolve(root,d))],{cwd:root,encoding:'utf8'});
    if(r.status!==0) throw Error('Baseline generation failed. Verify package contents.');
}
stateDir(root);ensureReviewFiles(root);
if(args.includes('--ci')) {
    for(const f of ['check-standards.mjs','process.mjs','html-first.mjs','kit-css.mjs','reuse-checks.mjs','checks.mjs','scope.mjs','project.mjs','review-files.mjs','apex-ast.mjs','apex-parser.bundle.mjs','apex-parser.LICENSE.txt','ui-checks.mjs','undecided.mjs','ci.mjs'])
        create('.negoptim-codex-ci/scripts/'+f,fs.readFileSync(path.join(here,f)));
    const kit='skills/negoptim-codex-lwc/assets/uiKit';
    for(const name of fs.readdirSync(path.join(here,'..',kit))) {
        for(const f of fs.readdirSync(path.join(here,'..',kit,name))) {
            const rel=path.join(kit,name,f);
            create(path.join('.negoptim-codex-ci',rel),fs.readFileSync(path.join(here,'..',rel)));
        }
    }
    create('.github/workflows/negoptim-codex.yml',fs.readFileSync(path.join(here,'../templates/negoptim-codex.yml')));
}
console.log('Review the Codex-only settings and files before committing. Existing settings were preserved.');
