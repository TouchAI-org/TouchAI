import { afterEach, describe, expect, it, vi } from 'vitest';

import { captureLinuxDo } from '../../../browser-extension/src/linuxdo.js';
import { readLinuxDoPage } from '../../../browser-extension/src/page-reader.js';

const originalTitle = document.title;

afterEach(() => {
    window.getSelection()?.removeAllRanges();
    document.body.innerHTML = '';
    document.title = originalTitle;
    vi.unstubAllGlobals();
});

function page(path, posts) {
    vi.stubGlobal('location', new URL(`https://linux.do${path}`));
    document.title = '隔离测试主题 - LINUX DO';
    document.body.innerHTML = '<div id="topic-title"><h1>隔离测试主题</h1></div>';
    for (const [number, author, text] of posts) {
        const article = document.createElement('article');
        article.id = `post_${number}`;
        article.className = 'topic-post';
        const name = document.createElement('span');
        name.className = 'username';
        name.textContent = author;
        const body = document.createElement('div');
        body.className = 'cooked';
        body.textContent = text;
        // jsdom has no layout-dependent innerText implementation.
        Object.defineProperty(body, 'innerText', { get: () => body.textContent });
        article.append(name, body);
        document.body.append(article);
    }
}

function selectPost(number, { collapsed = false, start = 0, end } = {}) {
    const text = document.querySelector(`#post_${number} .cooked`).firstChild;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, collapsed ? start : (end ?? text.textContent.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
}

function readCapture(selectionText = '') {
    const intent = selectionText ? 'selection' : 'parent';
    return captureLinuxDo(readLinuxDoPage(intent), selectionText, { intent });
}

const posts = [
    [1, 'topic-author', '主题首帖正文'],
    [12, 'reply-author', '目标回复正文与补充'],
];

describe('given a LINUX DO topic stream can contain several loaded posts', () => {
    it('user saves the topic and gets the first post body and author', () => {
        page('/t/topic/1234', posts);
        const capture = readCapture();

        expect(capture).toMatchObject({
            object_key: 'topic:1234',
            target_key: 'topic/whole',
            author: 'topic-author',
            body: '主题首帖正文',
            open_url: 'https://linux.do/t/1234',
        });
    });

    it('user opens a saved topic link without a slug and can save the same topic', () => {
        page('/t/1234', posts);

        expect(readCapture()).toMatchObject({
            object_key: 'topic:1234',
            target_key: 'topic/whole',
            body: '主题首帖正文',
        });
    });

    it('user opens a saved reply link without a slug and saves the requested reply', () => {
        page('/t/1234/12', posts);

        expect(readCapture()).toMatchObject({
            object_key: 'topic:1234',
            target_key: 'post:12/whole',
            author: 'reply-author',
            body: '目标回复正文与补充',
            open_url: 'https://linux.do/t/1234/12',
        });
    });

    it('user bookmarks one reply from the topic stream and saves that exact reply', () => {
        page('/t/topic/1234', posts);

        const snapshot = readLinuxDoPage('favorite', null, '12');
        const capture = captureLinuxDo(snapshot, '', {
            intent: 'favorite',
            reply: { id: '12' },
        });

        expect(capture).toMatchObject({
            object_key: 'topic:1234',
            target_key: 'post:12/whole',
            author: 'reply-author',
            body: '目标回复正文与补充',
            open_url: 'https://linux.do/t/1234/12',
        });
    });

    it('user does not save the first post when the clicked reply has left the page', () => {
        page('/t/topic/1234', [posts[0]]);

        expect(() =>
            captureLinuxDo(readLinuxDoPage('favorite', null, '12'), '', {
                intent: 'favorite',
                reply: { id: '12' },
            })
        ).toThrow('no-reply-target');
    });

    it('user cannot save a reply before its body has loaded even if the first post is available', () => {
        page('/t/topic/1234/12', [posts[0]]);

        expect(readCapture).toThrow('missing-body');
    });

    it('user cannot save the topic when only a later reply has loaded', () => {
        page('/t/topic/1234', [posts[1]]);

        expect(readCapture).toThrow('missing-body');
    });

    it('user saves the topic and gets its own author even when another post appears first in the document', () => {
        page('/t/topic/1234', [posts[1], posts[0]]);

        expect(readCapture()).toMatchObject({
            author: 'topic-author',
            body: '主题首帖正文',
        });
    });

    it('user saves the reply named by the URL after an old selection in another post has collapsed', () => {
        page('/t/topic/1234/12', posts);
        selectPost(1, { collapsed: true });

        expect(readCapture()).toMatchObject({
            target_key: 'post:12/whole',
            author: 'reply-author',
            body: '目标回复正文与补充',
        });
    });

    it('user selects part of a reply on the topic page and saves only that passage with the reply source', () => {
        page('/t/topic/1234', posts);
        selectPost(12, { end: 6 });

        expect(readCapture('目标回复正文')).toMatchObject({
            target_key: 'post:12/whole',
            author: 'reply-author',
            body: '目标回复正文',
            coverage: 'excerpt',
            selector_kind: 'quote',
            selector_value: '目标回复正文',
            open_url: 'https://linux.do/t/1234/12',
        });
    });

    it('user saves a topic with a display name and a leftover selection and gets the original byline', () => {
        page('/t/topic/1234', posts);
        selectPost(12);
        document.querySelector('#post_1 .username').outerHTML = `
            <div class="topic-meta-data"><div class="names">
                <span class="first full-name"><a data-user-card="author">Display name</a></span>
            </div></div>`;

        expect(readCapture()).toMatchObject({
            target_key: 'topic/whole',
            author: 'Display name',
            body: '主题首帖正文',
        });
    });

    it('user selects a new reply before the menu action runs and the stale excerpt is refused', () => {
        page('/t/topic/1234', posts);
        selectPost(12);
        expect(() => readCapture('主题首帖正文')).toThrow('unsupported-selection');
    });

    it('user cannot save the verification page as if it were a topic', () => {
        page('/t/topic/1', []);
        document.body.innerHTML = '<main>Performing security verification</main>';
        document.title = 'Just a moment...';

        expect(readCapture).toThrow('missing-body');
    });
});
