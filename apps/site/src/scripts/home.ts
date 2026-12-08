const root = document.documentElement;
const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const canObserve = 'IntersectionObserver' in window;

// Mac users see their own modifier glyphs.
if (root.dataset.os === 'mac') {
    document
        .querySelectorAll<HTMLElement>('[data-key-alt]')
        .forEach((key) => (key.textContent = '⌥'));
    document
        .querySelectorAll<HTMLElement>('[data-key-ctrl]')
        .forEach((key) => (key.textContent = '⌘'));
}
// The language switch (scripts/switches.ts) swaps the page's text in place; copy that lives in
// this script follows <html lang>.
const isEn = () => root.lang === 'en';

// ---------- Nav (PR #919): a soft backdrop once the page scrolls ----------
const nav = document.querySelector<HTMLElement>('#nav');

// ---------- Scroll-linked effects (one rAF per frame) ----------
const statementSec = document.querySelector<HTMLElement>('#statementSec');
const statement = document.querySelector<HTMLElement>('#statement');
const words = statement ? Array.from(statement.querySelectorAll<HTMLElement>('.w')) : [];
let ticking = false;

// While a pinned screen is still playing, a chevron at the bottom says "keep scrolling";
// it fades out over the last stretch of the pin.
const scrollCue = document.querySelector<HTMLElement>('#scrollCue');
const pinned = [
    ['#statementSec', 0],
    ['#altTour', 0],
    ['.scenes-grid', -1],
] as const;
const pinnedEls = pinned
    .map(([sel, top]) => [document.querySelector<HTMLElement>(sel), top] as const)
    .filter((entry): entry is readonly [HTMLElement, 0 | -1] => Boolean(entry[0]));
function syncScrollCue() {
    if (!scrollCue) return;
    const vh = window.innerHeight;
    const on = pinnedEls.some(([el, top]) => {
        const rect = el.getBoundingClientRect();
        const pinAt = top === -1 ? pinTop() + 2 : 1;
        return rect.top <= pinAt && rect.bottom > vh * 1.12;
    });
    scrollCue.classList.toggle('on', on);
}
const onScroll = () => {
    ticking = false;
    const vh = window.innerHeight;
    nav?.classList.toggle('is-stuck', window.scrollY > 8);

    if (statementSec && statement && words.length) {
        // The section is taller than the screen and its text sticks: progress runs while it is pinned.
        const rect = statementSec.getBoundingClientRect();
        const span = Math.max(1, rect.height - vh);
        const p = reduceMotion ? 1 : Math.min(1, Math.max(0, -rect.top / span));
        const lit = reduceMotion ? words.length : Math.ceil(Math.min(1, p / 0.82) * words.length);
        words.forEach((word, i) => word.classList.toggle('on', i < lit));
    }
    syncDemoToScroll();
    syncScrollCue();
};
const requestTick = () => {
    if (!ticking) {
        ticking = true;
        requestAnimationFrame(onScroll);
    }
};
window.addEventListener('scroll', requestTick, { passive: true });
window.addEventListener('resize', requestTick);

// ---------- Reveal on enter ----------
const revealables = document.querySelectorAll<HTMLElement>('.rv');
if (reduceMotion || !canObserve) {
    revealables.forEach((el) => el.classList.add('in'));
} else {
    const io = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                entry.target.classList.add('in');
                io.unobserve(entry.target);
            }
        },
        { rootMargin: '0px 0px -6% 0px', threshold: 0.08 }
    );
    revealables.forEach((el) => io.observe(el));
}

