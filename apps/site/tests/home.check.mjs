// Static checks for the built homepage:
//   pnpm --filter @touchai/site build && node --test apps/site/tests/home.check.mjs
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const dist = process.env.SITE_DIST ?? resolve(import.meta.dirname, '../dist');
const html = readFileSync(resolve(dist, 'index.html'), 'utf8');
const text = html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&');
const repo = 'https://github.com/TouchAI-org/TouchAI';

test('visitor sees one headline and the section structure', () => {
    assert.equal(html.match(/<h1\b/g)?.length, 1);
    assert.match(html, /<html[^>]*lang="zh-CN"/);
    assert.match(html, /让AI离你再近一点/);
    for (const id of ['top', 'scenes', 'features', 'providers', 'models', 'download', 'main']) {
        assert.match(html, new RegExp(`id="${id}"`), `missing #${id}`);
    }
    for (const href of [...html.matchAll(/href="#([\w-]+)"/g)].map((match) => match[1])) {
        assert.match(html, new RegExp(`id="${href}"`), `anchor #${href} has no target`);
    }
});

test('Alt Space section walks five apps on one desktop', () => {
    assert.match(html, /id="alt"/);
    assert.match(html, /id="altWin"/);
    for (const id of ['doc', 'web', 'sheet', 'chat', 'code']) {
        assert.match(html, new RegExp(`class="alt-word" data-word="${id}"`), `word ${id}`);
        assert.match(html, new RegExp(`data-app="${id}"`), `window ${id}`);
    }
    assert.equal(html.match(/class="alt-word"[^>]*>\s*<svg class="ic"/g)?.length, 5);
    assert.match(html, /class="alt-mask"/);
    assert.ok(!html.includes('id="entry"'), 'Alt Space bento cell duplicates the section');
});

test('every product capability is named on the page', () => {
    for (const phrase of [
        '切换，',
        '复制粘贴。',
        '在哪看到，',
        '就在哪问。',
        '按一下就问。',
        '桌面上下文',
        '选中的、复制的、你在做的，随时让Agent接手。',
        '你的收藏派上用场',
        '一句话搜你积累的收藏和资料，知识不再吃灰。',
        '随时都在的帮手',
        '随时随地一触即达的AI伙伴，做你的第三只手。',
        '全网搜索',
        '内置丰富数据源，免配开箱即用。',
        '保护你的隐私',
        '本地模型脱敏，个人事务放心交给她。',
        '全键盘操作',
        '从唤起到发送，手不用离开键盘，所以更快。',
        '全局搜索',
        '敲几个字就找到，Enter 打开，Tab 发给 AI。',
        '不用先配源，问了就查，结果马上回来。',
        '隐私自动处理好',
        '无需手动去隐私，发出去之前已经遮好。',
        '知识库随时可调用',
        '收藏就在手边，一句话调出来用。',
        '数字一出来就是图，扫一眼就懂。',
        '能说，也要能干',
        '不用切窗口点来点去，一句话交代完。',
        '斜杠一敲技能上手，少点几步就办完。',
        '用量实时看得见，不用再翻账单。',
        '个搜索源，开箱即用',
        '自带 Key，接入 12 家模型服务商',
        '模型升级链',
        '可视化回答',
        '技能与 MCP',
        '用量统计',
        '自带 Key',
    ]) {
        assert.ok(text.includes(phrase), `missing feature: ${phrase}`);
    }
    for (const source of [
        'anysearch',
        'wikipedia',
        'openalex',
        'semantic-scholar',
        'github',
        'tavily',
        'exa',
        'firecrawl',
        'keenable',
        'brave',
        'searxng',
        'deepseek',
        'zhihu',
        'yuanbao',
        'grok-search',
        'doubao',
        'qianfan',
        'tinyfish',
        'serper',
    ]) {
        assert.match(
            html,
            new RegExp(`/img/search/${source}\\.(webp|svg)`),
            `missing search source: ${source}`
        );
    }
    for (const provider of [
        'openai',
        'anthropic',
        'gemini',
        'deepseek',
        'grok',
        'mimo',
        'moonshot',
        'zhipu',
        'minimax',
        'bailian',
        'volcengine',
        'hunyuan',
    ]) {
        assert.ok(
            html.includes(`/img/providers/${provider}.webp`),
            `missing provider: ${provider}`
        );
    }
});

