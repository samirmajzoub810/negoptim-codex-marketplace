// Some managed Windows clients prohibit named pipes. Use private, short-lived
// descriptors there. Do not retry a failed executable (it may have side effects).
import {spawnSync as native} from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

export function spawnSync(exe,args,options={}) {
    if(process.platform!=='win32') return native(exe,args,options);
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'negoptim-codex-io-'));
    const files=['out','err'].map(name=>path.join(dir,name));
    const fds=[];
    try {
        for(const file of files) fds.push(fs.openSync(file,'wx',0o600));
        let stdin='ignore';
        if(options.input!==undefined) {
            const input=path.join(dir,'in');
            files.push(input);
            fs.writeFileSync(input,options.input,{flag:'wx',mode:0o600});
            stdin=fs.openSync(input,'r');
            fds.push(stdin);
        }
        const r=native(exe,args,{...options,input:undefined,windowsHide:true,stdio:[stdin,fds[0],fds[1]]});
        for(const fd of fds.splice(0)) fs.closeSync(fd);
        for(const [i,key] of ['stdout','stderr'].entries()) {
            if(fs.statSync(files[i]).size>(options.maxBuffer || 1024*1024)) throw Error('Subprocess output limit exceeded.');
            r[key]=fs.readFileSync(files[i],options.encoding || null);
        }
        return r;
    } finally {
        for(const fd of fds) fs.closeSync(fd);
        for(const f of files) fs.rmSync(f,{force:true});
        fs.rmdirSync(dir);
    }
}
