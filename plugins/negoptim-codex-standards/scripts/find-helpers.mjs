import fs from 'node:fs';
import path from 'node:path';
import {projectRoot} from './project-files.mjs';
import {packageDirs} from './checks.mjs';
import {sf,queryCli} from './salesforce.mjs';

const root=projectRoot(process.cwd());
if(!root) throw Error('Run from a Salesforce DX project.');
const names=['NegoptimHelper','NegoptimBatch','BatchFactory','appHelper'];
const seen=new Set();
function walk(dir) {
    for (const item of fs.readdirSync(dir,{withFileTypes:true})) {
        if(item.name.startsWith('.') || ['node_modules','staticresources'].includes(item.name)) continue;
        const file=path.join(dir,item.name);
        if(item.isDirectory()) walk(file);
        else if(item.isFile() && names.some(n=>item.name===n+(n==='appHelper'?'.js':'.cls'))) {
            seen.add(path.parse(item.name).name);
            console.log('Project: '+path.relative(root,file));
        }
    }
}
for(const dir of packageDirs(root)) walk(path.resolve(root,dir));
const args=process.argv.slice(2);
if(args[0]==='--org' && args.length===2 && /^[a-zA-Z0-9_][\w.+@-]*$/.test(args[1])) {
    for(const [q,flags] of [
        ["SELECT Name, NamespacePrefix FROM ApexClass WHERE Name IN ('NegoptimHelper','NegoptimBatch','BatchFactory')",[]],
        ["SELECT DeveloperName, NamespacePrefix FROM LightningComponentBundle WHERE DeveloperName = 'appHelper'",['--use-tooling-api']]
    ]) {
        const result=queryCli(sf,['data','query','--query',q,'--target-org',args[1],...flags],root);
        if(!Array.isArray(result?.records)) {console.log('Org lookup incomplete. Do not infer absence.');continue;}
        for(const row of result.records) {
            const name=row.Name || row.DeveloperName;
            if(!names.includes(name)) continue;
            seen.add(name);
            console.log('Org: '+name+(row.NamespacePrefix?' (managed package, verify public surface and namespace)':' (unmanaged)'));
        }
    }
} else console.log('Local only. Use --org <alias> for an authorized read-only lookup.');
console.log('Not found in checked sources: '+(names.filter(n=>!seen.has(n)).join(', ')||'none'));
