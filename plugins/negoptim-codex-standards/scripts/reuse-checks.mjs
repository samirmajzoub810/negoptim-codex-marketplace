// Reuse first, for JavaScript (1.21.0): a function that repeats another one word for word.
// Looked at: the same file, the other .js files of the component, and c/appHelper and c/negoptimUiHelper when they are in the project.
// Exact copies only (spacing and comments do not count). Similar functions are left to Codex and the AI review: they often serve different needs.
import fs from 'node:fs';
import path from 'node:path';

const SHARED = ['appHelper', 'negoptimUiHelper'];
const MIN_CHARS = 60, MIN_STATEMENTS = 2; // shorter ones are a coincidence: isLoading = false, then a call
const WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'constructor']);

// Same length as the source, twice: without comments (code), and also without the content of strings and regular expressions (mask).
function masks(src) {
    const code = [...src], mask = [...src], depth = [];
    const blank = (list, i) => { if (list[i] !== '\n') list[i] = ' '; };
    let i = 0;
    const template = () => { // after the opening ` or after the } that closes ${
        while (i < src.length) {
            if (src[i] === '\\') { blank(mask, i); blank(mask, i + 1); i += 2; continue; }
            if (src[i] === '`') { i++; return; }
            if (src[i] === '$' && src[i + 1] === '{') { depth.push(0); blank(mask, i); blank(mask, i + 1); i += 2; return; }
            blank(mask, i++);
        }
    };
    while (i < src.length) {
        const c = src[i], next = src[i + 1];
        if (c === '/' && (next === '/' || next === '*')) {
            const end = next === '/' ? src.indexOf('\n', i) : src.indexOf('*/', i + 2) + 2;
            for (const stop = end <= i + 1 ? src.length : end; i < stop; i++) { blank(code, i); blank(mask, i); }
        } else if (c === '"' || c === "'" || (c === '/' && /(^|[(,=:[!&|?{};\n>]|\breturn)\s*$/.test(src.slice(Math.max(0, i - 40), i)))) {
            let set = false;
            for (i++; i < src.length && src[i] !== '\n' && (set || src[i] !== c); i++) {
                if (src[i] === '\\') blank(mask, i++);
                else if (c === '/' && src[i] === '[') set = true;
                else if (c === '/' && src[i] === ']') set = false;
                blank(mask, i);
            }
            i++;
        } else if (c === '`') { i++; template(); }
        else if (c === '{' && depth.length) { depth[depth.length - 1]++; i++; }
        else if (c === '}' && depth.length) {
            if (depth[depth.length - 1]-- > 0) i++;
            else { depth.pop(); blank(mask, i++); template(); }
        } else i++;
    }
    return { code: code.join(''), mask: mask.join('') };
}
function closing(mask, open) {
    for (let i = open, n = 0; i < mask.length; i++) {
        if (mask[i] === '{') n++;
        else if (mask[i] === '}' && --n === 0) return i;
    }
    return -1;
}
const tidy = (s) => s.replace(/\s+/g, ' ').replace(/ ?([^\w$ ]) ?/g, '$1').trim();

export function functionsOf(raw) {
    const src = raw.replace(/\r/g, ''), { code, mask } = masks(src), out = [];
    const starts = /^([ \t]*)(?:(?:export|default|static|async|get|set)\s+)*(?:function\s+([\w$]+)\s*\(([^(){}]*)\)|(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?\(?([^(){}=]*)\)?\s*=>|(#?[\w$]+)\s*=\s*(?:async\s*)?\(?([^(){}=]*)\)?\s*=>|(#?[\w$]+)\s*\(([^(){}]*)\))\s*\{/gm;
    for (const m of mask.matchAll(starts)) {
        const name = m[2] || m[4] || m[6] || m[8];
        if (WORDS.has(name)) continue;
        const open = m.index + m[0].length - 1, end = closing(mask, open);
        if (end < 0) continue;
        const body = tidy(code.slice(open + 1, end));
        if (body.length < MIN_CHARS || (mask.slice(open, end).match(/;/g) || []).length < MIN_STATEMENTS) continue;
        const args = tidy(m[3] ?? m[5] ?? m[7] ?? m[9] ?? '');
        out.push({ name, key: `${args}|${body}`, line: src.slice(0, m.index + m[1].length).split('\n').length, at: m.index });
    }
    return out;
}

const read = (f) => { try { return functionsOf(fs.readFileSync(f, 'utf8')); } catch { return []; } };
export function copiedFunctions(file, raw) {
    const own = functionsOf(raw), folder = path.dirname(file), lwc = path.dirname(folder);
    const siblings = fs.readdirSync(folder).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js') && f !== path.basename(file)).flatMap((f) => read(path.join(folder, f)).map((x) => ({ ...x, where: `./${f.slice(0, -3)}` })));
    const shared = SHARED.filter((n) => n !== path.basename(folder)).flatMap((n) => read(path.join(lwc, n, `${n}.js`)).map((x) => ({ ...x, where: `c/${n}` })));
    // the same name twice in a file: two classes or objects, which cannot call each other's function
    return own.flatMap((f) => {
        const same = [...shared, ...own.filter((o) => o.at !== f.at && o.name !== f.name), ...siblings].find((o) => o.key === f.key);
        return same ? [{ line: f.line, name: f.name, like: same.name, where: same.where || 'this file' }] : [];
    });
}
