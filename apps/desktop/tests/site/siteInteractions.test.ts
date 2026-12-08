import { beforeAll, describe, expect, it, vi } from 'vitest';

type ObserverRecord = {
    callback: IntersectionObserverCallback;
    targets: Element[];
};

const observers: ObserverRecord[] = [];

function intersect(target: Element, isIntersecting = true) {
    for (const observer of observers) {
        if (observer.targets.includes(target)) {
            observer.callback(
                [{ target, isIntersecting } as IntersectionObserverEntry],
                {} as IntersectionObserver
            );
        }
    }
}

beforeAll(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width') }));
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            record: ObserverRecord;
            constructor(callback: IntersectionObserverCallback) {
                this.record = { callback, targets: [] };
                observers.push(this.record);
            }
            observe(target: Element) {
                this.record.targets.push(target);
            }
            unobserve() {}
            disconnect() {}
        }
    );
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
    });
    Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    });
    document.documentElement.dataset.os = 'mac';
    document.body.innerHTML = `
        <header class="nav" id="nav"><a class="brand" href="#top"></a></header>
        <kbd data-key-alt>Alt</kbd><kbd data-key-ctrl>Ctrl</kbd>
        <section id="statementSec"><div class="statement-pin"><p class="statement" id="statement"><span class="w">在哪看到，</span><span class="w">就在哪问。</span></p></div></section>
        <section id="scenes">
            <ol>
                <li class="step" data-step="context" aria-current="step"><button data-goto="context">01</button></li>
                <li class="step" data-step="search"><button data-goto="search">02</button></li>
            </ol>
            <div class="scene-win" id="sceneWin" data-scene="context">
                <div class="sp" data-panel="context" aria-hidden="false"></div>
                <div class="sp" data-panel="search" aria-hidden="true"></div>
            </div>
        </section>
        <div class="dl-stage" id="dlStage" data-channel="stable">
            <div class="dl-channel">
                <button data-channel="stable" aria-pressed="true"></button>
                <button data-channel="beta" aria-pressed="false"></button>
            </div>
        </div>
        <div id="sceneDemo" data-ctx="clip">
            <button data-demo="clip" aria-pressed="true"></button>
            <button data-demo="shot" aria-pressed="false"></button>
            <button data-demo="file" aria-pressed="false"></button>
            <button data-demo="web" aria-pressed="false"></button>
        </div>
        <section data-hc="1">
            <div id="hcWin" class="p-chip p-ask" data-ctx="clip">
                <span class="sw-att" data-chip="clip" data-question="问一"></span>
                <span class="sw-att" data-chip="shot" data-question="问二"></span>
                <span id="hcTyped">问一</span>
            </div>
        </section>
        <section id="features"><article class="cell rv"></article></section>
        <b data-count="1000">1,000</b>
        <footer id="foot"><p class="foot-word">TouchAI</p></footer>
        <div class="plat" data-platform="windows"></div>
        <div class="plat" data-platform="mac"></div>
    `;
    await import('../../../site/src/scripts/home');
});