// ---------- Scenes: the active step drives the sticky window ----------
// The scene window sticks to the top of the screen (.scene-sticky `top`); scene 01 counts its
// tabs from the moment it pins.
const sceneSticky = document.querySelector<HTMLElement>('.scene-sticky');
const pinTop = () => {
    const top = sceneSticky ? parseFloat(getComputedStyle(sceneSticky).top) : NaN;
    return Number.isFinite(top) ? top : window.innerHeight * 0.14;
};
const sceneWin = document.querySelector<HTMLElement>('#sceneWin');
const steps = Array.from(document.querySelectorAll<HTMLElement>('.step[data-step]'));
const selectScene = (id: string) => {
    if (!sceneWin || sceneWin.dataset.scene === id) return;
    sceneWin.dataset.scene = id;
    steps.forEach((step) => {
        if (step.dataset.step === id) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
    });
    sceneWin.querySelectorAll<HTMLElement>('[data-panel]').forEach((panel) => {
        panel.setAttribute('aria-hidden', String(panel.dataset.panel !== id));
    });
    syncDemoToScroll();
};
document.querySelectorAll<HTMLButtonElement>('[data-goto]').forEach((button) => {
    button.addEventListener('click', () => {
        const id = button.dataset.goto!;
        selectScene(id);
        if (window.matchMedia?.('(min-width: 961px)').matches) {
            const step = button.closest<HTMLElement>('.step');
            if (!step) return;
            const behavior = reduceMotion ? 'auto' : 'smooth';
            // Land at the start of the step so its scene plays from the first frame.
            const top = step.getBoundingClientRect().top + window.scrollY;
            const at = id === 'context' ? pinTop() - 1 : window.innerHeight * 0.5 - 2;
            window.scrollTo({ top: top - at, behavior });
        }
    });
});
if (sceneWin && steps.length && canObserve) {
    const io = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting) selectScene((entry.target as HTMLElement).dataset.step!);
            }
        },
        { rootMargin: '-45% 0px -45% 0px' }
    );
    steps.forEach((step) => io.observe(step));
}

// ---------- Scene 06: one keyboard-only flow, exactly as the #920 app handles the keys ----------
// The window is the app's own SearchView pieces (KeyboardFlowWindow.vue); this only picks the state.
// Alt+Space (global shortcut) → "@季度" opens the file picker in the fresh window (nothing highlighted:
// autoSelectFirst = floatingPicker = false) → ↓ highlights the first file → Tab references it →
// "/ppt" opens the skill picker → ↓ highlights → Tab inserts the skill → type → Enter sends (the
// window becomes a conversation) → Enter approves the command (AskUserApproval) → Alt+Space hides.
// Sources: searchInteraction.ts route(), useSearchLogic.ts handleEditorKeyDown(),
// useFileAutocomplete.ts FILE_TRIGGER, useSkillAutocomplete.ts SKILL_TRIGGER_PATTERN,
// autocomplete.ts handleAutocompleteKeyDown(), QuickSearchPanel shortcuts, AskUserApproval.vue
// handleKey(), core/window/search/mod.rs (Alt+Space on a visible, focused window hides it).
type KbBeat = {
    // A chord is pressed together; a sequence is typed one key after another.
    chord?: string[];
    seq?: string[];
    label: string[];
    act: string;
    // Text the sequence types (grows with the keys).
    type?: string;
};
// What the window shows once a beat has happened.
type KbView = {
    on: 'none' | 'fresh' | 'convo';
    pop?: 'file' | 'skill';
    hl?: -1 | 0;
    file?: boolean;
    skill?: boolean;
    text?: string;
    approval?: boolean;
    answer?: boolean;
};
const pinyin = (s: string) =>
    s
        .toUpperCase()
        .split('')
        .map((c) => (c === ' ' ? 'Space' : c));
