// HTML first: what the template of a screen says about its styles, before any CSS of its own is accepted (1.21.0, report only).
import { parseTemplate } from './ui-checks.mjs';
import { PARTS, partCss, importsOf, classesOf } from './kit-css.mjs';

const has = (n, re) => re.test(n.attrs);
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));
const lineAt = (s, i) => s.slice(0, i).split('\n').length;

// ---- Toolkit tags: kept as they are ----
const BOX = /^(?:record-id[1-6]?|description|header-icon-name|background-color[1-6]?|fields-stack-orientation|field[1-6]|render[1-6]|icon-name[1-6]|(?:greater-than|less-than)-value[1-6]|greater-than-color[1-6]|less-thancolor[1-6]|border-color[1-6])$/;
const FREE = /^(?:class|key|slot|style|title|hidden|id|role|tabindex|lwc:[\w-]+|if:[\w-]+|for:[\w-]+|data-[\w-]+|aria-[\w-]+|on\w+)$/;
export function checkToolkitHtml(raw, report) {
    const nodes = parseTemplate(raw);
    for (const n of nodes.filter((x) => x.tag === 'ntoolkit-indicators-box')) {
        const names = [...n.attrs.replace(/"[^"]*"|\{[^}]*\}/g, '""').matchAll(/([a-z][\w:-]*)/gi)].map((m) => m[1]), wrong = names.filter((a) => !BOX.test(a) && !FREE.test(a));
        if (wrong.length) report('ui-kpi', n.line, `indicatorsBox has no ${wrong.join(', ')}: it is ignored in silence`);
        if (n.parent.children.some((c) => has(c, /\bui-kpis?\b/))) report('ui-kpi', n.line, 'Toolkit boxes and our own in one row: use one kind (negoptim-codex-toolkit, section 1)');
    }
}
export function checkToolkitCss(raw, report) {
    const src = noComments(raw);
    for (const m of src.matchAll(/(^|[}\n;])([^{}@;]*\bntoolkit-[\w-]+[^{}@;]*)\{/gi)) report('ui-kpi', lineAt(src, m.index + m[1].length + m[2].search(/\S/)), 'our CSS cannot change a Toolkit component: remove this rule and use its settings');
}

// ---- report only, not given to Codex yet: read by eval/html-first/run.mjs ----
// classes with one possible answer
export function missingClasses(raw) {
    const out = [];
    for (const n of parseTemplate(raw)) {
        const literal = !/class=\{/.test(n.attrs);
        if (n.tag === 'table' && literal && !has(n, /\bui-table\b/)) out.push({ line: n.line, tag: n.tag, cls: 'slds-table slds-no-row-hover ui-table' });
        if (/^lightning-(input|combobox|textarea|dual-listbox|record-picker)$/.test(n.tag) && literal && !has(n, /\bui-field\b/) && !has(n, /type="(checkbox|toggle|checkbox-button|file|radio)"/)) out.push({ line: n.line, tag: n.tag, cls: 'ui-field' });
    }
    return out;
}
const rulesOf = (css) => [...noComments(css).replace(/@import[^;]*;/g, '').replace(/@media[^{]*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .flatMap((m) => m[1].split(',').map((s) => ({ sel: s.trim(), at: m.index + m[0].search(/\S/), decl: new Set(m[2].split(';').map((d) => d.trim().replace(/\s*:\s*/, ':').replace(/\s+/g, ' ').toLowerCase()).filter((d) => d && !d.startsWith('--'))) })));
let kit = null;
// own rules that repeat a rule of the shared styles: same = every declaration is there; near = most of them
export function repeatedStyles(css, { min = 3, near = 0.75 } = {}) {
    kit ??= PARTS.flatMap((p) => rulesOf(partCss(p)).filter((r) => /^\.ui-[\w-]+$/.test(r.sel) && r.decl.size >= 2));
    const known = new Set(PARTS.flatMap((p) => [...classesOf(partCss(p))])), out = [], src = css.replace(/\r/g, '');
    if (!importsOf(src).length) return out;
    for (const r of rulesOf(src)) {
        const cls = /\.([\w-]+)[^.]*$/.exec(r.sel)?.[1];
        if (!cls || cls === 'loader' || r.decl.size < 2) continue;
        if (known.has(cls)) { out.push({ kind: 'same name', sel: r.sel, like: `.${cls}`, line: lineAt(src, r.at) }); continue; }
        const best = kit.map((k) => ({ k, n: [...r.decl].filter((d) => k.decl.has(d)).length })).sort((a, b) => b.n / b.k.decl.size - a.n / a.k.decl.size || b.n - a.n)
            .find(({ n }) => n >= min && n / r.decl.size >= near) || null;
        const full = kit.find((k) => r.decl.size >= min && [...r.decl].every((d) => k.decl.has(d)) && r.decl.size / k.decl.size >= near);
        if (full) out.push({ kind: 'same style', sel: r.sel, like: full.sel, line: lineAt(src, r.at) });
        else if (best) out.push({ kind: 'near', sel: r.sel, like: best.k.sel, line: lineAt(src, r.at) });
    }
    return out;
}

// ---- reuse: a class that repeats another one word for word (1.21.0) ----
// Exact copies only. "Similar" styles are not reported: on the screens built so far every such hit was wrong.
const COPY = 4; // inside one component. Shorter ones are a coincidence: display, gap and align-items of two unrelated rows
export function copiedClasses(css) {
    const src = css.replace(/\r/g, ''), single = /^\.([\w-]+)$/, key = (r) => [...r.decl].sort().join(';');
    const own = rulesOf(src).filter((r) => single.test(r.sel) && !/^\.loader/.test(r.sel) && r.decl.size >= 3);
    const shared = importsOf(src).length ? PARTS.flatMap((p) => rulesOf(partCss(p)).filter((r) => single.test(r.sel) && r.decl.size >= 3)) : [];
    // a class with several rules is more than this one rule
    const once = (list, r) => list.filter((x) => x.sel === r.sel).length === 1, all = rulesOf(src), out = [];
    for (const r of own) {
        if (!once(all, r)) continue;
        const kitRule = shared.find((k) => key(k) === key(r)), twin = r.decl.size >= COPY && own.find((o) => o.at !== r.at && o.sel !== r.sel && key(o) === key(r) && once(all, o));
        if (kitRule && kitRule.sel !== r.sel) out.push({ line: lineAt(src, r.at), sel: r.sel, like: kitRule.sel, where: 'shared styles' });
        else if (twin) out.push({ line: lineAt(src, r.at), sel: r.sel, like: twin.sel, where: 'component' });
    }
    return out;
}
export function checkReuse(raw, report) {
    for (const c of copiedClasses(raw)) report('ui-reuse', c.line, `${c.sel} is the same as ${c.like}, which ${c.where === 'component' ? 'this component already has' : 'the shared styles already have'}: use ${c.like} when it has the same purpose, and remove this class`);
}
