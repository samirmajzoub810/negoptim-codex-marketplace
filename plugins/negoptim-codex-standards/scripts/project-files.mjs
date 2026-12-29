import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { packageDirs } from './checks.mjs';

export const inside = (parent,file) => {
    const rel=path.relative(parent,file);
    return !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep);
};
export function projectRoot(start) {
    for(let d=path.resolve(start);;d=path.dirname(d)) {
        if(fs.existsSync(path.join(d,'sfdx-project.json'))) return fs.realpathSync(d);
        if(path.dirname(d)===d) return null;
    }
}
export function sourceHash(root,cwd,dirs) {
    const h=crypto.createHash('sha256');
    const packages=packageDirs(root).map(p=>path.resolve(root,p));
    const walk=p=>{
        const st=fs.lstatSync(p);
        if(st.isSymbolicLink()) throw Error('Use real package paths, without symlinks.');
        if(st.isDirectory()) {
            for(const name of fs.readdirSync(p).sort()) {
                if(['.git','.sf','.sfdx','.negoptim-codex','negoptim-codex-review','node_modules'].includes(name)) continue;
                walk(path.join(p,name));
            }
        } else if (st.isFile()) {
            h.update(JSON.stringify([path.relative(root,p),st.size])).update(fs.readFileSync(p));
        } else throw Error('Unsupported package file.');
    };
    for(const p of packages) {
        if(!inside(root,p) || !inside(root,fs.realpathSync(p))) throw Error('Package path outside the project.');
        walk(p);
    }
    for(const d of dirs) {
        const p=path.resolve(cwd,d);
        if(!packages.some(base=>inside(base,p) && inside(base,fs.realpathSync(p)))) throw Error('Deploy scope must be within a project package.');
    }
    for(const name of ['sfdx-project.json','.forceignore','.negoptim-codex-standards.json','.negoptim-codex-exceptions.json','.negoptim-codex-baseline.json']) {
        const p=path.join(root,name);
        if(fs.existsSync(p)) walk(p);
    }
    return h.digest('hex');
}