test('visitor can reach every download, project and partner link', () => {
    // Primary installers on the cards; other Linux formats live on the releases page.
    for (const file of ['windows.msi', 'macos.dmg', 'linux-amd64.deb']) {
        assert.ok(html.includes(`${repo}/releases/download/v1.2.2/TouchAI-1.2.2-${file}`), file);
        assert.ok(
            html.includes(
                `${repo}/releases/download/v1.3.0-beta.5/TouchAI-beta-1.3.0-beta.5-${file}`
            ),
            `beta ${file}`
        );
    }
    for (const path of ['/releases/tag/v1.3.0-beta.5', '/releases"', '/discussions', '/issues']) {
        assert.ok(html.includes(`${repo}${path}`), path);
    }
    // The footer keeps GitHub, Discussions and issue feedback; the friend links are gone.
    const footer = html.match(/<footer class="foot"[\s\S]*?<\/footer>/)?.[0] ?? '';
    const footerLinks =
        [...footer.matchAll(/<nav class="foot-links"[\s\S]*?<\/nav>/g)][0]?.[0] ?? '';
    assert.deepEqual(
        [...footerLinks.matchAll(/>([^<]+)<\/a>/g)].map((match) => match[1]),
        ['GitHub', 'Discussions', '反馈问题']
    );
    for (const gone of ['版本发布', '参与贡献', '许可证', '安全策略']) {
        assert.ok(!footer.includes(gone), `footer no longer lists ${gone}`);
    }
    for (const partner of ['mimo.mi.com', 'linux.do', 'exo-mind.ai', 'foot-partners']) {
        assert.ok(!html.includes(partner), `${partner} removed`);
    }
    for (const link of html.match(/<a\b[^>]*target="_blank"[^>]*>/g) ?? []) {
        assert.match(link, /rel="noopener"/, link);
    }
});

test('main page carries no review-only concepts and keeps the original nav', () => {
    assert.doesNotMatch(html, /concept-switch|id="concept"/);
    assert.match(html, /<meta name="robots" content="index,follow/);
    assert.match(html, /class="nav" id="nav"[\s\S]*?\/img\/touchai-wordmark\.svg/);
    assert.doesNotMatch(html, /class="(eyebrow|ct)"/);
});

test('hero is option 1 with its own aurora, and ships MiSans locally', () => {
    assert.match(html, /id="hero-aurora"/);
    assert.match(html, /class="hero hc hc-1" id="top"/);
    assert.doesNotMatch(html, /fonts\.googleapis\.com/);
    assert.match(html, /\/fonts\/misans\/MiSans-400\.woff2/);
    assert.match(html, /搜索文件，或向 AI 提问…/);
    assert.match(html, /class="sw-logo" src="\/logo\.svg"/);
    assert.match(html, /class="tool-call-log-line"/);
});

test('search engines and link previews get the page metadata', () => {
    assert.match(html, /<link rel="canonical" href="https:\/\/touch-ai\.org\/"/);
    assert.match(html, /<meta property="og:image"/);
    assert.match(html, /<meta name="twitter:card"/);
    assert.match(html, /application\/ld\+json/);
    // v15: both themes (html[data-theme], set in <head>).
    assert.match(html, /<meta name="color-scheme" content="light dark"/);
});

test('animated hero stays understandable without motion', () => {
    assert.match(
        html,
        /class="hc-win sw p-chip p-ask" id="hcWin"[^>]*role="img"[^>]*aria-label="[^"]+"/,
        'markup defaults to the typed frame'
    );
    assert.equal(
        html.match(/class="hc-win[\s\S]*?<span class="sw-typed"/)?.[0].match(/data-chip="/g)
            ?.length,
        4,
        'four contexts rotate through the chip'
    );
    assert.ok(text.includes('这条对我方意味着什么？'), 'the first question is already typed');
    assert.ok(!html.includes('class="hero-cta'), 'no download / GitHub buttons under the input');
    assert.ok(!html.includes('id="heroStage"'), 'the old stage hero is gone');
    assert.ok(!text.includes('任意应用里按'), 'no hint line under the hero');
});

