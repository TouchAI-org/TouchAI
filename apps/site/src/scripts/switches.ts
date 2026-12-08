// Language and theme switches, ported from the previous site (origin/main
// apps/site/src/pages/index.astro, the inline page script): the same glimm sweep with the same
// options plays across the screen, and the switch happens at its midpoint (playGlimmSweep,
// setTheme and the click handler are copied from there). Two adaptations for this site:
//   · the homepage now exists as two built pages (/ and /en/), so setLanguage swaps this page's text
//     with the other page's in place (same template, so the two DOMs line up node for node) and
//     updates the URL, instead of looking strings up in a translations table;
//   · the press feedback (interactive-click / is-pressing) is limited to the two switches.
import { createShader, playSweep } from 'glimm';

const root = document.documentElement;

// ---------- theme (old setTheme; theme-color follows this site's dark canvas) ----------
const setTheme = (theme: string) => {
    const nextTheme = theme === 'dark' ? 'dark' : 'light';
    const lang = document.documentElement.lang === 'en' ? 'en' : 'zh';
    document.documentElement.dataset.theme = nextTheme;
    document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', nextTheme === 'dark' ? '#121211' : '#ffffff');
    const themeToggle = document.querySelector('.theme-toggle');
    if (themeToggle) {
        const nextLabel =
            lang === 'en'
                ? nextTheme === 'dark'
                    ? 'Switch to light mode'
                    : 'Switch to dark mode'
                : nextTheme === 'dark'
                  ? '切换白天模式'
                  : '切换黑夜模式';
        themeToggle.setAttribute('aria-pressed', String(nextTheme === 'dark'));
        themeToggle.setAttribute('aria-label', nextLabel);
        themeToggle.setAttribute('title', nextLabel);
    }
    localStorage.setItem('touchai-theme', nextTheme);
    document.dispatchEvent(new CustomEvent('touchai:theme', { detail: nextTheme }));
};

// ---------- language: swap this page's text with the other built page's ----------
const pathFor = (lang: 'zh' | 'en') => (lang === 'en' ? '/en/' : '/');
const pages = new Map<string, Promise<Document>>();
const loadPage = (url: string) => {
    let page = pages.get(url);
    if (!page) {
        page = fetch(url, { credentials: 'same-origin' })
            .then((response) => {
                if (!response.ok) throw new Error(String(response.status));
                return response.text();
            })
            .then((html) => new DOMParser().parseFromString(html, 'text/html'));
        page.catch(() => pages.delete(url));
        pages.set(url, page);
    }
    return page;
};

// Copy that scripts write at runtime (typing, counters, key captions) is left to those scripts,
// which re-render on `touchai:lang`; runtime-only nodes are not in the other page at all.
const SKIP =
    '[data-i18n-skip], #kb3Keys, #kb3Act, [data-kb-typed], .sw-typed, #hcTyped, [data-count], [data-speed], [data-github-stat], [data-key-alt], [data-key-ctrl]';
const RUNTIME = '[data-rt], canvas.glimm-click-layer';
const ATTRS = [
    'alt',
    'aria-label',
    'title',
    'placeholder',
    'content',
    'href',
    'src',
    'data-href',
    'data-question',
    'data-label',
    'data-placeholder',
];
const OPAQUE = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);
let mismatches: string[] = [];

const kids = (el: Element) => Array.from(el.children).filter((c) => !c.matches(RUNTIME));

// Text between child elements, slot by slot, so a translation only touches text nodes.
const textSlots = (el: Element) => {
    const slots: { nodes: Text[]; before: Element | null }[] = [{ nodes: [], before: null }];
    el.childNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) {
            if ((node as Element).matches(RUNTIME)) return;
            slots[slots.length - 1]!.before = node as Element;
            slots.push({ nodes: [], before: null });
        } else if (node.nodeType === Node.TEXT_NODE) {
            slots[slots.length - 1]!.nodes.push(node as Text);
        }
    });
    return slots;
};
const syncText = (cur: Element, next: Element) => {
    const a = textSlots(cur);
    const b = textSlots(next);
    a.forEach((slot, i) => {
        const want = b[i]?.nodes.map((n) => n.data).join('') ?? '';
        const have = slot.nodes.map((n) => n.data).join('');
        if (want === have) return;
        if (slot.nodes.length) {
            slot.nodes[0]!.data = want;
            slot.nodes.slice(1).forEach((n) => n.remove());
        } else if (want) {
            cur.insertBefore(document.createTextNode(want), slot.before);
        }
    });
};
const walk = (cur: Element, next: Element) => {
    for (const name of ATTRS) {
        const value = next.getAttribute(name);
        if (value !== null && cur.getAttribute(name) !== value) cur.setAttribute(name, value);
    }
    if (OPAQUE.has(cur.tagName)) return;
    const a = kids(cur);
    const b = kids(next);
    if (a.length !== b.length || a.some((el, i) => el.tagName !== b[i]!.tagName)) {
        // Different structure (should not happen: both pages share one template). Replace the
        // subtree so the copy is still right, and record it for the tests.
        mismatches.push(cur.id || cur.className.toString() || cur.tagName);
        cur.innerHTML = next.innerHTML;
        return;
    }
    syncText(cur, next);
    a.forEach((el, i) => {
        if (!el.matches(SKIP)) walk(el, b[i]!);
    });
};
const HEAD =
    'title, meta[name="description"], meta[name="keywords"], meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"]';

