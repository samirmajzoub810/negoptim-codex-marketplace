import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {stateDir} from './project.mjs';
import {hash} from './approval.mjs';

export const scripts=fileURLToPath(new URL('.',import.meta.url));
const skills=path.resolve(scripts,'..','skills');
const sent=(root,session)=>path.join(stateDir(root),'context-'+hash(session)+'.json');
export function reset(root,session) {fs.rmSync(sent(root,session),{force:true});}
export function guidance(root,session,files) {
    const record=sent(root,session);
    const known=new Set(fs.existsSync(record)?JSON.parse(fs.readFileSync(record,'utf8')):[]);
    const wanted=new Set();
    for(const f of files) {
        const p='/'+f.name.replace(/\\/g,'/');
        let body=f.added;
        if(/\.(cls|trigger)$/i.test(p)) {
            wanted.add('apex');
            if(/\b(select|insert|update|upsert|delete|database)\b/i.test(body)) wanted.add('data-access');
            if(/Batchable|Queueable|Schedulable|@future|EventBus|enqueueJob/i.test(body)) wanted.add('async');
            if(/HttpRequest|callout|Messaging\.|ContentVersion|Metadata\.Operations/i.test(body)) wanted.add('integration');
        } else if(/\/lwc\//i.test(p)) {
            wanted.add('lwc');
            if(/gridSettings|grid-settings/i.test(body)) wanted.add('grid-settings');
            if(/ntoolkit-|ui-kpi/i.test(body)) wanted.add('toolkit');
            if(/ui-(action-bar|legend|col-edit|row-ok|row-error|level-late)|validat.*line/i.test(body)) wanted.add('line-validation');
        } else if(/\/aura\/|\.(page|component|cmp|app|evt)$/i.test(p)) wanted.add('legacy-ui');
        else if(/\.xml$/.test(p)) wanted.add('metadata');
    }
    const lines=[];
    for(const name of wanted) {
        if(known.has(name)) continue;
        const file=path.join(skills,'negoptim-codex-'+name,'SKILL.md');
        const text=fs.readFileSync(file,'utf8').replace(/\r/g,'').replace(/^---\n[\s\S]*?\n---\n/,'')
            .replace(/## Company rules[\s\S]*?(?=\n## )/,'').replace(/<!-- loader-css -->[\s\S]*?<!-- \/loader-css -->/,'');
        lines.push('Read '+file+' for the complete standard.');
        if(lines.join('\n').length+text.length<20000) lines.push(text);
        else lines.push('Read this skill before continuing. Only the reference fits this patch.');
        known.add(name);
    }
    if(lines.length) fs.writeFileSync(record,JSON.stringify([...known]));
    return [...lines.filter(l=>l.startsWith('Read ')),...lines.filter(l=>!l.startsWith('Read '))].join('\n');
}
export function patchFiles(command) {
    const files=[];
    let f;
    for(const line of command.replace(/\r/g,'').split('\n')) {
        const m=/^\*\*\* (Add|Delete|Update) File: (.+)$/.exec(line);
        if(m) { f={name:m[2],added:'',removed:''};files.push(f); }
        else if(f && line.startsWith('*** Move to: ')) {f.old=f.name;f.name=line.slice(13);}
        else if(f && line[0]==='+') f.added+=line.slice(1)+'\n';
        else if(f && line[0]==='-') f.removed+=line.slice(1)+'\n';
    }
    return files;
}
export function interfaces(files) {
    const rules=[[/\/lwc\/.*\.js$/i,/@api\b/g,'@api'],[/\.(cls|trigger)$/i,/\bglobal\b/gi,'global'],[/\.js-meta\.xml$/i,/<property\b/g,'<property>']];
    const out=[];
    for(const f of files) {
        const name='/'+f.name.replace(/\\/g,'/');
        if(/__tests__|\.test\.js$/.test(name)) continue;
        for(const [match,pattern,label] of rules) {
            const count=t=>(t.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|<!--[\s\S]*?-->/g,'').match(pattern)||[]).length;
            if(match.test(name) && count(f.added)>count(f.removed)) out.push(label+' in '+f.name);
        }
    }
    return out;
}
