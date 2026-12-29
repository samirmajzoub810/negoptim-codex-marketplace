// After a successful deployment: commits the deployed files, and only those, on the present branch. Never pushes.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from './process.mjs';
import { uncommitted } from './scope.mjs';

const git = (root, args, extra = {}) => spawnSync('git', ['--literal-pathspecs', ...args], { cwd: root, encoding: 'utf8', timeout: 90000, maxBuffer: 50e6,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' }, ...extra });
const slashes = (t) => t.replace(/[\\/]+/g, '/');
// Salesforce names a component by its deployed file ("classes/A.cls", "lwc/b", "objects/C__c.object" with "C__c.D__c")
const isComponent = (f, c) => {
    const p = `/${slashes(f)}`, parts = c.name.split('.');
    if (p.endsWith(`/${c.file}`) || p.endsWith(`/${c.file}-meta.xml`) || p.includes(`/${c.file}/`)) return true;
    return p.includes(`/${c.file.split('/')[0]}/`) && path.basename(f).startsWith(`${parts.at(-1)}.`) && (parts.length < 2 || p.includes(`/${parts[0]}/`));
};

// Returns { files, hash } after a commit, { files: [] } when there was nothing to commit, or { files, problem }.
export function commitDeployed(root, dirs, org, id, components) {
    const open = uncommitted(root, dirs);
    if (!open.length) return { files: [] };
    if (!components?.length) return {files:[],problem:'No confirmed component list. Changes remain pending.'};
    const files=open.filter(f=>components.some(c=>isComponent(f,c)));
    if(files.some(f=>git(root,['diff','--cached','--quiet','--',f]).status!==0))
        return {files,problem:'Deployed files already staged. Commit manually to preserve the index.'};
    if (!files.length) return { files, problem: 'the output does not show which files were deployed' };
    if (git(root, ['symbolic-ref', '-q', 'HEAD']).status !== 0) return { files, problem: 'no branch is checked out' };
    if (['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD'].some((f) => fs.existsSync(path.resolve(root, git(root, ['rev-parse', '--git-path', f]).stdout.trim())))) return { files, problem: 'a merge or rebase is in progress' };
    const input = files.join('\0'), list = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    const fresh = files.filter((f) => git(root, ['ls-files', '--error-unmatch', '--', f]).status !== 0);
    // one name per component: the folder of an LWC, "A.cls" for its two files, "fr.translation" for the others
    const shown = [...new Set(files.map((f) => /\/(?:lwc|aura)\/([^/]+)\//.exec(`/${slashes(f)}`)?.[1] || path.basename(f).replace(/-meta\.xml$/, '')))];
    const body = `${id ? `Deployment ${id}\n\n` : ''}Files:\n${files.map((f) => `- ${slashes(f)}`).join('\n')}`;
    const title = `Deploy${org ? ` to ${org}` : ''}: ${shown.slice(0, 3).join(', ')}${shown.length > 3 ? ` and ${shown.length - 3} more` : ''}`;
    let r = git(root, ['add', ...list], { input });
    // --only: what the developer staged in other files stays staged and is not committed
    if (r.status === 0) r = git(root, ['commit', '-q', '-m', title, '-m', body, '--only', ...list], { input });
    if (r.status !== 0) {
        if (fresh.length) git(root, ['reset', '-q', ...list], { input: fresh.join('\0') });
        return { files, problem: `git commit failed: ${(r.stderr || r.stdout || r.error?.message || 'no message').trim().split('\n').slice(-3).join(' ').slice(0, 300)}` };
    }
    return { files, title, hash: git(root, ['rev-parse', '--short', 'HEAD']).stdout.trim() };
}