// Chinese types through the IME (pinyin + Space commits); English types the letters.
const kbBeats = (en: boolean): (KbBeat & { view: KbView })[] => {
    const at = en ? '@Q3' : '@季度';
    const ask = en ? 'summarize into 3 slides' : '总结要点，做成三页';
    return [
        { label: [], act: en ? 'No mouse, start to finish' : '全程不碰鼠标', view: { on: 'none' } },
        {
            chord: ['Alt', 'Space'],
            label: ['Alt', 'Space'],
            act: en ? 'Summon TouchAI' : '唤起 TouchAI',
            view: { on: 'fresh' },
        },
        {
            seq: ['ShiftLeft+2', ...pinyin(en ? 'q3' : 'jidu ')],
            label: ['@'],
            act: en ? 'Type @ to find a file' : '输入 @ 搜文件',
            type: at,
            view: { on: 'fresh', pop: 'file', hl: -1 },
        },
        {
            chord: ['ArrowDown'],
            label: ['↓'],
            act: en ? 'Highlight the file' : '选中文件',
            view: { on: 'fresh', pop: 'file', hl: 0, text: at },
        },
        {
            chord: ['Tab'],
            label: ['Tab'],
            act: en ? 'Reference it' : '引用这个文件',
            view: { on: 'fresh', file: true },
        },
        {
            seq: ['Slash', ...pinyin('ppt')],
            label: ['/'],
            act: en ? 'Type / for skills' : '输入 / 调出技能',
            type: '/ppt',
            view: { on: 'fresh', file: true, pop: 'skill', hl: -1 },
        },
        {
            chord: ['ArrowDown'],
            label: ['↓'],
            act: en ? 'Highlight the skill' : '选中技能',
            view: { on: 'fresh', file: true, pop: 'skill', hl: 0, text: '/ppt' },
        },
        {
            chord: ['Tab'],
            label: ['Tab'],
            act: en ? 'Insert the skill' : '插入技能',
            view: { on: 'fresh', file: true, skill: true },
        },
        {
            seq: en
                ? pinyin(ask)
                : [...pinyin('zongjieyaodian'), 'Comma', ...pinyin('zuochengsanye ')],
            label: [en ? 'Type' : '输入'],
            act: en ? 'Say what you need' : '说清要求',
            type: ask,
            view: { on: 'fresh', file: true, skill: true },
        },
        {
            chord: ['Enter'],
            label: ['Enter'],
            act: en ? 'Send' : '发送',
            view: { on: 'convo', approval: true },
        },
        {
            chord: ['Enter'],
            label: ['Enter'],
            act: en ? 'Approve' : '批准执行',
            view: { on: 'convo', answer: true },
        },
        {
            chord: ['Alt', 'Space'],
            label: ['Alt', 'Space'],
            act: en ? 'Press again to hide' : '再按一次，收起',
            view: { on: 'none' },
        },
    ];
};
let KB_BEATS = kbBeats(isEn());
const kb3 = document.querySelector<HTMLElement>('#kb3');
const kbw = kb3?.querySelector<HTMLElement>('.kbw') ?? null;
const kbScreen = kb3?.querySelector<HTMLElement>('.kb3-screen') ?? null;
const kbEditor = kbw?.querySelector<HTMLElement>('[data-kb-window="fresh"] [data-kb-editor]') ?? null;
const kbTyped = kbEditor?.querySelector<HTMLElement>('[data-kb-typed]') ?? null;
const kbFileShell = kbw?.querySelector<HTMLElement>('[data-kb-shell="file"]') ?? null;
const kb3Step = document.querySelector<HTMLElement>('.step[data-step="keys"]');
const kb3Keys = document.querySelector<HTMLElement>('#kb3Keys');
const kb3Act = document.querySelector<HTMLElement>('#kb3Act');
const kb3KeyEls = kb3 ? Array.from(kb3.querySelectorAll<HTMLElement>('[data-k]')) : [];
// The window keeps the app's own pixel sizes and is zoomed to the space it has.
if (kbw && kbScreen && 'ResizeObserver' in window) {
    new ResizeObserver(() => {
        // Phones get a narrower window (460px, as if resized) so its text stays readable.
        const w = window.matchMedia('(max-width: 560px)').matches ? 460 : 600;
        const s = Math.min(1, (kbScreen.clientWidth * 0.96) / w, kbScreen.clientHeight / 440);
        kbw.style.setProperty('--kb-s', String(Math.max(0.3, s)));
    }).observe(kbScreen);
}
function showKbView(v: KbView, typed: string) {
    if (!kbw) return;
    const text = typed || v.text || '';
    // The conversation card grows from the fresh card's height (see site.css kbw-grow).
    if (v.on === 'convo' && kbw.dataset.kbOn !== 'convo') {
        const fresh = kbw.querySelector<HTMLElement>('[data-kb-window="fresh"]');
        if (fresh?.offsetHeight) kbw.style.setProperty('--kb-from-h', `${fresh.offsetHeight}px`);
    }
    kbw.dataset.kbOn = v.on;
    kbw.dataset.kbPop = v.pop && text ? v.pop : 'none';
    kbw.dataset.kbHl = String(v.hl ?? -1);
    kbw.toggleAttribute('data-kb-file', !!v.file);
    kbw.toggleAttribute('data-kb-skill', !!v.skill);
    kbw.toggleAttribute('data-kb-approval-on', !!v.approval);
    kbw.toggleAttribute('data-kb-answer-on', !!v.answer);
    // The file picker opens with the row reveal QuickSearch uses (quick-search-handoff-shell--open).
    kbFileShell?.classList.toggle('quick-search-handoff-shell--open', kbw.dataset.kbPop === 'file');
    if (kbTyped) kbTyped.textContent = text;
    // Tiptap's placeholder shows only while the document is empty.
    kbEditor?.classList.toggle('is-editor-empty', !text && !v.file && !v.skill);
}
let kb3Last = '';
let kb3P = 0;
document.addEventListener('touchai:lang', () => {
    KB_BEATS = kbBeats(isEn());
    kb3Last = '';
    syncKeys(kb3P);
});
function syncKeys(p: number) {
    if (!kb3) return;
    kb3P = p;
    const n = KB_BEATS.length;
    // The step's last stretch holds the finished state (title gap), so map 3%–88% onto the beats.
    const t = reduceMotion ? 10.6 : Math.min(n - 0.001, Math.max(0, ((p - 0.03) / 0.85) * n));
    const beat = Math.floor(t);
    const sub = t - beat;
    const b = KB_BEATS[beat]!;
    let down: string[] = [];
    let typed = '';
    // A chord shows the previous state until it is pressed, then its own.
    let state = beat;
    if (b.chord) {
        if (sub < 0.5) down = b.chord;
        if (sub < 0.22) state = beat - 1;
    } else if (b.seq) {
        const i = Math.min(b.seq.length - 1, Math.floor(sub * 1.15 * b.seq.length));
        const local = sub * 1.15 * b.seq.length - i;
        if (sub < 0.87 && local < 0.7) down = b.seq[i]!.split('+');
        const done = Math.min(1, (sub * 1.15 * b.seq.length) / b.seq.length);
        const text = b.type ?? '';
        // "@" or "/" lands with the first key; the rest follows the typing.
        typed = done <= 0 ? '' : text[0] + text.slice(1, 1 + Math.round((text.length - 1) * done));
    }
    const key = `${state}|${down.join()}|${typed}`;
    if (key === kb3Last) return;
    kb3Last = key;
    const s = Math.max(0, state);
    kb3.dataset.beat = String(s);
    showKbView(KB_BEATS[s]!.view, s === beat ? typed : '');
    kb3KeyEls.forEach((el) => el.classList.toggle('is-down', down.includes(el.dataset.k!)));
    if (kb3Keys) {
        kb3Keys.replaceChildren(
            ...b.label.map((l) => {
                const k = document.createElement('kbd');
                k.textContent = l;
                return k;
            })
        );
    }
    if (kb3Act) kb3Act.textContent = b.act;
}