test('hiding is Alt Space again or focus loss, never Esc', () => {
    // Approval panel and the keyboard scene show Esc as product shortcuts.
    const stripped = html
        .replace(/<div class="ask-dock[^"]*"[\s\S]*?<div class="sw-bar">/, '')
        .replace(/<div class="sp" data-panel="keys"[\s\S]*?<p class="kb3-cap"/, '');
    assert.ok(!/<kbd[^>]*>\s*Esc\s*<\/kbd>/.test(stripped), 'a keycap shows Esc');
    assert.ok(!text.includes('随时唤起，问完'), 'Alt Space subline is gone');
});

test('download is three compact cards under a stable / beta tab', () => {
    assert.equal(html.match(/<article class="plat"/g)?.length, 3);
    assert.equal(html.match(/class="btn btn--ghost plat-btn"/g)?.length, 6, 'two channels each');
    assert.match(html, /id="dlStage" data-channel="stable"/);
    assert.match(
        html,
        /class="dl-channel"[^>]*>[\s\S]*?data-channel="stable"[\s\S]*?data-channel="beta"/
    );
    // No row under the tabs: the version is a badge after the heading, 全部版本 sits under the cards.
    assert.ok(!html.includes('class="dl-meta'), 'the version row under the tabs is gone');
    assert.match(html, /id="download-title"[\s\S]*?TouchAI<span class="dl-badge" id="dlBadge"/);
    assert.match(html, /aria-label="版本 V1\.2\.2"/);
    assert.equal(html.match(/class="dl-digit"/g)?.length, 5, 'one rolling column per character');
    assert.match(html, /class="dl-cards"[\s\S]*?<\/div>\s*<div class="dl-more">/);
    assert.match(
        html,
        /class="dl-all" data-ch="stable" href="https:\/\/github\.com\/[^"]+\/releases"/
    );
    assert.match(
        html,
        /class="dl-all" data-ch="beta" href="[^"]+\/releases\/tag\/v1\.3\.0-beta\.5"/
    );
    assert.match(html, /class="plat-size"/);
    assert.ok(!text.includes('免费使用'), 'the free line is gone');
    assert.ok(!html.includes('class="dl-icons'), 'the icon row is gone');
    assert.ok(!html.includes('class="tip"'), 'tooltips are gone with it');
    assert.ok(!html.includes('class="dl-notes"'), 'inline bullet notes removed');
});

test('capability cards: no chip card, keyboard and usage have their own animated cards', () => {
    assert.ok(!html.includes('该有的，都有'), 'chip card is gone');
    assert.ok(!html.includes('id="basics"'));
    for (const id of [
        'files',
        'search',
        'privacy',
        'knowledge',
        'widgets',
        'actions',
        'skills',
        'usage',
        'providers',
    ]) {
        assert.match(html, new RegExp(`class="cell[^"]*" id="${id}"`), `card ${id}`);
    }
    assert.match(html, /data-count="1284300"/);
    // Scene 06 keyboard: a full laptop layout, the real flow's keys all present.
    for (const k of ['Alt', 'Space', '2', 'Tab', 'Slash', 'Enter', 'ShiftLeft']) {
        assert.match(html, new RegExp(`data-k="${k}"`), `key ${k}`);
    }
    assert.match(html, /data-k="ArrowDown"/);
    for (const gone of [
        '先确认再执行',
        '历史与压缩',
        '读当前网页',
        '钉住窗口',
        '三通道更新',
        '中英文界面',
        '数据管理',
    ]) {
        assert.ok(!text.includes(gone), `${gone} should be removed`);
    }
    assert.ok(!html.includes('--cell-img'), 'photo card backgrounds removed');
});