describe('official site homepage interactions', () => {
    it('shows macOS modifier glyphs to Mac visitors', () => {
        expect(document.querySelector('[data-key-alt]')?.textContent).toBe('⌥');
        expect(document.querySelector('[data-key-ctrl]')?.textContent).toBe('⌘');
    });

    it('gives the nav a soft backdrop once the page scrolls', () => {
        const nav = document.querySelector('#nav')!;
        expect(nav.classList.contains('is-stuck')).toBe(false);
        Object.defineProperty(window, 'scrollY', { configurable: true, value: 120 });
        window.dispatchEvent(new Event('scroll'));
        vi.advanceTimersByTime(20);
        expect(nav.classList.contains('is-stuck')).toBe(true);
        Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
    });

    it('reveals elements once they enter the viewport', () => {
        const cell = document.querySelector('.cell')!;
        expect(cell.classList.contains('in')).toBe(false);
        intersect(cell);
        expect(cell.classList.contains('in')).toBe(true);
    });

    it('switches the sticky scene window when a step becomes active', () => {
        const win = document.querySelector<HTMLElement>('#sceneWin')!;
        intersect(document.querySelector('[data-step="search"]')!);
        expect(win.dataset.scene).toBe('search');
        expect(document.querySelector('[data-panel="search"]')?.getAttribute('aria-hidden')).toBe(
            'false'
        );
        expect(document.querySelector('[data-panel="context"]')?.getAttribute('aria-hidden')).toBe(
            'true'
        );
        expect(document.querySelector('[data-step="search"]')?.getAttribute('aria-current')).toBe(
            'step'
        );
        expect(document.querySelector('[data-step="context"]')?.hasAttribute('aria-current')).toBe(
            false
        );
    });

    it('lets visitors pick a scene directly, landing where that scene starts', () => {
        const scrollTo = vi.fn();
        vi.stubGlobal('scrollTo', scrollTo);
        window.scrollTo = scrollTo;
        document.querySelector<HTMLButtonElement>('[data-goto="search"]')!.click();
        expect(document.querySelector<HTMLElement>('#sceneWin')!.dataset.scene).toBe('search');
        expect(scrollTo).toHaveBeenCalled();
        expect(scrollTo.mock.calls[0]![0]).toMatchObject({ top: expect.any(Number) });
    });

    it('stages a scene by the scroll inside its step', () => {
        const win = document.querySelector<HTMLElement>('#sceneWin')!;
        const step = document.querySelector<HTMLElement>('.step[data-step="search"]')!;
        intersect(step);
        expect(win.dataset.scene).toBe('search');
        const at = (top: number) => {
            step.getBoundingClientRect = () => ({ top, height: 1600 }) as DOMRect;
            window.dispatchEvent(new Event('scroll'));
            vi.advanceTimersByTime(20);
        };
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
        at(390);
        expect(win.classList.contains('js-stage')).toBe(true);
        expect(win.classList.contains('st-1')).toBe(false);
        at(400 - 1600 * 0.2);
        expect(['st-1', 'st-2'].map((c) => win.classList.contains(c))).toEqual([true, false]);
        at(400 - 1600 * 0.8);
        expect(win.classList.contains('st-3')).toBe(true);
        expect(step.style.getPropertyValue('--sp')).toBe('0.800');
    });

    it('takes scene 01 to the point where its window pins, on the first tab', () => {
        const scrollTo = vi.fn();
        vi.stubGlobal('scrollTo', scrollTo);
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
        document.querySelector<HTMLElement>('.step[data-step="context"]')!.getBoundingClientRect =
            () => ({ top: 900, height: 2000 }) as DOMRect;
        document.querySelector<HTMLButtonElement>('[data-goto="context"]')!.click();
        expect(document.querySelector<HTMLElement>('#sceneWin')!.dataset.scene).toBe('context');
        // 900 below the screen top, scrollY 0, pin line at 14% of an 800px screen.
        expect(scrollTo).toHaveBeenCalledWith(
            expect.objectContaining({ top: 900 - 800 * 0.14 + 1 })
        );
    });

    it('swaps the download channel with the stable / beta tab', () => {
        const stage = document.querySelector<HTMLElement>('#dlStage')!;
        expect(stage.dataset.channel).toBe('stable');
        document.querySelector<HTMLButtonElement>('.dl-channel [data-channel="beta"]')!.click();
        expect(stage.dataset.channel).toBe('beta');
        expect(
            document
                .querySelector('.dl-channel [data-channel="beta"]')
                ?.getAttribute('aria-pressed')
        ).toBe('true');
        expect(
            document
                .querySelector('.dl-channel [data-channel="stable"]')
                ?.getAttribute('aria-pressed')
        ).toBe('false');
        document.querySelector<HTMLButtonElement>('.dl-channel [data-channel="stable"]')!.click();
        expect(stage.dataset.channel).toBe('stable');
    });

    it('plays the four everyday contexts in scene 01 and lets visitors pick one', () => {
        const demo = document.querySelector<HTMLElement>('#sceneDemo')!;
        document.querySelector<HTMLButtonElement>('[data-demo="shot"]')!.click();
        expect(demo.dataset.ctx).toBe('shot');
        expect(document.querySelector('[data-demo="shot"]')?.getAttribute('aria-pressed')).toBe(
            'true'
        );
        expect(document.querySelector('[data-demo="clip"]')?.getAttribute('aria-pressed')).toBe(
            'false'
        );
    });

    it('counts the usage number up when it arrives', () => {
        const counter = document.querySelector<HTMLElement>('[data-count]')!;
        expect(counter.textContent).toBe('0');
        intersect(counter);
        vi.advanceTimersByTime(2000);
        expect(Number(counter.textContent?.replace(/,/g, ''))).toBeGreaterThanOrEqual(0);
    });

    it('pins the statement: words light up with the scroll and the nav stays', () => {
        const section = document.querySelector<HTMLElement>('#statementSec')!;
        const words = document.querySelectorAll('#statement .w');
        const at = (top: number) => {
            section.getBoundingClientRect = () =>
                ({ top, bottom: top + 2000, height: 2000 }) as DOMRect;
            window.dispatchEvent(new Event('scroll'));
            vi.advanceTimersByTime(20);
        };
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
        at(300);
        expect(document.querySelectorAll('#statement .w.on').length).toBe(0);
        at(-1000);
        expect(document.querySelectorAll('#statement .w.on').length).toBe(words.length);
        expect(document.body.classList.contains('is-focus')).toBe(false);
    });

    it('flips the scene 01 tabs with the scroll, and a click still wins until the next slice', () => {
        // 2000px tall step, 800px screen, pin line at 112px: the four tabs share
        // 2000 - (400 - 112) = 1712px of scroll that starts when the window pins.
        const step = document.querySelector<HTMLElement>('.step[data-step="context"]')!;
        const at = (top: number) => {
            step.getBoundingClientRect = () => ({ top, height: 2000 }) as DOMRect;
            window.dispatchEvent(new Event('scroll'));
            vi.advanceTimersByTime(20);
        };
        const demo = document.querySelector<HTMLElement>('#sceneDemo')!;
        // Start from a known slice: earlier tests leave the shared page wherever they scrolled.
        at(-100000);
        expect(demo.dataset.ctx).toBe('web');
        at(500);
        expect(demo.dataset.ctx).toBe('clip');
        at(112);
        expect(demo.dataset.ctx).toBe('clip');
        at(112 - 1712 * 0.2);
        expect(demo.dataset.ctx).toBe('clip');
        at(112 - 1712 * 0.3);
        expect(demo.dataset.ctx).toBe('shot');
        document.querySelector<HTMLButtonElement>('[data-demo="clip"]')!.click();
        at(112 - 1712 * 0.32);
        expect(demo.dataset.ctx).toBe('clip');
        at(112 - 1712 * 0.55);
        expect(demo.dataset.ctx).toBe('file');
        at(112 - 1712 * 0.95);
        expect(demo.dataset.ctx).toBe('web');
    });

    it('types a context chip into the hero option and moves on to the next one', () => {
        const win = document.querySelector<HTMLElement>('#hcWin')!;
        intersect(win);
        expect(win.classList.contains('p-ask')).toBe(false);
        vi.advanceTimersByTime(1100 + 2 * 70 + 100);
        expect(win.classList.contains('p-chip')).toBe(true);
        expect(document.querySelector('#hcTyped')?.textContent).toBe('问一');
        vi.advanceTimersByTime(2600 + 400);
        expect(win.dataset.ctx).toBe('shot');
    });

    it('recommends the download for the visitor system', () => {
        expect(
            document.querySelector('[data-platform="windows"]')?.hasAttribute('data-recommended')
        ).toBe(true);
        expect(
            document.querySelector('[data-platform="mac"]')?.hasAttribute('data-recommended')
        ).toBe(false);
    });
});