// ---------- Scene 01: the four everyday contexts, one answer each ----------
// Scroll picks the tab (like the Alt Space section); a click still shows that tab until the
// scroll moves on to the next slice.
const demo = document.querySelector<HTMLElement>('#sceneDemo');
const contextStep = document.querySelector<HTMLElement>('.step[data-step="context"]');
let lastSlice = -1;
// Every step pins its title while the window plays that scene; the scroll inside the step is
// the scene's progress. Scene 01 counts from the pin line (it flips four tabs); the others count
// from the moment they become current (top at mid-screen) until their end passes mid-screen.
const stepProgress = (step: HTMLElement) => {
    const rect = step.getBoundingClientRect();
    const mid = window.innerHeight * 0.5;
    if (step === contextStep) {
        const pin = pinTop();
        const run = Math.max(1, rect.height - (mid - pin));
        return Math.min(0.9999, Math.max(0, (pin - rect.top) / run));
    }
    return Math.min(1, Math.max(0, (mid - rect.top) / Math.max(1, rect.height)));
};
// Stages 1–3 of the current scene, as cumulative classes on the window (st-1 ⊂ st-2 ⊂ st-3).
let lastStage = '';
sceneWin?.classList.add('js-stage');
function setStage(scene: string, stage: number) {
    if (!sceneWin) return;
    const key = `${scene}:${stage}`;
    if (key === lastStage) return;
    lastStage = key;
    for (let i = 1; i <= 3; i++) sceneWin.classList.toggle(`st-${i}`, stage >= i);
}
function syncDemoToScroll() {
    steps.forEach((step) => step.style.setProperty('--sp', stepProgress(step).toFixed(3)));
    const current = sceneWin?.dataset.scene ?? 'context';
    const currentStep = steps.find((step) => step.dataset.step === current);
    if (currentStep && currentStep !== contextStep) {
        const p = stepProgress(currentStep);
        setStage(current, reduceMotion ? 3 : p < 0.08 ? 0 : p < 0.3 ? 1 : p < 0.52 ? 2 : 3);
    } else {
        setStage(current, 3);
    }
    if (kb3Step) syncKeys(stepProgress(kb3Step));
    if (!demo || !contextStep) return;
    const tabs = Array.from(demo.querySelectorAll<HTMLButtonElement>('[data-demo]'));
    if (!tabs.length) return;
    // Tabs share the scroll equally from the moment the window pins (step top at the pin line)
    // to the moment the step's end passes the middle of the screen; the first tab never skips.
    const slice = Math.floor(stepProgress(contextStep) * tabs.length);
    if (slice === lastSlice) return;
    lastSlice = slice;
    pickDemo(tabs[slice]!.dataset.demo!);
}

