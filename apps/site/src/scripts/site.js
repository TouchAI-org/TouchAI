import { escapeMarkup, renderKeyGroup } from '../components/ui/keyboard';
import { productScenes, renderProductConversation } from '../data/productScenes';
import { animate } from 'motion/mini';
import { stagger } from 'motion';
import { setupShowcaseScroll } from './showcase-scroll';

(() => {
    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    const macKeys = { Ctrl: '⌘', Alt: '⌥' };
    const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
    const scrollOpts = (block) => ({ behavior: reduce ? 'auto' : 'smooth', block });

    document.documentElement.classList.add('js');
    if (isMac) {
        $$('[data-k]').forEach((element) => {
            if (macKeys[element.dataset.k]) element.textContent = macKeys[element.dataset.k];
        });
        $$('[data-mac]').forEach((element) => {
            element.innerHTML = element.dataset.mac;
        });
    }

    const nav = $('#nav');
    const onScroll = () => nav.classList.toggle('is-stuck', scrollY > 8);
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    const root = document.documentElement;
    if (root.dataset.entrance === 'pending') {
        root.dataset.entrance = 'ready';
        const pending = new Set($$('.rv, .rise, .hero-aurora'));
        const preference = matchMedia('(prefers-reduced-motion: reduce)');
        const revealer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    entry.target.classList.add('is-in');
                    revealer.unobserve(entry.target);
                });
            },
            { rootMargin: '0px 0px -6% 0px' }
        );
        const cleanup = () => {
            revealer.disconnect();
            document.removeEventListener('animationend', onEntered);
            preference.removeEventListener('change', onPreference);
        };
        const onEntered = (event) => {
            if (!['touchai-rise', 'touchai-aurora-enter'].includes(event.animationName)) return;
            event.target.classList.add('is-settled');
            pending.delete(event.target);
            if (!pending.size) cleanup();
        };
        const onPreference = () => {
            if (!preference.matches) return;
            delete root.dataset.entrance;
            pending.clear();
            cleanup();
        };
        document.addEventListener('animationend', onEntered);
        preference.addEventListener('change', onPreference);
        // A slow module may arrive after first-screen CSS animations have finished.
        for (const element of pending) {
            if (element.classList.contains('rv')) revealer.observe(element);
            else if (
                element.getAnimations().some((animation) => animation.playState === 'finished')
            ) {
                element.classList.add('is-settled');
                pending.delete(element);
            }
        }
        onPreference();
    }

    const stage = $('#stage');
    const ta = $('#ta');
    const convo = $('#taConvo');
    const input = $('#taInput');
    const tabs = $$('[role="tab"]', $('[role="tablist"]'));
    const indicator = $('.tab-indicator');
    const convoShell = convo.parentElement;
    const sceneMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let selectedScene = -1;
    let sceneAnimation;
    let indicatorAnimation;
    let ghostAnimation;
    let ghostTimer = 0;
    let introObserver;
    let introGateTimer = 0;
    let introWaitTimer = 0;
    let introCompletionTimer = 0;
    let introReadyHandler;

    function moveIndicator(tab) {
        if (!indicator || indicator.parentElement === tab) return;
        const start =
            !sceneMotion.matches && typeof indicator.animate === 'function'
                ? indicator.getBoundingClientRect()
                : null;
        indicatorAnimation?.cancel();
        tab.prepend(indicator);
        if (!start) return;
        const end = tab.getBoundingClientRect();
        if (!end.width) return;
        indicatorAnimation = animate(
            indicator,
            {
                transform: [
                    `translate(${start.left - end.left}px, ${start.top - end.top}px) scaleX(${start.width / end.width})`,
                    'none',
                ],
            },
            { duration: 0.42, ease: [0.22, 1, 0.36, 1] }
        );
    }

    function fadeBackdrop() {
        if (sceneMotion.matches || typeof stage.animate !== 'function') return;
        const style = getComputedStyle(stage);
        const layer = document.createElement('div');
        layer.className = 'stage-fade';
        layer.setAttribute('aria-hidden', 'true');
        layer.style.backgroundImage = style.backgroundImage;
        layer.style.backgroundSize = style.backgroundSize;
        layer.style.backgroundPosition = style.backgroundPosition;
        layer.style.backgroundRepeat = style.backgroundRepeat;
        stage.prepend(layer);
        animate(
            layer,
            { opacity: [1, 0] },
            { duration: 0.6, ease: [0.4, 0, 0.2, 1] }
        ).finished.then(
            () => layer.remove(),
            () => layer.remove()
        );
    }

    function switchApps(id, direction) {
        const apps = $$('.app', stage);
        apps.forEach((app) => {
            const on = app.dataset.app === id;
            app.style.setProperty('--app-shift', String(on ? direction : -direction));
        });
        requestAnimationFrame(() =>
            apps.forEach((app) => app.classList.toggle('is-on', app.dataset.app === id))
        );
    }

    function clearSceneGhosts() {
        clearTimeout(ghostTimer);
        ghostTimer = 0;
        ghostAnimation?.complete();
        ghostAnimation = null;
        $$('.convo-ghost', convoShell).forEach((ghost) => ghost.remove());
    }

    function captureSceneGhost() {
        const ghost = convo.cloneNode(true);
        ghost.removeAttribute('id');
        ghost.removeAttribute('style');
        ghost.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
        ghost.classList.add('convo-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.setAttribute('inert', '');
        convoShell.append(ghost);
        ghost.scrollTop = convo.scrollTop;
        return ghost;
    }

    function animateSceneIn(ghost) {
        if (!ghost || sceneMotion.matches || typeof convo.animate !== 'function') return;
        ghostAnimation = animate(
            ghost,
            {
                opacity: [1, 0],
                transform: ['translate3d(0, 0, 0)', 'translate3d(0, -8px, 0)'],
                filter: ['blur(0px)', 'blur(6px)'],
            },
            { duration: 0.32, ease: [0.4, 0, 0.2, 1] }
        );
        sceneAnimation = animate(
            [...convo.children],
            {
                opacity: [0, 1],
                transform: ['translate3d(0, 6px, 0)', 'translate3d(0, 0, 0)'],
                filter: ['blur(6px)', 'blur(0px)'],
            },
            {
                duration: 0.56,
                ease: [0.22, 1, 0.36, 1],
                delay: stagger(0.04, { startDelay: 0.08 }),
            }
        );
        ghostTimer = window.setTimeout(clearSceneGhosts, 360);
    }

    function finishSceneIntro() {
        introObserver?.disconnect();
        introObserver = null;
        if (introReadyHandler) {
            $('.demo', stage)?.removeEventListener('animationend', introReadyHandler);
            introReadyHandler = null;
        }
        clearTimeout(introGateTimer);
        clearTimeout(introWaitTimer);
        clearTimeout(introCompletionTimer);
        introGateTimer = 0;
        introWaitTimer = 0;
        introCompletionTimer = 0;
        ta?.classList.remove('is-intro-pending', 'is-intro-running');
        ta?.style.removeProperty('--intro-h');
    }

    // Real open height, so the max-height transition ends where the window does and the bottom edge can stay put.
    function measureSceneIntro() {
        if (!ta) return;
        // scrollHeight misses content clipped above a flex-end column, so lift the cap and read the laid-out height.
        const prev = ta.style.maxHeight;
        const prevTransition = ta.style.transition;
        // Measuring and placing the pending bar must not animate; only the running state should transition.
        ta.style.transition = 'none';
        ta.style.maxHeight = 'none';
        // Layout px (offsetHeight), not on-screen px: the stage is scaled, and max-height/translate work in layout units.
        const h = ta.offsetHeight;
        ta.style.maxHeight = prev;
        ta.style.setProperty('--intro-h', `${Math.round(h)}px`);
        // Flush again: the measuring reflow left max-height:none as the before-change style, and none -> px cannot transition.
        void ta.offsetHeight;
        ta.style.transition = prevTransition;
    }

    function playSceneIntro() {
        if (!ta?.classList.contains('is-intro-pending')) return;
        if (sceneMotion.matches || !root.dataset.entrance) {
            finishSceneIntro();
            return;
        }
        measureSceneIntro();
        ta.classList.add('is-intro-running');
        ta.classList.remove('is-intro-pending');
        introCompletionTimer = window.setTimeout(() => {
            ta.classList.remove('is-intro-running');
            ta.style.removeProperty('--intro-h');
            introCompletionTimer = 0;
        }, 900);
    }

    function watchSceneIntro() {
        if (!ta?.classList.contains('is-intro-pending')) return;
        if (sceneMotion.matches || !root.dataset.entrance) {
            finishSceneIntro();
            return;
        }

        measureSceneIntro();
        const demo = $('.demo', stage);
        const taBar = $('.ta-bar', ta);
        let demoReady = false;
        let barVisible = false;
        let introStarted = false;
        const tryStart = () => {
            if (introStarted || !demoReady || !barVisible) return;
            introStarted = true;
            clearTimeout(introWaitTimer);
            introWaitTimer = window.setTimeout(playSceneIntro, 160);
        };
        const markDemoReady = () => {
            if (introReadyHandler) {
                demo?.removeEventListener('animationend', introReadyHandler);
                introReadyHandler = null;
            }
            clearTimeout(introGateTimer);
            introGateTimer = 0;
            demoReady = true;
            tryStart();
            // Re-check progress: if the user already scrolled past p=1, finish without waiting for another scroll.
            requestAnimationFrame(() => update());
        };

        if (demo && !demo.classList.contains('is-settled')) {
            introReadyHandler = (event) => {
                if (event.target !== demo || event.animationName !== 'touchai-rise') return;
                markDemoReady();
            };
            demo.addEventListener('animationend', introReadyHandler);
            introGateTimer = window.setTimeout(markDemoReady, 1600);
        } else {
            markDemoReady();
        }

        // Scroll-driven progress: 0 when the stage centre is at the viewport bottom, 1 when it reaches 55% height.
        let raf = 0;
        const update = () => {
            raf = 0;
            if (!ta.classList.contains('is-intro-pending')) return;
            const r = stage.getBoundingClientRect();
            const vh = window.innerHeight;
            const y = window.scrollY;
            // Stay fully collapsed until the whole stage is inside the viewport (its bottom reaches the viewport bottom).
            // If it already fits on load, start from the first scroll so an unscrolled page is always collapsed.
            const start = Math.max(0, r.bottom + y - vh);
            const p = y <= 0 ? 0 : Math.min(1, Math.max(0, (y - start) / (vh * 0.35)));
            ta.style.setProperty('--intro-p', p.toFixed(4));
            if (p >= 1 && demoReady) {
                removeEventListener('scroll', onScroll);
                removeEventListener('resize', onScroll);
                finishSceneIntro();
                ta.style.removeProperty('--intro-p');
            }
        };
        const onScroll = () => {
            if (!raf) raf = requestAnimationFrame(update);
        };
        addEventListener('scroll', onScroll, { passive: true });
        addEventListener('resize', onScroll);
        update();
        void taBar;
        void barVisible;
        void tryStart;
    }

    function selectScene(index) {
        if (index === selectedScene) return;
        const initial = selectedScene === -1;
        if (!initial) finishSceneIntro();
        const direction = initial || index > selectedScene ? 1 : -1;
        if (!initial) fadeBackdrop();
        selectedScene = index;
        sceneAnimation?.cancel();
        sceneAnimation = null;
        clearSceneGhosts();
        const ghost = initial ? null : captureSceneGhost();
        const scene = productScenes[index];
        moveIndicator(tabs[index]);
        stage.dataset.scene = scene.id;
        tabs.forEach((tab, tabIndex) => {
            tab.setAttribute('aria-selected', String(tabIndex === index));
            tab.tabIndex = tabIndex === index ? 0 : -1;
        });
        switchApps(scene.id, direction);
        convo.innerHTML = renderProductConversation(scene);
        convo.scrollTop = 0;
        readPos = 0;
        readTarget = 0;
        input.innerHTML = '<span class="ta-ph">写下你的需求...</span>';
        ta.classList.add('is-open', 'has-convo');
        stage.setAttribute('aria-label', `TouchAI 产品界面 · ${tabs[index].textContent.trim()}`);
        animateSceneIn(ghost);
    }

    // Within a scene's reading interval, page scroll reads the conversation top to bottom.
    let readTarget = 0;
    let readFrame = 0;
    let readPos = 0;
    let readLast = 0;
    function stepSceneRead(now) {
        const dt = readLast ? Math.min(64, now - readLast) : 16;
        readLast = now;
        const delta = readTarget - readPos;
        if (Math.abs(delta) < 0.3 || sceneMotion.matches) {
            readPos = readTarget;
            convo.scrollTop = readPos;
            readFrame = 0;
            readLast = 0;
            return;
        }
        readPos += delta * (1 - Math.exp(-dt / 140));
        convo.scrollTop = readPos;
        readFrame = requestAnimationFrame(stepSceneRead);
    }
    function followSceneScroll(local) {
        const max = convo.scrollHeight - convo.clientHeight;
        if (max <= 0) return;
        const reading = Math.min(1, Math.max(0, (local - 0.1) / 0.75));
        readTarget = max * reading;
        if (!readFrame) readFrame = requestAnimationFrame(stepSceneRead);
    }

    const preloadScenes = () => {
        const size = matchMedia('(min-width: 1200px), (min-resolution: 2dppx)').matches
            ? 2400
            : 1200;
        ['dawn', 'frost', 'meadow', 'hills'].forEach((name) => {
            const img = new Image();
            img.src = `/img/scenes/${name}-${size}.webp`;
            img.decode?.().catch(() => {});
        });
    };
    (window.requestIdleCallback || ((cb) => setTimeout(cb, 300)))(preloadScenes);

    const showcase = setupShowcaseScroll($('#showcase'), tabs.length, (index, local) => {
        selectScene(index);
        followSceneScroll(local);
    });
    const chooseScene = (index) => {
        showcase.goTo(index);
        selectScene(index);
    };
    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => chooseScene(index));
        tab.addEventListener('keydown', (event) => {
            const direction = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
            if (!direction && !['Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next =
                event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? tabs.length - 1
                      : (index + direction + tabs.length) % tabs.length;
            tabs[next].focus({ preventScroll: true });
            chooseScene(next);
        });
    });
    selectScene(0);
    watchSceneIntro();

    const pal = $('#pal');
    const palWin = $('#palWin');
    const palInput = $('#palInput');
    const palList = $('#palList');
    const palConvo = $('#palConvo');
    const goTo = (selector) => () => $(selector).scrollIntoView(scrollOpts('start'));
    const showCase = (index) => () => {
        if (!showcase.goTo(index)) stage.scrollIntoView(scrollOpts('center'));
        selectScene(index);
    };
    addEventListener('pagehide', () => {
        finishSceneIntro();
        sceneAnimation?.complete();
        indicatorAnimation?.complete();
        clearSceneGhosts();
    });
    const items = [
        {
            group: '场景',
            icon: 'clipboard',
            title: '复制即问',
            detail: '复制的内容已在输入框',
            keywords: 'copy clipboard 剪贴板',
            run: showCase(0),
        },
        {
            group: '场景',
            icon: 'crop',
            title: '截图即问',
            detail: '截图直接带进来',
            keywords: 'screenshot image 图片',
            run: showCase(1),
        },
        {
            group: '场景',
            icon: 'at-sign',
            title: '引用文件',
            detail: '不用找路径',
            keywords: 'file at 文件 @',
            run: showCase(2),
        },
        {
            group: '场景',
            icon: 'globe',
            title: '读当前网页',
            detail: '不用复制全文',
            keywords: 'web browser 浏览器 网页',
            run: showCase(3),
        },
        {
            group: '前往',
            icon: 'keyboard',
            title: '入口',
            detail: '在每一个窗口之上',
            keywords: 'entry shortcut 快捷键',
            run: goTo('#entry'),
        },
        {
            group: '前往',
            icon: 'search',
            title: '联网搜索',
            detail: '找到出处，再给答案',
            keywords: 'web search 搜索 论文 来源',
            run: goTo('#search'),
        },
        {
            group: '前往',
            icon: 'book-open',
            title: '知识库',
            detail: '整理资料，反复提问',
            keywords: 'knowledge library 资料 文档',
            run: goTo('#knowledge'),
        },
        {
            group: '前往',
            icon: 'shield-check',
            title: '隐私保护',
            detail: '本地遮蔽与数据管理',
            keywords: 'privacy 隐私 脱敏 备份 数据',
            run: goTo('#privacy'),
        },
        {
            group: '前往',
            icon: 'copy',
            title: '上下文',
            detail: '手边的资料，直接带进来',
            keywords: 'context',
            run: goTo('#context'),
        },
        {
            group: '前往',
            icon: 'zap',
            title: '执行',
            detail: '从提问，到把事做好',
            keywords: 'action tool 工具',
            run: goTo('#action'),
        },
        {
            group: '前往',
            icon: 'scale',
            title: '开源',
            detail: 'GPL-3.0',
            keywords: 'open source github',
            run: goTo('#open'),
        },
        {
            group: '操作',
            icon: 'download',
            title: '下载 TouchAI',
            detail: 'Windows · macOS · Linux',
            keywords: 'download install 安装',
            run: goTo('#download'),
        },
        {
            group: '操作',
            icon: 'star',
            title: '去 GitHub 点个 Star',
            detail: 'TouchAI-org/TouchAI',
            keywords: 'star github',
            run: () => window.open('https://github.com/TouchAI-org/TouchAI', '_blank', 'noopener'),
        },
    ];
    let shown = [];
    let active = 0;
    let lastFocus = null;

    function renderPal() {
        const raw = palInput.value.trim();
        const query = raw.toLowerCase();
        shown = query
            ? items.filter((item) =>
                  `${item.title} ${item.detail} ${item.keywords}`.toLowerCase().includes(query)
              )
            : items;
        if (query && !shown.length) {
            shown = [
                {
                    group: '提问',
                    icon: 'corner-down-left',
                    title: `问 TouchAI：${raw}`,
                    detail: 'Enter',
                    ask: raw,
                },
            ];
        }
        active = Math.max(0, Math.min(active, shown.length - 1));
        let group = '';
        palList.innerHTML = shown
            .map((item, index) => {
                const heading =
                    item.group !== group
                        ? `<li class="pal-g" role="presentation">${(group = item.group)}</li>`
                        : '';
                const detail =
                    item.detail === 'Enter' ? renderKeyGroup(['Enter']) : escapeMarkup(item.detail);
                return `${heading}<li class="sugg${index === active ? ' is-active' : ''}" role="option" id="pal-o${index}" aria-selected="${index === active}" data-i="${index}">${ic(item.icon)}<span>${escapeMarkup(item.title)}</span><small>${detail}</small></li>`;
            })
            .join('');
        palInput.setAttribute('aria-expanded', 'true');
        palInput.setAttribute('aria-activedescendant', `pal-o${active}`);
        $(`#pal-o${active}`)?.scrollIntoView({ block: 'nearest' });
    }

    function openPal() {
        if (!pal.hidden) return;
        lastFocus = document.activeElement;
        pal.hidden = false;
        palInput.value = '';
        active = 0;
        palWin.classList.remove('has-convo');
        palConvo.innerHTML = '';
        renderPal();
        requestAnimationFrame(() => pal.classList.add('is-open'));
        palInput.focus();
    }

    function closePal() {
        if (pal.hidden) return;
        pal.classList.remove('is-open');
        pal.hidden = true;
        if (lastFocus?.focus) lastFocus.focus({ preventScroll: true });
    }

    function runPal() {
        const item = shown[active];
        if (!item) return;
        if (item.ask) {
            palConvo.innerHTML = `<div class="msg-u">${escapeMarkup(item.ask)}</div><div class="msg-a"><p>这项任务需要在 TouchAI 中运行。</p><p>安装后，你的问题和刚复制的内容会一起交给你选的模型。</p><p><a class="btn btn--ink btn--sm" href="#download" data-close>下载 TouchAI</a></p></div>`;
            palWin.classList.add('has-convo');
            palInput.value = '';
            palList.innerHTML = '';
            palInput.setAttribute('aria-expanded', 'false');
            palInput.removeAttribute('aria-activedescendant');
            return;
        }
        closePal();
        item.run();
    }

    palInput.addEventListener('input', () => {
        active = 0;
        renderPal();
    });
    palInput.addEventListener('keydown', (event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!shown.length || !palList.children.length) {
                renderPal();
                return;
            }
            active = (active + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
            renderPal();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            if (!palList.children.length) renderPal();
            else runPal();
        }
    });
    palList.addEventListener('click', (event) => {
        const row = event.target.closest('[data-i]');
        if (!row) return;
        active = Number(row.dataset.i);
        runPal();
    });
    pal.addEventListener('click', (event) => {
        if (event.target === pal || event.target.closest('[data-close]')) closePal();
    });
    pal.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closePal();
            return;
        }
        if (event.key !== 'Tab') return;
        const stops = [palInput, ...$$('a, button', palWin)];
        const at = stops.indexOf(document.activeElement);
        event.preventDefault();
        stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    });
    $$('[data-summon]').forEach((element) => element.addEventListener('click', openPal));
    addEventListener('keydown', (event) => {
        const altSpace = event.altKey && event.code === 'Space';
        const modK = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k';
        if (altSpace || modK) {
            event.preventDefault();
            if (pal.hidden) openPal();
            else closePal();
        }
    });

    const run = $('#run');
    if (run) {
        const initial = run.innerHTML;
        run.addEventListener('click', (event) => {
            const button = event.target.closest('[data-act]');
            if (!button) return;
            const action = button.dataset.act;
            if (action === 'reset') {
                run.innerHTML = initial;
                $('[data-act="allow"]', run).focus();
                return;
            }
            $('.approve', run).outerHTML =
                action === 'allow'
                    ? `<div class="msg-step">${ic('check')}终端命令 · 已执行</div><div class="msg-a"><p>归好了：10 月 9 张，11 月 14 张，都在“桌面 / 截图”里。</p></div>`
                    : `<div class="msg-step msg-step--no">${ic('x')}终端命令 · 已拒绝</div><div class="msg-a"><p>好，没有改动任何文件。</p></div>`;
            run.insertAdjacentHTML(
                'beforeend',
                `<button class="redo" data-act="reset" type="button">${ic('refresh-cw')}再来一次</button>`
            );
            $('.redo', run).focus();
        });
    }

    const bars = $$('#bars li');
    const segments = $$('#seg button');
    const chartData = {
        week: {
            labels: ['第 43 周', '第 44 周', '第 45 周', '第 46 周'],
            values: [38, 42, 41, 46],
            title: '销售额（万）· 按周',
        },
        month: {
            labels: ['8 月', '9 月', '10 月', '11 月'],
            values: [152, 161, 158, 167],
            title: '销售额（万）· 按月',
        },
    };
    function draw(kind) {
        const data = chartData[kind];
        const max = Math.max(...data.values);
        bars.forEach((bar, index) => {
            bar.style.setProperty('--h', `${Math.round((data.values[index] / max) * 100)}%`);
            $('b', bar).textContent = data.values[index];
            $('em', bar).textContent = data.labels[index];
        });
        $('#widgetTitle').textContent = data.title;
        segments.forEach((button) =>
            button.setAttribute('aria-pressed', String(button.dataset.kind === kind))
        );
    }
    segments.forEach((button) => button.addEventListener('click', () => draw(button.dataset.kind)));
    if (bars.length) draw('week');
    root.dataset.siteReady = 'true';
})();
