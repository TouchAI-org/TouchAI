// Generates src/styles/site-dark.generated.css: the dark theme's counterpart of every hard-coded
// colour in src/styles/site.css. Each rule that sets a literal colour is restated under
// html[data-theme='dark'] with the colour mapped by one function, so the whole page moves together:
//   · neutrals flip lightness in OKLab (paper/white surfaces → warm charcoal, ink → warm off-white),
//     keeping the warm hue and the alpha;
//   · tints of a hue become deep tints of that hue; saturated accents (the brand blue, greens) are
//     lifted slightly so they keep their contrast on dark;
//   · in shadows, dark colours stay dark (a little stronger) and white highlights fade.
// Tokens (--bg, --ink, …) are restated by the same function in theme-dark.css, so a literal and its
// token always land on the same dark value. Hand-tuned parts (wallpapers, aurora, mockups) live in
// theme-dark.css, which loads after this file.
//   node scripts/build-dark-theme.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import postcss from 'postcss';

const SRC = new URL('../src/styles/site.css', import.meta.url);
const OUT = new URL('../src/styles/site-dark.generated.css', import.meta.url);

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const toLab = ([r, g, b]) => {
    [r, g, b] = [r, g, b].map((v) => lin(v / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
};
const toRgb = ([L, a, b]) => {
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    return [
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((v) => Math.round(Math.min(1, Math.max(0, gam(v))) * 255));
};

// Neutral lightness: paper (L≈0.985) → 0.215, white → 0.255, ink (L≈0.25) → 0.94.
// Near-white canvases flip in order (sunken greys come up a step, like bubbles in a dark app);
// pure white — the raised cards — lands a step above the canvas.
const flipL = (L) =>
    L >= 0.995
        ? 0.255
        : L >= 0.85
          ? 0.215 + (0.985 - L) * 1.1
          : Math.min(0.96, Math.max(0.15, 1.19 - L));
export function mapColor([r, g, b, alpha = 1], context = 'paint') {
    const [L, A, B] = toLab([r, g, b]);
    const C = Math.hypot(A, B);
    if (context === 'shadow') {
        if (C >= 0.03) return [r, g, b, alpha];
        if (L < 0.6) return [0, 0, 0, Math.min(1, alpha * 2.2)];
        return [255, 255, 255, alpha * 0.3];
    }
    let next;
    if (C < 0.03) next = [flipL(L), A * 0.8, B * 0.8];
    else if (L > 0.82)
        next = [0.3 + (1 - L) * 0.6, A * 0.9, B * 0.9]; // light tint → deep tint
    else if (L < 0.45)
        next = [flipL(L), A, B]; // dark tinted text → light tinted text
    else next = [Math.min(0.8, L + 0.06), A, B]; // accent: a touch brighter
    return [...toRgb(next), alpha];
}

const NAMED = { white: [255, 255, 255], black: [0, 0, 0] };
const COLOR_RE =
    /#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|rgba?\(([^)]*)\)|(?<![-\w(])(white|black)(?![-\w])/g;
const parse = (m, hex, fn, named) => {
    if (named) return [...NAMED[named], 1];
    if (hex) {
        let h = hex;
        if (h.length <= 4) h = [...h].map((c) => c + c).join('');
        const n = parseInt(h.slice(0, 6), 16);
        return [
            n >> 16,
            (n >> 8) & 255,
            n & 255,
            h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1,
        ];
    }
    if (fn.includes('var(')) return null;
    const parts = fn.split(/[\s,/]+/).filter(Boolean);
    const num = (v) => (v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return [num(parts[0]), num(parts[1]), num(parts[2]), parts[3] != null ? num(parts[3]) : 1];
};
const fmt = ([r, g, b, a]) =>
    a >= 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${+a.toFixed(3)})`;
export const mapValue = (value, prop) => {
    const context =
        /shadow|drop-shadow/.test(prop) || /drop-shadow\(/.test(value) ? 'shadow' : 'paint';
    let changed = false;
    const out = value.replace(COLOR_RE, (m, hex, fn, named) => {
        // Skip colour words inside url() / identifiers.
        const c = parse(m, hex, fn, named);
        if (!c) return m;
        changed = true;
        return fmt(mapColor(c, context));
    });
    return changed ? out : null;
};

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
    const root = postcss.parse(readFileSync(SRC, 'utf8'));
    const out = postcss.root();
    const SKIP_PROPS = /^(src|font|content|mask|-webkit-mask|cursor)$/;
    root.walkRules((rule) => {
        if (rule.parent?.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
        const decls = [];
        if (rule.selector.startsWith(':root')) {
            // Tokens: restated with the same mapping (the hero aurora's colour stops are tuned by hand).
            rule.each((node) => {
                if (node.type !== 'decl' || !node.prop.startsWith('--') || /aurora/.test(node.prop))
                    return;
                const v = mapValue(node.value, /shadow/.test(node.prop) ? 'box-shadow' : 'color');
                if (v) decls.push(postcss.decl({ prop: node.prop, value: v }));
            });
            if (decls.length) {
                const next = postcss.rule({ selector: "html[data-theme='dark']" });
                decls.forEach((d) => next.append(d));
                out.append(next);
            }
            return;
        }
        rule.each((node) => {
            if (node.type !== 'decl' || node.prop.startsWith('--') || SKIP_PROPS.test(node.prop))
                return;
            if (/url\(/.test(node.value) && !/gradient/.test(node.value)) return;
            const v = mapValue(node.value, node.prop);
            if (v)
                decls.push(postcss.decl({ prop: node.prop, value: v, important: node.important }));
        });
        // A restated `background` shorthand resets background-clip (gradient text) — restate it too.
        if (decls.some((d) => d.prop === 'background'))
            rule.each((node) => {
                if (node.type === 'decl' && /background-clip$/.test(node.prop))
                    decls.push(postcss.decl({ prop: node.prop, value: node.value }));
            });
        if (!decls.length) return;
        const selector = rule.selectors
            .map((s) =>
                /^html\b/.test(s)
                    ? s.replace(/^html/, "html[data-theme='dark']")
                    : `html[data-theme='dark'] ${s}`
            )
            .join(',\n');
        const next = postcss.rule({ selector });
        decls.forEach((d) => next.append(d));
        // Keep the rule's @media / @supports wrappers.
        let target = next;
        for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) {
            const wrap = postcss.atRule({ name: p.name, params: p.params });
            wrap.append(target);
            target = wrap;
        }
        out.append(target);
    });
    // The vendored app mockups (.tai-ui): #920 ships no dark theme (tokens/semantic.css: "a dark theme
    // would only need to override" the role layer). Its primitive ramps are restated through the same
    // mapping, scoped to .tai-ui, so every role that points at them follows.
    const vendorTokens = postcss.rule({ selector: "html[data-theme='dark'] .tai-ui" });
    for (const file of ['primitive.css', 'semantic.css']) {
        const css = readFileSync(
            new URL(`../src/vendor/desktop/styles/tokens/${file}`, import.meta.url),
            'utf8'
        );
        postcss.parse(css).walkDecls(/^--(color|shadow)-/, (d) => {
            const v = mapValue(d.value, d.prop.startsWith('--shadow') ? 'box-shadow' : 'color');
            if (v) vendorTokens.append(postcss.decl({ prop: d.prop, value: v }));
        });
    }
    vendorTokens.append(postcss.decl({ prop: 'color-scheme', value: 'dark' }));
    out.append(vendorTokens);
    const header =
        '/* GENERATED by scripts/build-dark-theme.mjs from site.css — do not edit; re-run after changing site.css colours. */\n';
    writeFileSync(OUT, header + out.toString() + '\n');
    console.log('site-dark.generated.css', out.nodes.length, 'rules');
}
