import assert from 'node:assert/strict';
import vm from 'node:vm';
import { describe, it } from 'node:test';

import { captureX, locateX, readXPage } from '../src/x.js';

const statusUrl = 'https://x.com/zhiyu/status/42';

describe('user saves an X post, article or selected passage', () => {
    it('user gets the status identity from the card own permalink', () => {
        assert.deepEqual(locateX(statusUrl), {
            kind: 'status',
            id: '42',
            handle: 'zhiyu',
            openUrl: statusUrl,
        });

        const capture = captureX(
            {
                url: statusUrl,
                title: '把检索入口留在正在工作的窗口里',
                body: '写到需要证据的那一刻，再把收藏带回当前稿件。',
                author: '纸屿 @zhiyu',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.object_key, 'status:42');
        assert.equal(capture.target_key, 'post/whole');
        assert.equal(capture.open_url, statusUrl);
        assert.equal(capture.coverage, 'full');
    });

    it('user saving a quote saves the quoted status, not the status in the address bar', () => {
        const capture = captureX(
            {
                url: statusUrl,
                title: '引用',
                body: '外层帖子',
                author: '外层作者',
                selectedStatusId: '77',
                selectedHandle: 'other',
                selectionText: '被引用的原话。',
            },
            '被引用的原话。',
            { intent: 'selection' }
        );

        assert.equal(capture.object_key, 'status:77');
        assert.equal(capture.open_url, 'https://x.com/other/status/77');
        assert.equal(capture.coverage, 'excerpt');
        assert.match(capture.target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
    });

    it('user gets the article identity from an X Article link', () => {
        assert.deepEqual(locateX('https://x.com/zhiyu/article/99'), {
            kind: 'article',
            id: '99',
            handle: 'zhiyu',
            openUrl: 'https://x.com/zhiyu/article/99',
        });

        const capture = captureX(
            {
                url: 'https://x.com/i/article/99',
                title: '检索入口',
                body: '文章全文。',
                author: '纸屿',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.object_key, 'article:99');
        assert.equal(capture.target_key, 'article/whole');
        assert.equal(capture.open_precision, 'exact');
    });

    it('user gets the first sentence as the title when the post has none', () => {
        const capture = captureX(
            {
                url: statusUrl,
                title: '',
                body: '第一句就是可辨认的标题。\n第二句继续。',
                author: '纸屿',
            },
            '',
            { intent: 'parent' }
        );

        assert.equal(capture.title, '第一句就是可辨认的标题。');
    });

    it('user selecting text outside a tweet is refused instead of saving it as the status', () => {
        assert.throws(
            () =>
                captureX(
                    {
                        url: statusUrl,
                        title: '',
                        body: '帖子原文',
                        author: '纸屿',
                        selectionText: '输入框里的一段话',
                    },
                    '输入框里的一段话',
                    { intent: 'selection' }
                ),
            /unsupported-selection/u
        );
    });

    it('user is refused outside a status or article page', () => {
        assert.equal(locateX('https://x.com/home'), null);
        assert.throws(
            () => captureX({ url: 'https://x.com/home', title: 'X', body: '时间线' }),
            /unsupported-page/u
        );
    });
});

function statusCard({ statusId, handle = 'zhiyu', body, author, modernMarkup = false }) {
    const visible = {
        'a[href*="/status/"]': { href: `https://x.com/${handle}/status/${statusId}` },
        ...(body === null
            ? {}
            : {
                  ...(modernMarkup
                      ? { '[lang][dir="auto"]': { innerText: body } }
                      : { '[data-testid="tweetText"]': { innerText: body } }),
              }),
    };
    const card = {
        querySelector: (selector) => visible[selector] ?? null,
        closest: (selector) =>
            selector === '[data-testid="tweet"]' ||
            selector === '[data-testid="tweet"], article, li' ||
            selector === 'article'
                ? card
                : null,
    };
    const byline = { innerText: author };
    // A card byline resolves to its own card, which is how a real page nests them.
    byline.closest = card.closest;
    visible['[data-testid="User-Name"]'] = byline;
    return card;
}

function pageDom({
    cards = [],
    articleBody = null,
    heading = null,
    bodyAuthor = null,
    articleByline = null,
    articleNodes = [],
}) {
    const root =
        articleBody &&
        Object.assign(
            {
                innerText: articleBody,
                contains: (node) => articleNodes.includes(node),
            },
            articleByline === null
                ? { querySelector: () => null }
                : {
                      querySelector: (selector) =>
                          selector.includes('User-Name') ? articleByline : null,
                  }
        );
    const visible = {
        '[data-testid="tweet"], article, li': cards[0] ?? null,
        '[data-testid="tweet"]': cards[0] ?? null,
        '[data-testid="twitterArticleReadView"]': root,
        '[data-testid="User-Name"]': bodyAuthor,
        h1: heading && { textContent: heading },
    };
    return {
        title: 'X',
        body: { querySelector: (selector) => visible[selector] ?? null },
        querySelector: (selector) => visible[selector] ?? null,
        querySelectorAll: (selector) =>
            selector === '[data-testid="tweet"], article, li' ||
            selector === '[data-testid="tweet"]'
                ? cards
                : [],
    };
}

// executeScript serializes the function without its module closure, hence the fresh context.
function injectReader({
    url,
    cards,
    articleBody,
    heading,
    bodyAuthor,
    articleByline,
    articleNodes,
    selection = null,
}) {
    const document = pageDom({
        cards,
        articleBody,
        heading,
        bodyAuthor,
        articleByline,
        articleNodes,
    });
    const context = vm.createContext({
        Element: class Element {},
        document,
        location: { href: url, pathname: new URL(url).pathname },
        window: { getSelection: () => selection },
    });
    return vm.runInContext(`(${readXPage.toString()})()`, context);
}

// The page here is a bounded DOM stand-in run in a vm, not Chrome, Edge or a real X page.
describe('user saves an X page the injected reader read (DOM stand-in)', () => {
    it('user gets the visible text and author when the page is read without the extension', () => {
        const snapshot = injectReader({
            url: statusUrl,
            cards: [
                statusCard({
                    statusId: '42',
                    body: '把检索入口留在正在工作的窗口里。',
                    author: '纸屿 @zhiyu',
                }),
            ],
        });

        assert.equal(snapshot.body, '把检索入口留在正在工作的窗口里。');
        assert.equal(snapshot.author, '纸屿 @zhiyu');
        assert.equal(snapshot.url, statusUrl);
        assert.equal(snapshot.statusId, '42');
        assert.equal(
            captureX(snapshot, '', { intent: 'parent' }).body,
            '把检索入口留在正在工作的窗口里。'
        );
    });

    it('user saves visible post text when an article omits the legacy tweet markers', () => {
        const snapshot = injectReader({
            url: statusUrl,
            cards: [
                statusCard({
                    statusId: '42',
                    body: '这条 X 帖子的正文由语言标记承载。',
                    author: '纸屿 @zhiyu',
                    modernMarkup: true,
                }),
            ],
        });

        assert.equal(snapshot.body, '这条 X 帖子的正文由语言标记承载。');
        assert.equal(captureX(snapshot, '', { intent: 'parent' }).object_key, 'status:42');
    });

    it('user gets the post in the address bar when other posts show above it', () => {
        const snapshot = injectReader({
            url: 'https://x.com/zhiyu/status/77',
            cards: [
                statusCard({ statusId: '42', body: '上面的另一条帖子。', author: '别人 @other' }),
                statusCard({ statusId: '77', body: '地址栏指向的那条。', author: '纸屿 @zhiyu' }),
            ],
        });

        assert.equal(snapshot.statusId, '77');
        assert.equal(snapshot.body, '地址栏指向的那条。');
        assert.equal(snapshot.author, '纸屿 @zhiyu');
        assert.equal(captureX(snapshot, '', { intent: 'parent' }).object_key, 'status:77');
    });

    it('user gets the article byline that sits inside the read view', () => {
        const snapshot = injectReader({
            url: 'https://x.com/i/article/99',
            articleBody: '第一段。\n第二段继续。',
            articleByline: { innerText: '纸屿 @zhiyu', closest: () => null },
        });

        assert.equal(snapshot.kind, 'article');
        assert.equal(snapshot.body, '第一段。\n第二段继续。');
        assert.equal(snapshot.author, '纸屿 @zhiyu');
        assert.equal(captureX(snapshot, '', { intent: 'parent' }).body, '第一段。\n第二段继续。');
    });

    it('user gets no article author from a byline outside the read view', () => {
        const snapshot = injectReader({
            url: 'https://x.com/i/article/99',
            articleBody: '第一段。\n第二段继续。',
            bodyAuthor: { innerText: '纸屿 @zhiyu', closest: () => null },
        });

        assert.equal(snapshot.author, null, 'the first name on the page proves nothing');
    });

    it('user gets no article author from a byline belonging to a card inside the read view', () => {
        const card = statusCard({ statusId: '77', body: '读视图里嵌套的一条回复。' });
        const snapshot = injectReader({
            url: 'https://x.com/i/article/99',
            articleBody: '第一段。\n读视图里嵌套的一条回复。',
            articleByline: card.querySelector('[data-testid="User-Name"]'),
        });

        assert.equal(snapshot.author, null);
    });

    it('user saves the reply they selected in when the page shows several posts', () => {
        const reply = statusCard({
            statusId: '77',
            handle: 'other',
            body: '被选中的回复原文。',
            author: '别人 @other',
        });
        const snapshot = injectReader({
            url: statusUrl,
            cards: [
                statusCard({ statusId: '42', body: '外层帖子。', author: '别人 @other' }),
                reply,
            ],
            selection: {
                isCollapsed: false,
                toString: () => '被选中的回复原文。',
                anchorNode: { parentElement: reply },
            },
        });

        assert.equal(snapshot.selectedStatusId, '77');
        assert.equal(snapshot.selectedHandle, 'other');
        const capture = captureX(snapshot, snapshot.selectionText, { intent: 'selection' });
        assert.equal(capture.open_url, 'https://x.com/other/status/77');
        assert.equal(capture.body, '被选中的回复原文。');
    });

    it('user is refused when the page shows no post text instead of getting an empty save', () => {
        const snapshot = injectReader({
            url: statusUrl,
            heading: '纸屿',
            cards: [statusCard({ statusId: '42', body: null, author: '纸屿 @zhiyu' })],
        });

        assert.equal(snapshot.body, '');
        assert.throws(() => captureX(snapshot, '', { intent: 'parent' }), /missing-body/u);
    });
});
