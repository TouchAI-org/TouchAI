import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

function tab(label: string) {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
        (element) => element.textContent === label
    )!;
}

function press(target: EventTarget, key: string, options: KeyboardEventInit = {}) {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
}

beforeAll(async () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal(
        'IntersectionObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        }
    );
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
        configurable: true,
        value: vi.fn(),
    });
    document.body.innerHTML = `
        <header id="nav"><a class="brand" href="#top">TouchAI</a></header>
        <div role="tablist">
            <button role="tab">复制即问</button><button role="tab">截图即问</button>
            <button role="tab">引用文件</button><button role="tab">读当前网页</button>
        </div>
        <div id="stage">
            <div class="app" data-app="clip"></div><div class="app" data-app="shot"></div>
            <div class="app" data-app="file"></div><div class="app" data-app="web"></div>
            <div id="ta"><div id="taConvo"></div><div id="taInput"></div></div>
        </div>
        <div id="pal" hidden>
            <div id="palWin"><div id="palConvo"></div><input id="palInput"><ul id="palList"></ul></div>
        </div>
        <section id="entry"></section><section id="context"></section>
        <section id="action"></section><section id="open"></section><section id="download"></section>
    `;
    await import('../../../site/src/scripts/site.js');
});

beforeEach(() => {
    if (!document.querySelector<HTMLElement>('#pal')!.hidden) {
        press(document.querySelector('#palInput')!, 'Escape');
    }
    tab('复制即问').click();
});

afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    document.body.innerHTML = '';
});

describe('user browses the website product interface', () => {
    it('user sees a finished conversation immediately when opening the website', () => {
        expect(document.querySelector('#taConvo')?.textContent).toContain(
            '建议把上限改成年度合同总额'
        );
    });

    it('user sees the file question and chart immediately when selecting the reference example', () => {
        tab('引用文件').click();

        expect(tab('引用文件').getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector('#taConvo')?.textContent).toContain('销售数据-11月.xlsx');
        expect(document.querySelector('#taConvo [role="img"]')?.getAttribute('aria-label')).toBe(
            '四周销售额趋势图'
        );
    });

    it('user keeps the selected example when leaving the interface open for a minute', async () => {
        tab('引用文件').click();
        await vi.advanceTimersByTimeAsync(60_000);

        expect(tab('引用文件').getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector('#taConvo')?.textContent).toContain('销售数据-11月.xlsx');
    });

    it('user sees the next example and keeps keyboard focus when pressing the right arrow', () => {
        tab('引用文件').focus();
        press(tab('引用文件'), 'ArrowRight');

        expect(document.activeElement).toBe(tab('读当前网页'));
        expect(tab('读当前网页').getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector('#taConvo')?.textContent).toContain('混合办公成了默认选项');
    });

    it('user sees a native keyboard hint for Enter when searching for an unmatched task', () => {
        press(window, 'k', { ctrlKey: true });
        const input = document.querySelector<HTMLInputElement>('#palInput')!;
        input.value = '帮我整理所有截图';
        input.dispatchEvent(new Event('input'));

        expect(document.querySelector('#palList kbd[data-slot="kbd"]')?.textContent).toBe('Enter');
    });

    it('user returns to the focused link when closing the keyboard-opened palette with Escape', () => {
        const trigger = document.querySelector<HTMLAnchorElement>('#nav .brand')!;
        trigger.focus();
        press(window, 'k', { ctrlKey: true });
        press(document.querySelector('#palInput')!, 'Escape');

        expect(document.querySelector<HTMLElement>('#pal')?.hidden).toBe(true);
        expect(document.activeElement).toBe(trigger);
    });
});