function syncScene01Height() {
    if (!demo) return;
    const win = demo.querySelector<HTMLElement>('.sx-win');
    const stack = demo.querySelector<HTMLElement>('.sw-convo');
    if (!win || !stack) return;
    const id = demo.dataset.ctx;
    const active = stack.querySelector<HTMLElement>(`.convo[data-convo="${id}"]`);
    if (!active) return;
    // Measure the active conversation's natural height (it is grid-stacked).
    const h = Math.ceil(active.scrollHeight);
    stack.style.height = `${h}px`;
}
function pickDemo(id: string) {
    if (!demo) return;
    demo.dataset.ctx = id;
    demo.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((tab) =>
        tab.setAttribute('aria-pressed', String(tab.dataset.demo === id))
    );
    // Let the new conversation paint, then morph the window to its height.
    requestAnimationFrame(() => requestAnimationFrame(syncScene01Height));
}
demo?.querySelectorAll<HTMLButtonElement>('[data-demo]').forEach((tab) =>
    tab.addEventListener('click', () => pickDemo(tab.dataset.demo!))
);
onScroll();
syncScene01Height();
window.addEventListener('resize', syncScene01Height);

// ---------- Usage card: the counter counts up when it arrives ----------
const counter = document.querySelector<HTMLElement>('[data-count]');
if (counter && canObserve && !reduceMotion) {
    const target = Number(counter.dataset.count);
    const io = new IntersectionObserver(
        ([entry]) => {
            if (!entry?.isIntersecting) return;
            io.disconnect();
            const start = performance.now();
            counter.dataset.counting = '1';
            const tick = (now: number) => {
                const t = Math.min(1, (now - start) / 1600);
                if (t >= 1) delete counter.dataset.counting;
                counter.textContent = Math.round(target * (1 - (1 - t) ** 3)).toLocaleString(
                    'en-US'
                );
                if (t < 1) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        },
        { threshold: 0.6 }
    );
    counter.textContent = '0';
    io.observe(counter);
}

// ---------- Usage card: the live tok/s curve, as #920's usage dashboard streams it ----------
// While the card is on screen a stream "runs": speed wanders, the curve scrolls left, the
// week total and the output count grow with it. Off screen (or reduced motion) it stands still.
const usageLive = document.querySelector<HTMLElement>('#usageLive');
if (usageLive && canObserve && !reduceMotion) {
    const svg = usageLive.querySelector<SVGSVGElement>('.vu-curve')!;
    const line = svg.querySelector<SVGPathElement>('.vu-line')!;
    const area = svg.querySelector<SVGPathElement>('.vu-area')!;
    const dot = svg.querySelector<SVGCircleElement>('.vu-dot')!;
    const peak = svg.querySelector<SVGLineElement>('.vu-grid')!;
    const speedEl = usageLive.querySelector<HTMLElement>('[data-speed]')!;
    const H = 72;
    const N = 48;
    const samples: number[] = [];
    let speed = 46;
    for (let i = 0; i < N; i++) samples.push((speed += (Math.random() - 0.5) * 8));
    let tokIn = 812_400;
    let tokOut = 471_900;
    let total = 1_284_300;
    const draw = () => {
        const W = Math.max(120, Math.round(svg.clientWidth || 300));
        svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
        peak.setAttribute('x2', String(W));
        svg.querySelectorAll('.vu-grid')[1]?.setAttribute('x2', String(W));
        const max = Math.max(80, ...samples) * 1.08;
        const pts = samples.map((v, i) => [(i / (N - 1)) * W, H - (v / max) * (H - 8)] as const);
        // Catmull-Rom through the samples, as smoothCurve does, written as cubic Béziers.
        let d = `M${pts[0]![0].toFixed(1)} ${pts[0]![1].toFixed(1)}`;
        for (let i = 0; i < pts.length - 1; i++) {
            const p0 = pts[i - 1] ?? pts[i]!;
            const p1 = pts[i]!;
            const p2 = pts[i + 1]!;
            const p3 = pts[i + 2] ?? p2;
            const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
            const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
            d += ` C${c1[0]!.toFixed(1)} ${c1[1]!.toFixed(1)} ${c2[0]!.toFixed(1)} ${c2[1]!.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
        }
        line.setAttribute('d', d);
        area.setAttribute('d', `${d} L${W} ${H} L0 ${H} Z`);
        const last = pts[pts.length - 1]!;
        dot.setAttribute('cx', last[0].toFixed(1));
        dot.setAttribute('cy', last[1].toFixed(1));
    };
    let timer = 0;
    const step = () => {
        speed = Math.min(
            78,
            Math.max(18, speed + (Math.random() - 0.5) * 14 + (46 - speed) * 0.08)
        );
        samples.push(speed);
        samples.shift();
        const out = Math.round(speed * 0.25);
        tokOut += out;
        if (Math.random() < 0.12) tokIn += 600 + Math.round(Math.random() * 1800);
        total = tokIn + tokOut;
        speedEl.textContent = String(Math.round(speed));
        if (counter && !counter.dataset.counting)
            counter.textContent = total.toLocaleString('en-US');
        draw();
    };
    draw();
    new IntersectionObserver(
        ([entry]) => {
            window.clearInterval(timer);
            if (entry?.isIntersecting) timer = window.setInterval(step, 250);
        },
        { threshold: 0.2 }
    ).observe(usageLive);
}

// ---------- Download: highlight the visitor's system ----------
const ua = navigator.userAgent;
const platform = /Windows/i.test(ua)
    ? 'windows'
    : /Mac/i.test(ua) && !/iPhone|iPad/i.test(ua)
      ? 'mac'
      : /Linux/i.test(ua) && !/Android/i.test(ua)
        ? 'linux'
        : '';
if (platform)
    document.querySelector(`[data-platform="${platform}"]`)?.setAttribute('data-recommended', '');

// ---------- Hero options (/concepts/hero-1|2|3): same input window, different first screens ----------
const hc = document.querySelector<HTMLElement>('[data-hc]');
const hcWin = document.querySelector<HTMLElement>('#hcWin');
const hcTyped = document.querySelector<HTMLElement>('#hcTyped');
if (hc && hcWin && hcTyped && !reduceMotion && canObserve) {
    const variant = hc.dataset.hc;
    const chips = Array.from(hcWin.querySelectorAll<HTMLElement>('.sw-att[data-chip]'));
    const ids = chips.map((chip) => chip.dataset.chip!);
    const sources = Array.from(hc.querySelectorAll<HTMLButtonElement>('[data-src]'));
    const TYPE_MS = 70;
    let timers: number[] = [];
    let running = false;
    let index = 0;
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    const stop = () => {
        timers.forEach(clearTimeout);
        timers = [];
    };
    const typeIn = (question: string, start: number) => {
        [...question].forEach((_, i) =>
            at(start + i * TYPE_MS, () => (hcTyped.textContent = question.slice(0, i + 1)))
        );
        return start + question.length * TYPE_MS;
    };
    const setCtx = (id: string) => {
        hcWin.dataset.ctx = id;
        sources.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.src === id)));
    };
    // 1 / 3: chip arrives → question types → hold → clear → next context
    const cycle = (i: number) => {
        stop();
        index = i % ids.length;
        const id = ids[index]!;
        const question = chips[index]!.dataset.question ?? '';
        hcWin.classList.remove('p-chip', 'p-ask');
        hcTyped.textContent = '';
        setCtx(id);
        at(350, () => hcWin.classList.add('p-chip'));
        at(1000, () => hcWin.classList.add('p-ask'));
        const done = typeIn(question, 1100);
        at(done + 2600, () => {
            if (running) cycle(index + 1);
        });
    };
    // 2: collapse → chip → type → send → the answer grows open → hold
    const open = () => {
        stop();
        const question = hcWin.querySelector<HTMLElement>('.sw-att')?.dataset.question ?? '';
        hcWin.classList.remove('p-sent', 'p-ask');
        hcTyped.textContent = '';
        at(500, () => hcWin.classList.add('p-chip'));
        at(900, () => hcWin.classList.add('p-ask'));
        const done = typeIn(question, 1000);
        at(done + 350, () => {
            hcTyped.textContent = '';
            hcWin.classList.remove('p-ask');
            hcWin.classList.add('p-sent');
        });
        at(done + 350 + 6500, () => {
            if (running) open();
        });
    };
    sources.forEach((btn) =>
        btn.addEventListener('click', () => {
            const i = ids.indexOf(btn.dataset.src!);
            if (i >= 0 && variant !== '2') cycle(i);
        })
    );
    new IntersectionObserver(([entry]) => {
        const visible = !!entry?.isIntersecting;
        if (visible && !running) {
            running = true;
            if (variant === '2') open();
            else cycle(index);
        } else if (!visible && running) {
            running = false;
            stop();
        }
    }).observe(hcWin);
}

// ---------- Download: stable / beta ----------
const dlStage = document.querySelector<HTMLElement>('#dlStage');
if (dlStage) {
    const channelButtons = Array.from(
        dlStage.querySelectorAll<HTMLButtonElement>('.dl-channel button[data-channel]')
    );
    // shadcn-style tabs: one white pill slides under the active tab; the cards crossfade.
    const group = dlStage.querySelector<HTMLElement>('.dl-channel');
    const ind = document.createElement('span');
    ind.className = 'dl-ind';
    ind.setAttribute('aria-hidden', 'true');
    // Runtime-only: the language switch skips it when it lines the page up with the other one.
    ind.dataset.rt = '';
    group?.prepend(ind);
    group?.classList.add('has-ind');
    const placeInd = () => {
        const active = channelButtons.find((b) => b.getAttribute('aria-pressed') === 'true');
        if (!active || !group) return;
        group.style.setProperty('--ind-x', `${active.offsetLeft}px`);
        group.style.setProperty('--ind-w', `${active.offsetWidth}px`);
    };
    placeInd();
    window.addEventListener('resize', placeInd, { passive: true });
    document.fonts?.ready.then(placeInd);
    document.addEventListener('touchai:lang', () => requestAnimationFrame(placeInd));
    let swapTimer = 0;
    channelButtons.forEach((button) =>
        button.addEventListener('click', () => {
            if (dlStage.dataset.channel === button.dataset.channel) return;
            dlStage.dataset.channel = button.dataset.channel;
            channelButtons.forEach((other) =>
                other.setAttribute('aria-pressed', String(other === button))
            );
            placeInd();
            // The badge after the heading rolls to this channel's version.
            const dlBadge = document.querySelector<HTMLElement>('#dlBadge');
            const idx = channelButtons.indexOf(button);
            if (dlBadge) {
                dlBadge.style.setProperty('--ch-i', String(idx));
                const ver = Array.from(dlBadge.querySelectorAll('.dl-strip'))
                    .map((strip) => strip.children[idx]?.textContent ?? '')
                    .join('');
                dlBadge.setAttribute('aria-label', `${isEn() ? 'Version' : '版本'} V${ver}`);
            }
            dlStage.classList.remove('is-swapping');
            void dlStage.offsetWidth;
            dlStage.classList.add('is-swapping');
            window.clearTimeout(swapTimer);
            swapTimer = window.setTimeout(() => dlStage.classList.remove('is-swapping'), 600);
        })
    );
}