test('scene 01 plays the four everyday contexts', () => {
    assert.match(html, /id="sceneDemo"/);
    for (const id of ['clip', 'shot', 'file', 'web']) {
        assert.match(html, new RegExp(`data-demo="${id}"`), `tab ${id}`);
    }
});

test('download heading keeps logo and name together; footer has the wordmark', () => {
    assert.match(
        html,
        /<h2 id="download-title">下载<img class="dl-logo"[^>]*>TouchAI<span class="dl-badge"/
    );
    // Tabs name the channel only; versions live on the cards.
    assert.ok(!/class="dl-channel"[\s\S]{0,600}<small>/.test(html), 'a tab shows a version');
    assert.match(html, /class="foot-word"[^>]*>TouchAI</);
    assert.ok(!html.includes('footMark'), 'gradient wordmark with pointer light is gone');
});

test('logos are explained: marquee label and named search sources', () => {
    assert.ok(text.includes('自带 Key，接入 12 家模型服务商'));
    assert.equal(html.match(/class="pv-logo"[^>]*data-name="/g)?.length, 19);
});

test('statement is a pinned moment with icons on 切换 and 复制粘贴', () => {
    assert.match(html, /id="statementSec"[\s\S]*?class="statement-pin"/);
    assert.match(
        html,
        /<span class="w w--hi"><svg class="ic st-ic"[^>]*><use href="#i-app-switch"[^>]*><\/use><\/svg>切换，/
    );
    assert.match(
        html,
        /<span class="w w--hi"><svg class="ic st-ic"[^>]*><use href="#i-clipboard-paste"[^>]*><\/use><\/svg>复制粘贴。/
    );
    assert.match(html, /id="i-app-switch"/);
    assert.match(html, /id="i-clipboard-paste"/);
});

test('model providers are a card in the grid, not a separate band', () => {
    assert.match(
        html,
        /<article class="cell c-wide rv" id="providers">[\s\S]*?id="models"[\s\S]*?<\/article>/
    );
    // It took the 排队 card's slot; that card is gone.
    assert.ok(!html.includes('id="queue"'), 'the 不用等她说完 card is removed');
    assert.ok(!text.includes('不用等她说完'));
    assert.ok(!html.includes('class="cell c-full'), 'no full-width row left in the grid');
    assert.match(
        html,
        /id="usage"[\s\S]*?<\/article>\s*<article class="cell c-wide rv" id="providers">/
    );
    for (const name of ['OpenAI', 'Anthropic', '月之暗面', '腾讯混元']) {
        assert.ok(text.includes(name), `provider label ${name}`);
    }
    assert.ok(!html.includes('id="trust"'), 'separate marquee band removed');
    assert.ok(text.includes('模型升级链：难题自动换更强的模型'));
});

test('cards share one calm tint and highlights are never black fills', () => {
    const css = readdirSync(resolve(dist, '_astro'))
        .filter((file) => file.endsWith('.css'))
        .map((file) => readFileSync(resolve(dist, '_astro', file), 'utf8'))
        .join('\n');
    assert.ok(!css.includes('--cell-tint'), 'per-card gradient tints are gone');
    for (const selector of [
        /\.sx-tabs button\[aria-pressed=true\]\{[^}]*/,
        /\.plat\[data-recommended\] \.plat-btn\{[^}]*/,
    ]) {
        const rule = css.match(selector)?.[0] ?? '';
        assert.ok(rule, `rule ${selector}`);
        assert.ok(!/background:(var\(--ink[^)]*\)|#1|#2|#0)/.test(rule), `dark fill in ${rule}`);
    }
});

test('review builds list the three hero options when SITE_CONCEPTS is on', (t) => {
    if (!existsSync(resolve(dist, 'concepts/hero-1/index.html'))) {
        t.skip('concept pages not built (set SITE_CONCEPTS=1)');
        return;
    }
    for (const n of [1, 2, 3]) {
        const page = readFileSync(resolve(dist, `concepts/hero-${n}/index.html`), 'utf8');
        assert.match(page, /<meta name="robots" content="noindex,nofollow"/);
        assert.match(page, new RegExp(`class="hero hc hc-${n}"`));
        for (const other of ['hero-1', 'hero-2', 'hero-3', 'ac']) {
            assert.match(page, new RegExp(`href="/concepts/${other}/"`), `switcher links ${other}`);
        }
        assert.match(page, /id="sceneDemo"/, 'the scenario explanation lives in scene 01');
        assert.match(page, /id="altTour"/, 'and in the Alt Space section');
    }
});

test('review builds carry three privacy visuals; the main page uses 1 (模糊)', (t) => {
    assert.match(html, /class="pv pv1"/);
    assert.ok(!/class="pv pv[23]"/.test(html), 'only one privacy visual on the main page');
    assert.match(html, /\{\{EMAIL_1\}\}/, 'the #920 placeholder format');
    if (!existsSync(resolve(dist, 'concepts/privacy-1/index.html'))) {
        t.skip('concept pages not built (set SITE_CONCEPTS=1)');
        return;
    }
    for (const n of [1, 2, 3]) {
        const page = readFileSync(resolve(dist, `concepts/privacy-${n}/index.html`), 'utf8');
        assert.match(page, /<meta name="robots" content="noindex,nofollow"/);
        assert.match(page, new RegExp(`class="pv pv${n}"`));
        for (const other of [1, 2, 3]) {
            assert.match(page, new RegExp(`href="/concepts/privacy-${other}/#scene-privacy"`));
        }
    }
});

test('mock windows use the #920 toolbar icons and real source favicons', () => {
    for (const id of ['new-session', 'chat-history', 'maximize', 'pin-app']) {
        assert.match(html, new RegExp(`<symbol id="i-${id}"`));
    }
    assert.match(html, /<use href="#i-new-session"><\/use>[\s\S]{0,200}#i-chat-history/);
    assert.match(html, /<use href="#i-maximize"><\/use>[\s\S]{0,200}#i-pin-app/);
    assert.ok(!html.includes('href="#i-history"'), 'the old history icon is gone');
    assert.match(html, /<img class="favicon favicon--sm" src="\/img\/favicons\/tauri\.svg"/);
    assert.ok(existsSync(resolve(dist, 'img/favicons/github.svg')));
});

test('product mocks load 思源宋体 like #920', () => {
    assert.ok(existsSync(resolve(dist, 'fonts/source-han-serif/SourceHanSerifSC-subset.woff2')));
    const cssDir = resolve(dist, '_astro');
    const css = readdirSync(cssDir)
        .filter((f) => f.endsWith('.css'))
        .map((f) => readFileSync(resolve(cssDir, f), 'utf8'))
        .join('\n');
    assert.match(css, /TouchAI Source Han Serif SC/);
    assert.match(css, /source-han-serif\/SourceHanSerifSC-subset\.woff2/);
    assert.match(css, /\.sw\{[\s\S]*?font-family:var\(--serif\)/);
});

test('every scene step pins and stages its window; usage streams a live curve', () => {
    assert.equal(html.match(/<li class="step" id="scene-/g)?.length, 6);
    assert.equal(html.match(/class="step-prog"/g)?.length, 6);
    assert.match(html, /class="kb3"/);
    assert.match(html, /class="kb3-deck"/);
    assert.ok(!html.includes('GPL-3.0-or-later</span>'), 'footer drops the licence line');
    assert.ok(!html.includes('alt-keys-plus'), 'Alt and Space without a plus');
    assert.ok(!html.includes('class="il-card"'), 'no citation hover card');
    assert.match(html, /data-panel="keys"/);
    assert.match(html, /class="ask-dock s1 x3 tai-ui"/);
    assert.match(html, /id="usageLive"/);
    assert.match(html, /class="vu-line"/);
    assert.match(html, /id="scrollCue"/);
    assert.match(html, /class="viz viz-act"/);
    assert.ok(!html.includes('va-tasks'), 'computer-use has no todo list');
    assert.match(html, /class="vu-bars"/);
    assert.ok(
        !html.includes('vu-split') || !/<div class="vu-split">/.test(html),
        'no input\/output row'
    );
    assert.match(html, /<kbd>Tab<\/kbd>引用给 AI/);
});

test("scene 06 is built from the desktop app's own components (vendored from #920)", () => {
    const kb = html.match(/<div class="sp" data-panel="keys"[\s\S]*?<p class="kb3-cap"/)?.[0] ?? '';
    assert.ok(kb, 'keyboard panel found');
    // SearchBar markup (SearchBar/index.vue) with the real tag NodeViews.
    assert.match(
        kb,
        /class="search-bar-container relative flex min-h-15 w-full shrink-0 gap-2\.5 py-2 pr-3 pl-3\.5/
    );
    assert.match(kb, /class="tiptap ProseMirror"/);
    assert.match(kb, /data-placeholder="搜索文件，或向 AI 提问…"/);
    assert.match(
        kb,
        /class="search-tag-chip search-tag-chip--attachment"[^>]*data-search-tag[^>]*data-attachment-tag/
    );
    assert.match(kb, /data-search-tag-kind="skill"[^>]*data-skill-tag[^>]*data-skill-name="pptx"/);
    // @ file picker (QuickSearchPanel referenceMode, grid) and / skill picker (SkillPickerPanel).
    assert.match(kb, /data-testid="quick-search-panel"/);
    assert.match(kb, /class="quick-search-grid"/);
    assert.match(kb, /data-testid="skill-picker-panel"/);
    assert.match(kb, /data-slot="result-panel-footer"/);
    // AskUserApproval in the composer overlay (w-4/5, max-w-composer-overlay), and the conversation.
    assert.match(kb, /class="composer-overlay" data-kb-approval/);
    assert.match(
        kb,
        /role="alertdialog"[^>]*class="composer-panel flex flex-col overflow-hidden font-serif outline-none"/
    );
    assert.match(kb, /data-action="approve"[^>]*>[\s\S]*?批准/);
    assert.match(kb, /data-slot="user-message-bubble"/);
    assert.match(kb, /class="touchai-markdown touchai-markdown--default select-text"/);
    // The hand-drawn v13 window is gone.
    assert.ok(!/kb3-(win|pop|tag|convo|ask)/.test(kb), 'no hand-drawn kb3 window');
    // The desktop styles come along, scoped to .tai-ui.
    const css = readdirSync(resolve(dist, '_astro'))
        .filter((file) => file.endsWith('.css'))
        .map((file) => readFileSync(resolve(dist, '_astro', file), 'utf8'))
        .join('\n');
    assert.match(css, /\.composer-overlay\{[^}]*width:80%/);
    assert.match(css, /--container-composer-overlay:700px/);
    assert.match(css, /\.search-bar-container \.tiptap\{/);
});

test('vendored desktop files are verbatim copies of #920 (or marked as site stubs/adaptations)', () => {
    const vendor = resolve(import.meta.dirname, '../src/vendor/desktop');
    const files = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = resolve(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else files.push(full);
        }
    };
    walk(vendor);
    let verbatim = 0;
    for (const file of files) {
        // Dictionaries extracted from #920's i18n (JSON cannot carry a header; see i18n/index.ts).
        if (file.endsWith('.generated.css') || /(zh-CN|en-US|textMap-en)\.json$/.test(file))
            continue;
        const body = readFileSync(file, 'utf8');
        const first = body.split('\n', 1)[0];
        const m = first.match(/Vendored verbatim from TouchAI pr-920 \(e62eb2b9\): (\S+)/);
        if (!m && file.includes('/assets/')) {
            // Assets cannot carry a header comment; they are byte-for-byte the app's.
            const rel = file.slice(vendor.length + 1);
            try {
                const original = execSync(`git show e62eb2b9:apps/desktop/src/${rel}`, {
                    encoding: 'utf8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                });
                assert.equal(body, original, `${rel} matches #920`);
            } catch (error) {
                if (error instanceof assert.AssertionError) throw error;
            }
            continue;
        }
        if (!m) {
            assert.match(
                body.slice(0, 200),
                /STUB for the website|SITE (COPY|ENTRY|ADAPTATION)/,
                `${file} is marked`
            );
            continue;
        }
        verbatim += 1;
        let original;
        try {
            original = execSync(`git show e62eb2b9:${m[1]}`, {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'ignore'],
            });
        } catch {
            continue; // history not available (shallow clone): the header still names the source
        }
        assert.equal(body.slice(first.length + 1), original, `${m[1]} matches #920`);
    }
    assert.ok(verbatim >= 60, `vendored files: ${verbatim}`);
});

// ---- v15: English homepage, language and theme switches (ported from the old site) ----
const enPath = resolve(dist, 'en/index.html');
test('English homepage: /en/ is the whole page in English, linked both ways', () => {
    assert.ok(existsSync(enPath), 'dist/en/index.html missing');
    const en = readFileSync(enPath, 'utf8');
    assert.match(en, /<html[^>]*lang="en"/);
    assert.match(en, /Bring AI a little closer/);
    for (const id of ['top', 'scenes', 'features', 'providers', 'download', 'main']) {
        assert.match(en, new RegExp(`id="${id}"`), `en missing #${id}`);
    }
    for (const page of [html, en]) {
        assert.match(page, /<link rel="alternate" hreflang="zh-CN" href="[^"]*\/"/);
        assert.match(page, /<link rel="alternate" hreflang="en" href="[^"]*\/en\/"/);
        assert.match(page, /<link rel="alternate" hreflang="x-default"/);
    }
    assert.match(en, /<link rel="canonical" href="[^"]*\/en\/"/);
    assert.match(en, /<meta property="og:locale" content="en_US"/);
    // Visible copy carries no Chinese except the toggle that switches back to it.
    const enText = en
        .replace(/<script[\s\S]*?<\/script>/g, ' ')
        .replace(/<style[\s\S]*?<\/style>/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/中/g, '');
    const cjk = enText.match(/[\u3400-\u9fff]+/g) ?? [];
    assert.deepEqual(cjk, [], `Chinese left on /en/: ${cjk.slice(0, 8).join(' ')}`);
});

test("language and theme toggles sit in the nav, with the old site's labels", () => {
    const en = readFileSync(enPath, 'utf8');
    assert.match(html, /class="[^"]*lang-toggle[^"]*"[^>]*aria-label="Switch to English"/);
    assert.match(en, /class="[^"]*lang-toggle[^"]*"[^>]*aria-label="切换到中文"/);
    for (const page of [html, en]) {
        assert.match(page, /class="[^"]*theme-toggle[^"]*"/);
        assert.match(page, /class="moon-icon"/);
        assert.match(page, /class="sun-icon"/);
    }
});

test('theme is decided in <head> before the body paints (no flash of the wrong theme)', () => {
    for (const page of [html, readFileSync(enPath, 'utf8')]) {
        const head = page.slice(0, page.indexOf('<body'));
        assert.match(head, /localStorage\.getItem\(['"]touchai-theme['"]\)/);
        assert.match(head, /prefers-color-scheme: dark/);
        assert.match(head, /dataset\.theme|setAttribute\(['"]data-theme/);
    }
});