const setLanguage = async (language: string) => {
    const lang = language === 'en' ? 'en' : 'zh';
    const next = await loadPage(pathFor(lang));
    mismatches = [];
    const heads = Array.from(next.head.querySelectorAll(HEAD));
    document.head.querySelectorAll(HEAD).forEach((node, i) => {
        const other = heads[i];
        if (!other || other.tagName !== node.tagName) return;
        if (node.tagName === 'TITLE') node.textContent = other.textContent;
        else walk(node, other);
    });
    walk(document.body, next.body);
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    history.replaceState(history.state, '', pathFor(lang) + location.search + location.hash);
    // The theme switch's label is per language.
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    localStorage.setItem('touchai-language', lang);
    (window as unknown as { __touchaiLangMismatches: string[] }).__touchaiLangMismatches =
        mismatches;
    document.dispatchEvent(new CustomEvent('touchai:lang', { detail: lang }));
};

// ---------- glimm sweep (old playGlimmSweep, verbatim) ----------
let glimmCanvas: HTMLCanvasElement | null = null;
let glimmController: ReturnType<typeof createShader> | null = null;
let glimmUnavailable = false;

const ensureGlimmController = () => {
    if (glimmController || glimmUnavailable) return glimmController;

    glimmCanvas = document.createElement('canvas');
    glimmCanvas.className = 'glimm-click-layer';
    glimmCanvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(glimmCanvas);

    try {
        glimmController = createShader({
            canvas: glimmCanvas,
            palette: 'berry',
            direction: 'ltr',
            bandTight: 0.78,
            brightness: document.documentElement.dataset.theme === 'dark' ? 1.26 : 1.48,
            waveAmount: 1.34,
            rippleAmount: 1.24,
            waveSpeed: 1.16,
            swellAmount: 1.1,
        });
    } catch (error) {
        glimmUnavailable = true;
        glimmCanvas.remove();
        glimmCanvas = null;
    }

    return glimmController;
};

let activeGlimmSweep: ReturnType<typeof playSweep> | null = null;
const playGlimmSweep = (
    midpointAction: () => unknown,
    options: Partial<Parameters<typeof playSweep>[1]> = {}
) => {
    const controller = ensureGlimmController();
    if (!controller) {
        midpointAction?.();
        return Promise.resolve();
    }
    activeGlimmSweep?.cancel?.();
    document.body.classList.add('is-glimm-transitioning');
    controller.setBrightness(document.documentElement.dataset.theme === 'dark' ? 1.26 : 1.48);
    let handle;
    try {
        handle = playSweep(controller, {
            palette: options.palette ?? 'berry',
            direction: options.direction ?? 'ltr',
            sweepMs: options.sweepMs ?? 1320,
            outroMs: options.outroMs ?? 860,
            bandTight: options.bandTight ?? 0.78,
            peakAlpha: options.peakAlpha ?? 1.16,
            brightness:
                options.brightness ??
                (document.documentElement.dataset.theme === 'dark' ? 1.26 : 1.48),
            waveAmount: options.waveAmount ?? 1.34,
            rippleAmount: options.rippleAmount ?? 1.24,
            waveSpeed: options.waveSpeed ?? 1.16,
            swellAmount: options.swellAmount ?? 1.1,
            onMidpoint: async () => {
                await midpointAction?.();
            },
            onComplete: () => {
                document.body.classList.remove('is-glimm-transitioning');
                activeGlimmSweep = null;
            },
        });
    } catch (error) {
        glimmUnavailable = true;
        glimmCanvas?.remove();
        glimmCanvas = null;
        glimmController = null;
        return Promise.resolve(midpointAction?.()).finally(() => {
            document.body.classList.remove('is-glimm-transitioning');
            activeGlimmSweep = null;
        });
    }
    activeGlimmSweep = handle;
    return handle.done.finally(() => {
        document.body.classList.remove('is-glimm-transitioning');
    });
};

// ---------- wiring (old click handler; press feedback on the two switches) ----------
const savedTheme = localStorage.getItem('touchai-theme');
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
setTheme(savedTheme || (prefersDark ? 'dark' : 'light'));

document.querySelectorAll<HTMLElement>('.theme-toggle, .lang-toggle').forEach((target) => {
    target.classList.add('interactive-click');
    target.addEventListener('pointerdown', () => {
        target.classList.add('is-pressing');
    });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach((eventName) => {
        target.addEventListener(eventName, () => target.classList.remove('is-pressing'));
    });
});

document.querySelectorAll<HTMLElement>('.theme-toggle, .lang-toggle').forEach((target) => {
    target.addEventListener(
        'click',
        (event) => {
            event.stopImmediatePropagation();
            event.preventDefault();
            target.classList.remove('is-pressing');
            const nextLanguage = document.documentElement.lang === 'en' ? 'zh' : 'en';
            // Fetch the other page as the sweep starts, so it is ready by the midpoint.
            if (target.classList.contains('lang-toggle')) void loadPage(pathFor(nextLanguage));
            playGlimmSweep(() => {
                if (target.classList.contains('theme-toggle')) {
                    setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
                    return;
                }
                return setLanguage(nextLanguage).catch(() => {
                    // Offline or blocked: fall back to opening the other page.
                    location.href = pathFor(nextLanguage) + location.hash;
                });
            });
        },
        true
    );
});

// Warm the other language once the page is idle.
const langToggle = document.querySelector('.lang-toggle');
if (langToggle) {
    const warm = () => void loadPage(pathFor(root.lang === 'en' ? 'zh' : 'en'));
    langToggle.addEventListener('pointerenter', warm, { once: true });
    ('requestIdleCallback' in window ? window.requestIdleCallback : setTimeout)(warm, {
        timeout: 4000,
    } as never);
}

(window as unknown as { __touchaiSwitches: unknown }).__touchaiSwitches = {
    setTheme,
    setLanguage,
    playGlimmSweep,
};
