// Copyright (c) 2026. 千诚. Licensed under GPL v3

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { beforeEach, describe, it } from 'node:test';

import { CONFIG_KEY } from '../src/config.js';
import { createWorld, node, resetTextReads, siteOrigins, textReads } from './reply-harness.js';

// Each worker's badge timer belongs to its test, even after another worker starts.
beforeEach((context) => context.mock.timers.enable({ apis: ['setTimeout'] }));

const SHAPE = [
    'site_instance',
    'object_key',
    'target_key',
    'title',
    'author',
    'body',
    'body_origin',
    'coverage',
    'open_url',
    'open_precision',
    'selector_kind',
    'selector_value',
];

const REPLY_MENU = 'touchai-save-reply';
const REPLY_TEXT = '这条回复的完整内容。\n第二行也一起留下。';

function only(payload, fields) {
    return Object.fromEntries(fields.map((field) => [field, payload[field]]));
}

const REPLY_REGISTRATION_APIS = [
    'registerContentScripts',
    'unregisterContentScripts',
    'updateContentScripts',
];

function registrationCalls(world) {
    return world.apiCalls.filter((one) => REPLY_REGISTRATION_APIS.includes(one.api));
}

function linuxDoTree() {
    const topic = node({
        tag: 'article',
        id: 'post_1',
        children: [
            node({ tag: 'a', cls: ['username'], text: '楼主' }),
            node({ tag: 'div', cls: ['cooked'], text: '首帖正文，不该冒充回复。' }),
        ],
    });
    const reply = node({
        tag: 'article',
        id: 'post_15',
        children: [
            node({ tag: 'a', cls: ['username'], text: '折页' }),
            node({ tag: 'div', cls: ['cooked'], text: REPLY_TEXT }),
        ],
    });
    const composer = node({ tag: 'textarea', text: '还没发出去的草稿。' });
    const frame = node({
        tag: 'nav',
        children: [node({ tag: 'a', href: '/latest', text: '最新' })],
    });
    const root = node({
        tag: 'div',
        id: 'main-outlet',
        children: [
            frame,
            node({
                tag: 'div',
                id: 'topic-title',
                children: [node({ tag: 'h1', text: '如何区分主题书签和回复书签' })],
            }),
            topic,
            reply,
            node({ tag: 'a', href: '/u/zheye', text: '签名链接' }),
            node({ tag: 'img', attrs: { src: 'https://linux.do/image.png' }, text: '' }),
            composer,
        ],
    });
    return { root, topic, reply, text: reply.querySelector('.cooked'), composer, frame };
}

function nodeSeekTree({ linkPage = '2', linkHost = 'www.nodeseek.com', withLink = true } = {}) {
    const floor = (number, author, text) =>
        node({
            tag: 'div',
            id: `floor-${number}`,
            cls: ['discussion-item'],
            children: [
                node({ tag: 'a', href: `https://www.nodeseek.com/space/${author}`, text: author }),
                withLink
                    ? node({
                          tag: 'a',
                          cls: ['floor-link-wrapper'],
                          href: `https://${linkHost}/post-42-${linkPage}#floor-${number}`,
                          text: '',
                      })
                    : node({ tag: 'span', text: '' }),
                node({ tag: 'div', cls: ['discussion-content'], text }),
            ],
        });
    const topicFloor = floor(1, 'alice', '首帖内容。');
    const replyFloor = floor(7, 'bob', '这一楼值得单独保存。');
    const root = node({
        tag: 'div',
        id: 'forum',
        children: [
            node({ tag: 'h1', text: '配置实践' }),
            topicFloor,
            node({ tag: 'a', href: '#floor-9', text: '跳到别的楼层' }),
            replyFloor,
        ],
    });
    return {
        root,
        topicFloor,
        replyFloor,
        text: replyFloor.querySelector('.discussion-content'),
    };
}

function v2exTree() {
    const topicCell = node({
        tag: 'div',
        cls: ['cell'],
        children: [node({ tag: 'div', cls: ['topic_content'], text: '主楼正文。' })],
    });
    const reply = node({
        tag: 'div',
        cls: ['cell'],
        id: 'r_58',
        attrs: { 'data-reply-id': '58' },
        children: [
            node({ tag: 'a', href: '/member/zheye', text: '折页' }),
            node({ tag: 'span', cls: ['no'], text: '4' }),
            node({ tag: 'div', cls: ['reply_content'], text: REPLY_TEXT }),
        ],
    });
    const root = node({
        tag: 'div',
        id: 'Main',
        children: [
            node({ tag: 'h1', text: '引用一条回复，到底该记楼号还是链接？' }),
            topicCell,
            reply,
        ],
    });
    return {
        root,
        topicCell,
        reply,
        text: reply.querySelector('.reply_content'),
        author: reply.querySelector('a[href^="/member/"]'),
    };
}

function xCard({ statusId, handle, text, author }) {
    return node({
        tag: 'article',
        attrs: { 'data-testid': 'tweet' },
        children: [
            node({ tag: 'div', attrs: { 'data-testid': 'User-Name' }, text: author }),
            node({
                tag: 'a',
                href: `https://x.com/${handle}/status/${statusId}`,
                children: [node({ tag: 'time', attrs: { datetime: '2026-12-01' }, text: '' })],
            }),
            node({ tag: 'div', attrs: { 'data-testid': 'tweetText' }, text }),
        ],
    });
}

function xTree({ nested = false } = {}) {
    const parent = xCard({
        statusId: '100',
        handle: 'zhiyu',
        text: '被回复的主帖内容。',
        author: '纸屿 @zhiyu',
    });
    const reply = xCard({
        statusId: '111',
        handle: 'zheye',
        text: REPLY_TEXT,
        author: '折页 @zheye',
    });
    if (nested) {
        const quote = xCard({
            statusId: '999',
            handle: 'other',
            text: '被引用的另一条。',
            author: '别人 @other',
        });
        reply.append(quote);
    }
    const root = node({
        tag: 'div',
        id: 'react-root',
        children: [parent, reply],
    });
    return { root, parent, reply, text: reply.querySelector('[data-testid="tweetText"]') };
}

async function armedSite(world, site, url, root, title = '') {
    world.grant(site);
    await world.boot();
    return world.openTab({ url, root, title });
}

/** A granted site taken back while its page stays open, so the next grant must re-arm for real. */
async function unarmedSiteTab(world, site, url) {
    const tree = linuxDoTree();
    world.grant(site);
    await world.boot();
    const doc = world.openTab({ url, root: tree.root }).doc;
    world.revoke(site);
    await world.quiesce();
    assert.equal(world.listenerCount(doc, 'contextmenu'), 0, 'the page was never unarmed');
    return doc;
}

describe('user right-clicks one whole reply without selecting text (DOM stand-in)', () => {
    it('user right-clicks a linux.do reply and saves that reply whole', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], SHAPE), {
            site_instance: 'linux.do',
            object_key: 'topic:1234',
            target_key: 'post:15/whole',
            title: '如何区分主题书签和回复书签',
            author: '折页',
            body: REPLY_TEXT,
            body_origin: '作者原文',
            coverage: 'full',
            open_url: 'https://linux.do/t/1234/15',
            open_precision: 'exact',
            selector_kind: 'post',
            selector_value: '15',
        });
        assert.match(world.titles.at(-1), /已保存/u);
    });

    it('user right-clicks a nodeseek floor and gets that floor own permalink', async () => {
        const world = createWorld();
        const tree = nodeSeekTree();
        await armedSite(world, 'nodeseek', 'https://www.nodeseek.com/post-42-2', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            pageUrl: 'https://www.nodeseek.com/post-42-2',
        });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], SHAPE), {
            site_instance: 'nodeseek.com',
            object_key: 'post:42',
            target_key: 'floor:floor-7/whole',
            title: '配置实践',
            author: 'bob',
            body: '这一楼值得单独保存。',
            body_origin: '作者原文',
            coverage: 'full',
            open_url: 'https://www.nodeseek.com/post-42-2#floor-7',
            open_precision: 'exact',
            selector_kind: 'floor',
            selector_value: 'floor-7',
        });
    });

    it('user right-clicks a v2ex reply and gets its server id, not the floor shown', async () => {
        const world = createWorld();
        const tree = v2exTree();
        await armedSite(world, 'v2ex', 'https://www.v2ex.com/t/1234', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], SHAPE), {
            site_instance: 'v2ex.com',
            object_key: 'topic:1234',
            target_key: 'reply:58/whole',
            title: '引用一条回复，到底该记楼号还是链接？',
            author: '折页',
            body: REPLY_TEXT,
            body_origin: '作者原文',
            coverage: 'full',
            open_url: 'https://www.v2ex.com/t/1234#r_58',
            open_precision: 'exact',
            selector_kind: 'reply',
            selector_value: '58',
        });
    });

    it('user saves a NodeSeek reply with a nested floor link and gets the author and exact floor', async () => {
        const world = createWorld();
        const root = node({
            cls: ['nsk-post'],
            children: [
                { tag: 'h1', text: '配置实践' },
                {
                    cls: ['content-item'],
                    id: '7',
                    attrs: { 'data-comment-id': '129' },
                    children: [
                        { tag: 'a', href: '/space/15' },
                        { tag: 'a', href: '/space/15', cls: ['author-name'], text: 'bob' },
                        {
                            cls: ['floor-link-wrapper'],
                            children: [
                                {
                                    tag: 'a',
                                    cls: ['floor-link'],
                                    href: 'https://www.nodeseek.com/post-42-2#7',
                                },
                            ],
                        },
                        { tag: 'article', cls: ['post-content'], text: REPLY_TEXT },
                    ],
                },
            ],
        });
        await armedSite(world, 'nodeseek', 'https://www.nodeseek.com/post-42-2', root);

        await world.rightClick(root.querySelector('.post-content'));
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'floor:7/whole');
        assert.equal(saved[0].open_url, 'https://www.nodeseek.com/post-42-2#7');
        assert.equal(saved[0].author, 'bob');
        assert.equal(saved[0].body, REPLY_TEXT);
    });

    it('user right-clicks one x reply and saves only the card under the pointer', async () => {
        const world = createWorld();
        const tree = xTree();
        await armedSite(world, 'x', 'https://x.com/zhiyu/status/100', tree.root, 'X');

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            pageUrl: 'https://x.com/zhiyu/status/100',
        });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], SHAPE), {
            site_instance: 'x.com',
            object_key: 'status:111',
            target_key: 'post/whole',
            title: '这条回复的完整内容。',
            author: '折页 @zheye',
            body: REPLY_TEXT,
            body_origin: '作者原文',
            coverage: 'full',
            open_url: 'https://x.com/zheye/status/111',
            open_precision: 'exact',
            selector_kind: 'post',
            selector_value: '111',
        });
    });

    it('user saves a reply with automatic capture off and the site excluded', async () => {
        const world = createWorld();
        world.store(CONFIG_KEY, {
            version: 1,
            enabled: false,
            excludedSites: ['linux.do'],
            autoSend: false,
        });
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1, 'the manual reply entry is not governed by the switch');
        assert.deepEqual(only(saved[0], ['object_key', 'target_key']), {
            object_key: 'topic:1234',
            target_key: 'post:15/whole',
        });
        assert.equal(world.storageReads, 0);
        assert.equal(world.storageWrites, 0);
        assert.equal(world.permissionRequests, 0);
    });

    it('user right-click alone reads no reply text and sends nothing to TouchAI', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        resetTextReads();

        world.dispatchContextMenu(world.current, tree.text);
        await world.tick();

        assert.deepEqual(textReads(), [], 'a right-click must not copy the reply yet');
        assert.equal(world.sends.length, 0);
        assert.equal(world.titles.length, 0);
    });

    it('user right-clicks before authorising is told to authorise, then retry', async () => {
        const world = createWorld();
        await world.boot();
        const tree = linuxDoTree();
        world.openTab({ url: 'https://linux.do/t/topic/1234', root: tree.root });

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /授权/u);
        assert.match(world.titles.at(-1), /重新右键/u);
        assert.equal(world.permissionRequests, 0, 'a reply click never opens a permission prompt');
    });

    it('user right-clicks an editor, link, image or frame saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        resetTextReads();

        for (const target of [
            tree.composer,
            tree.frame.children[0],
            tree.root.children[4],
            tree.root.children[5],
        ]) {
            await world.rightClick(target);
        }
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.deepEqual(textReads(), []);
        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-click forged by the page itself creates no reply target', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        world.dispatchContextMenu(world.current, tree.text, { trusted: false });
        await world.tick();
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicks a reply inside a child frame is refused instead of guessed', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);

        const saved = await world.clickMenu({ menuItemId: REPLY_MENU, frameId: 3 });

        assert.equal(saved.length, 0);
        assert.equal(world.titles.at(-1), 'TouchAI：请在这个页面本身右键这条回复');
        for (const registration of world.registrations.values()) {
            assert.equal(registration.allFrames, false);
        }
    });

    it('user with a leftover page selection gets no whole reply token', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        doc.selection = {
            isCollapsed: false,
            toString: () => '屏幕上还留着的一段。',
            anchorNode: { parentElement: tree.text },
            focusNode: { parentElement: tree.text },
        };

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user who selects text after the right-click cannot save a whole reply', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        const doc = world.current;
        doc.selection = {
            isCollapsed: false,
            toString: () => '后来选中的一段。',
            anchorNode: { parentElement: tree.text },
            focusNode: { parentElement: tree.text },
        };

        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            selectionText: '后来选中的一段。',
        });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /取消选中|重新右键/u);
    });

    it('user whose reply was replaced by another node with the same id saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        const fresh = node({
            tag: 'article',
            id: 'post_15',
            children: [
                node({ tag: 'a', cls: ['username'], text: '别人' }),
                node({ tag: 'div', cls: ['cooked'], text: '同样楼号的另一条回复。' }),
            ],
        });
        tree.reply.replaceWith(fresh);

        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user whose reply id changed in a virtual list saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        tree.reply.id = 'post_99';

        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicks a nodeseek floor with no own permalink saves nothing', async () => {
        const world = createWorld();
        const tree = nodeSeekTree({ withLink: false });
        await armedSite(world, 'nodeseek', 'https://www.nodeseek.com/post-42-2', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0, 'a full floor is never downgraded to a fake excerpt');
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicks a nodeseek floor linking elsewhere saves nothing', async () => {
        for (const variant of [{ linkPage: '11' }, { linkHost: 'evil.example' }]) {
            const world = createWorld();
            const tree = nodeSeekTree({ ...variant, linkPage: variant.linkPage ?? '2' });
            await armedSite(world, 'nodeseek', 'https://www.nodeseek.com/post-42-2', tree.root);
            resetTextReads();

            await world.rightClick(tree.text);
            const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

            assert.equal(saved.length, 0, `link to ${JSON.stringify(variant)} must not be trusted`);
            assert.deepEqual(textReads(), []);
        }
    });

    it('user right-clicks an x card holding a quoted post saves nothing', async () => {
        const world = createWorld();
        const tree = xTree({ nested: true });
        await armedSite(world, 'x', 'https://x.com/zhiyu/status/100', tree.root, 'X');

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicks on the x home feed is not offered a reply save', async () => {
        const world = createWorld();
        const tree = xTree();
        await armedSite(world, 'x', 'https://x.com/home', tree.root, 'X');
        resetTextReads();

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            pageUrl: 'https://x.com/home',
        });

        assert.deepEqual(textReads(), []);
        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键|不支持/u);
    });

    it('user right-clicks a reply with no text is told there is nothing to save', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        tree.reply.querySelector('.cooked').visible = '   ';
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /没有可保存的正文/u);
    });

    it('user right-clicks a reply over the body bound is refused, never cut down', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        tree.reply.querySelector('.cooked').visible = '长'.repeat(200_001);
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /太长/u);
    });

    it('user clicking the reply menu twice sends one capture only', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);

        const first = await world.clickMenu({ menuItemId: REPLY_MENU });
        const second = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(first.length, 1);
        assert.equal(second.length, 0);
        assert.equal(world.sends.length, 1);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicking a second reply saves the newer one only', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        const older = node({
            tag: 'article',
            id: 'post_12',
            children: [
                node({ tag: 'a', cls: ['username'], text: '更早' }),
                node({ tag: 'div', cls: ['cooked'], text: '更早的一条回复。' }),
            ],
        });
        tree.root.append(older);
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        await world.rightClick(older.querySelector('.cooked'));
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], ['object_key', 'target_key', 'body']), {
            object_key: 'topic:1234',
            target_key: 'post:15/whole',
            body: REPLY_TEXT,
        });
    });

    it('user reply target message carries no reply text at all', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        resetTextReads();

        await world.rightClick(tree.text);

        assert.ok(world.messages.length >= 1, 'the page must report a reply target');
        const wire = JSON.stringify(world.messages.map((entry) => entry.message));
        assert.doesNotMatch(wire, /这条回复的完整内容/u);
        assert.doesNotMatch(wire, /首帖正文/u);
        assert.deepEqual(textReads(), []);
    });

    it('user reply target reported by another sender is ignored', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const base = {
            id: world.extensionId,
            url: 'https://linux.do/t/topic/1234',
            documentId: world.current.documentId,
            frameId: 0,
            tab: { id: world.current.tabId },
        };
        const forged = {
            type: 'touchai-reply-target',
            token: 'forged',
            site: 'linuxdo',
            id: '15',
            url: 'https://linux.do/t/topic/1234',
        };

        for (const sender of [
            { ...base, id: 'other-extension' },
            { ...base, frameId: 2 },
            { ...base, documentId: '' },
            { ...base, url: 'https://evil.example/t/topic/1234' },
            { ...base, tab: undefined },
        ]) {
            world.deliver(forged, sender);
        }
        await world.tick();
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user reply target for a site the browser has not authorised is ignored', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;

        world.deliver(
            {
                type: 'touchai-reply-target',
                token: 'nodeseek-token',
                site: 'nodeseek',
                id: '7',
                url: 'https://www.nodeseek.com/post-42-2',
            },
            {
                id: world.extensionId,
                url: 'https://www.nodeseek.com/post-42-2',
                documentId: doc.documentId,
                frameId: 0,
                tab: { id: doc.tabId },
            }
        );
        await world.tick();

        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            pageUrl: 'https://www.nodeseek.com/post-42-2',
        });

        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
    });

    it('user reply menu is a page menu on only the four reply shapes', async () => {
        const world = createWorld();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', linuxDoTree().root);

        const item = world.menuItem(REPLY_MENU);

        assert.ok(item, 'the reply entry must be registered');
        assert.equal(item.title, '保存这条回复到 TouchAI');
        assert.deepEqual(item.contexts, ['page']);
        assert.deepEqual(
            [...item.documentUrlPatterns].sort(),
            [
                'https://linux.do/t/*',
                'https://www.nodeseek.com/post-*',
                'https://www.v2ex.com/t/*',
                'https://x.com/*/status/*',
            ].sort()
        );
        for (const registration of world.registrations.values()) {
            assert.ok(registration.js.includes('src/reply-target.js'));
            assert.ok(
                registration.matches.every((pattern) =>
                    Object.values(siteOrigins).includes(pattern)
                )
            );
        }
    });

    it('user taking another site away keeps this site reply entry armed', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);

        world.revoke('nodeseek');
        await world.tick(40);

        const doc = world.current;
        assert.equal(
            world.listenerCount(doc, 'contextmenu'),
            1,
            'the armed page keeps its listener'
        );
        assert.ok(
            world.tabMessages.some((one) => one.message.site === 'nodeseek'),
            'the teardown names the site it removed'
        );
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);

        // The site's own teardown does reach the page, and it unarms the entry there.
        world.notifyScript(doc, { type: 'touchai-reply-reset', site: 'linuxdo' });
        assert.equal(world.listenerCount(doc, 'contextmenu'), 0);
        assert.equal(doc.window.__touchaiReply, undefined);
    });

    it('user opening the reply menu without any right-click saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        resetTextReads();

        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.deepEqual(textReads(), []);
        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    for (const event of ['hashchange', 'pagehide', 'popstate']) {
        it(`user moving on via ${event} after the right-click cannot save it`, async () => {
            const world = createWorld();
            const tree = linuxDoTree();
            await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
            await world.rightClick(tree.text);

            world.fireWindow(world.current, event);
            await world.tick();
            const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

            assert.equal(saved.length, 0);
            assert.deepEqual(world.sends, []);
            assert.match(world.titles.at(-1), /重新右键/u);
        });
    }

    it('user page armed twice by the extension still holds one reply listener', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;

        world.injectFile(doc, 'src/reply-target.js');
        world.injectFile(doc, 'src/reply-target.js');
        await world.rightClick(tree.text);

        assert.equal(world.listenerCount(doc, 'contextmenu'), 1);
        assert.equal(world.messages.length, 1);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
    });

    it('user right-clicks an x card whose status link has no own time saves nothing', async () => {
        const world = createWorld();
        const card = node({
            tag: 'article',
            attrs: { 'data-testid': 'tweet' },
            children: [
                node({ tag: 'div', attrs: { 'data-testid': 'User-Name' }, text: '折页 @zheye' }),
                node({ tag: 'a', href: 'https://x.com/zheye/status/111', text: '这条' }),
                node({ tag: 'div', attrs: { 'data-testid': 'tweetText' }, text: REPLY_TEXT }),
            ],
        });
        await armedSite(
            world,
            'x',
            'https://x.com/zheye/status/111',
            node({ tag: 'div', id: 'react-root', children: [card] }),
            'X'
        );

        await world.rightClick(card.querySelector('[data-testid="tweetText"]'));
        const saved = await world.clickMenu({
            menuItemId: REPLY_MENU,
            pageUrl: 'https://x.com/zheye/status/111',
        });

        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
    });

    it('user granted no site gets no listener and no failed teardown report', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        const warnings = [];
        const warn = console.warn;
        console.warn = (...args) => warnings.push(args.join(' '));
        try {
            await world.boot();
            world.openTab({ url: 'https://linux.do/t/topic/1234', root: tree.root });
            await world.quiesce();
        } finally {
            console.warn = warn;
        }
        const doc = world.current;
        resetTextReads();

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(world.listenerCount(doc, 'contextmenu'), 0, 'a listener without a grant');
        assert.deepEqual(textReads(), []);
        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
        assert.deepEqual(
            warnings.filter((one) => /unarmed/u.test(one)),
            []
        );
        // A site with nothing registered is not a teardown, so no removal is ever asked for.
        assert.equal(
            world.apiCalls.filter((one) => one.api === 'unregisterContentScripts').length,
            0,
            'a removal for an id the browser never held'
        );
    });

    it('user granting one site arms only the tabs of that site', async () => {
        const world = createWorld();
        const a = linuxDoTree();
        const b = v2exTree();
        await world.boot();
        const docA = world.openTab({ url: 'https://linux.do/t/topic/1234', root: a.root }).doc;
        const docB = world.openTab({ url: 'https://www.v2ex.com/t/999', root: b.root }).doc;
        assert.equal(world.listenerCount(docA, 'contextmenu'), 0);
        assert.equal(world.listenerCount(docB, 'contextmenu'), 0);
        resetTextReads();

        world.grant('linuxdo');
        await world.quiesce();

        assert.equal(world.listenerCount(docA, 'contextmenu'), 1);
        assert.equal(world.listenerCount(docB, 'contextmenu'), 0);
        assert.equal(
            world.injections.filter((one) => one.files).some((one) => one.tabId === docB.tabId),
            false,
            'a reply script entered a tab the user never granted'
        );
        assert.deepEqual(textReads(), []);
    });

    it('user taking one of two granted sites away leaves the other armed', async () => {
        const world = createWorld();
        const a = linuxDoTree();
        const b = v2exTree();
        world.grant('linuxdo');
        world.grant('v2ex');
        await world.boot();
        const docA = world.openTab({ url: 'https://linux.do/t/topic/1234', root: a.root }).doc;
        const docB = world.openTab({ url: 'https://www.v2ex.com/t/1234', root: b.root }).doc;
        assert.equal(world.listenerCount(docA, 'contextmenu'), 1);
        assert.equal(world.listenerCount(docB, 'contextmenu'), 1);
        resetTextReads();

        world.revoke('linuxdo');
        await world.quiesce();

        assert.equal(world.listenerCount(docA, 'contextmenu'), 0, 'the taken site stayed armed');
        assert.equal(docA.window.__touchaiReply, undefined, 'the taken page kept its slot');
        assert.equal(world.listenerCount(docB, 'contextmenu'), 1, 'another site was torn down');
        assert.equal(world.registrations.has('touchai-reply-v2ex'), true);
        assert.equal(
            world.apiCalls.filter(
                (one) =>
                    one.api === 'unregisterContentScripts' &&
                    one.filter?.ids?.includes('touchai-reply-linuxdo') === false
            ).length,
            0,
            'a teardown reached past the site the user took back'
        );

        await world.rightClickIn(docB, b.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU, tabId: docB.tabId });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'reply:58/whole');
        assert.equal(world.sends.length, 1);
    });

    it('user tab that moved on before the tab answer lands gets no listener', async () => {
        const world = createWorld();
        const doc = await unarmedSiteTab(world, 'linuxdo', 'https://linux.do/t/topic/1234');
        const b = v2exTree();
        resetTextReads();
        world.hold('query');

        world.grant('linuxdo');
        await world.quiesce();
        assert.equal(world.pendingCount('query'), 1, 'the tab answer is open');

        // The user moves this very tab to a page a toolbar click alone lets the extension reach.
        const moved = world.navigateIn(doc, { url: 'https://www.v2ex.com/t/1234', root: b.root });
        world.grantTransient(moved);
        await world.release('query');
        await world.quiesce();

        assert.equal(world.listenerCount(moved, 'contextmenu'), 0, 'a left page was armed');
        assert.equal(moved.window.__touchaiReply, undefined);
        assert.equal(
            world.injections.some((one) => one.files && one.documentId === moved.documentId),
            false,
            'the reply script followed the user to a page never granted'
        );
        assert.deepEqual(world.bodyReads(), []);
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);
    });

    it('user document that changed before the reply script ran gets no listener', async () => {
        const world = createWorld();
        const doc = await unarmedSiteTab(world, 'linuxdo', 'https://linux.do/t/topic/1234');
        const b = v2exTree();
        resetTextReads();
        world.hold('file');

        world.grant('linuxdo');
        await world.quiesce();
        assert.equal(world.pendingCount('file'), 1, 'the reply script is on its way');

        const moved = world.navigateIn(doc, { url: 'https://www.v2ex.com/t/1234', root: b.root });
        world.grantTransient(moved);
        await assert.rejects(world.release('file'), /No matching document/);
        await world.quiesce();

        assert.equal(
            world.injections.some((one) => one.files && one.documentId === moved.documentId),
            false
        );
        assert.equal(world.listenerCount(moved, 'contextmenu'), 0);
        assert.equal(world.listenerCount(doc, 'contextmenu'), 0);
        assert.deepEqual(world.bodyReads(), []);
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);
    });

    it('user teardown naming no origin keeps the armed site armed', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;

        world.revoke('linuxdo', { misplaced: true });
        await world.quiesce();

        assert.equal(world.registrations.has('touchai-reply-linuxdo'), true);
        assert.equal(world.listenerCount(doc, 'contextmenu'), 1);
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
    });

    it('user revoking all websites removes reply listeners from every granted site', async () => {
        const world = createWorld();
        world.grantAllWebsites();
        await world.boot();
        const linux = linuxDoTree();
        const v2ex = v2exTree();
        const linuxDoc = world.openTab({
            url: 'https://linux.do/t/topic/1234',
            root: linux.root,
        }).doc;
        const v2exDoc = world.openTab({
            url: 'https://www.v2ex.com/t/1234',
            root: v2ex.root,
        }).doc;
        await world.tick(100);

        assert.equal(world.listenerCount(linuxDoc, 'contextmenu'), 1);
        assert.equal(world.listenerCount(v2exDoc, 'contextmenu'), 1);

        world.revokeAllWebsites();
        await world.tick(100);

        assert.equal(world.listenerCount(linuxDoc, 'contextmenu'), 0);
        assert.equal(world.listenerCount(v2exDoc, 'contextmenu'), 0);
        assert.equal(world.sends.length, 0);
    });

    it('user teardown whose unregister fails still takes the page entry away', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        world.failNext(
            'unregister',
            (filter) => filter?.ids?.[0] === 'touchai-reply-linuxdo',
            'the browser refused to drop the registration'
        );

        world.revoke('linuxdo');
        await world.quiesce();

        assert.equal(world.listenerCount(doc, 'contextmenu'), 0, 'the page was still told');
        assert.ok(world.tabMessages.some((one) => one.message.site === 'linuxdo'));
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
    });

    it('user teardown whose registration query fails still takes the page entry away', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        const warn = console.warn;
        const warnings = [];
        console.warn = (...args) => warnings.push(args.join(' '));
        world.failNext('list', () => true, 'the browser refused to list registrations');
        try {
            world.revoke('linuxdo');
            await world.quiesce();
        } finally {
            console.warn = warn;
        }

        assert.equal(world.listenerCount(doc, 'contextmenu'), 0, 'an unreadable list skipped it');
        assert.ok(world.tabMessages.some((one) => one.message.site === 'linuxdo'));
        assert.ok(
            warnings.some((one) => /unarmed/u.test(one)),
            'a failed query went unreported'
        );
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
    });

    it('the reply script copies no text and watches nothing on its own', () => {
        const script = fs.readFileSync(new URL('../src/reply-target.js', import.meta.url), 'utf8');
        const worker = fs.readFileSync(new URL('../background.js', import.meta.url), 'utf8');

        for (const forbidden of [
            'innerText',
            'textContent',
            'MutationObserver',
            'setInterval',
            'setTimeout',
            'fetch(',
            'XMLHttpRequest',
            'WebSocket',
            'document.querySelector',
        ]) {
            assert.equal(script.includes(forbidden), false, forbidden);
        }
        assert.equal((script.match(/addEventListener\('contextmenu'/gu) ?? []).length, 1);
        assert.equal(/permissions\.request/.test(script + worker), false, 'a permission prompt');
    });

    it('user reply entry still lives inside the permissions the manifest already asks for', () => {
        const manifest = JSON.parse(
            fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')
        );

        assert.deepEqual(manifest.permissions, [
            'activeTab',
            'scripting',
            'storage',
            'contextMenus',
            'nativeMessaging',
        ]);
        assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);
        assert.equal(manifest.content_scripts, undefined);
        for (const forbidden of ['tabs', 'webNavigation', 'webRequest']) {
            assert.equal(manifest.permissions.includes(forbidden), false, forbidden);
        }
    });
});

describe('user reply save cannot be revived by a late answer (DOM stand-in)', () => {
    it('user browser start updates the registration the worker left behind', async () => {
        const world = createWorld();
        world.grant('linuxdo');
        await world.boot();
        assert.equal(world.registrations.has('touchai-reply-linuxdo'), true);
        const registered = () =>
            world.apiCalls.filter((one) => one.api === 'registerContentScripts').length;
        const attempts = registered();

        await world.startBrowser();

        const updates = world.apiCalls.filter(
            (one) =>
                one.api === 'updateContentScripts' && one.list?.[0]?.id === 'touchai-reply-linuxdo'
        );
        // The duplicate id is refused by Chrome, so the retry names the id it already left.
        assert.ok(updates.length, 'a surviving id was never asked to change');
        assert.equal(world.registrations.size, 1, 'a second registration appeared');
        assert.equal(registered(), attempts + 1, 'the start was not a single retry');
        assert.equal(world.registrations.has('touchai-reply-linuxdo'), true);
    });

    it('user worker reload alone asks Chrome for nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        const before = registrationCalls(world).length;

        await world.restart();

        assert.equal(registrationCalls(world).length, before, 'a bare wake-up touched Chrome');
        assert.equal(world.listenerCount(doc, 'contextmenu'), 1, 'the page world survives');
        const lost = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(lost.length, 0);
        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user late registration answer cannot arm a site the user just took back', async () => {
        const world = createWorld();
        world.grant('linuxdo');
        world.hold('register');
        world.hold('unregister', 4);
        await world.boot();
        const tree = linuxDoTree();
        world.openTab({ url: 'https://linux.do/t/topic/1234', root: tree.root });
        resetTextReads();

        world.revoke('linuxdo');
        await world.tick();
        await world.release('register');
        while (world.pendingCount('unregister')) {
            await world.release('unregister');
        }
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.deepEqual(textReads(), []);
        assert.equal(saved.length, 0);
        assert.equal(world.sends.length, 0);
        // The late answer may not arm a site the user took back, not even by injecting once.
        assert.equal(world.injections.filter((one) => one.files).length, 0);
    });

    it('user slow teardown does not unload the site the user authorised again', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        world.hold('unregister');
        world.revoke('linuxdo');
        await world.quiesce();
        assert.equal(world.pendingCount('unregister'), 1, 'the revoked site teardown is waiting');
        world.grant('linuxdo');
        await world.tick();

        await world.release('unregister');
        await world.tick();
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.deepEqual(only(saved[0], ['target_key', 'body']), {
            target_key: 'post:15/whole',
            body: REPLY_TEXT,
        });
    });

    it('user taking permission back while the reply is read sends nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        world.hold('inject');
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.quiesce();

        world.revoke('linuxdo');
        await world.release('inject');
        await pending;

        assert.ok(world.bodyReads().length, 'the read never got that far');
        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /授权|重新右键/u);
    });

    it('user navigating while the reply is read sends nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        world.hold('inject');
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.quiesce();

        world.current.alive = false;
        world.tabsUpdated(world.current.tabId, {
            status: 'loading',
            url: 'https://linux.do/latest',
        });
        await assert.rejects(world.release('inject'), /No tab with id/);
        await pending;

        assert.equal(world.sends.length, 0);
        assert.deepEqual(world.bodyReads(), []);
    });

    it('user reply page entering the back-forward cache cannot revive the target', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        const doc = world.current;

        world.fireWindow(doc, 'pagehide');
        await world.tick();
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user right-clicking where the token was already spent saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        const doc = world.current;
        const messages = world.messages.slice();

        world.deliver(messages[0].message, messages[0].sender);
        await world.tick();
        const first = await world.clickMenu({ menuItemId: REPLY_MENU });
        const second = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(first.length, 1);
        assert.equal(second.length, 0);
        assert.equal(world.sends.length, 1);
    });

    it('user worker restart that lost the ticket asks for a fresh right-click', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        const doc = world.current;

        await world.restart();

        assert.equal(world.listenerCount(doc, 'contextmenu'), 1, 'the page entry survived');
        const lost = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(lost.length, 0);
        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);

        world.current = doc;
        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
    });

    it('user older right-click answer cannot replace the reply that gets saved', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        world.hold('contains', 2);

        await world.rightClick(tree.text);
        const newer = node({
            tag: 'article',
            id: 'post_16',
            children: [
                node({ tag: 'a', cls: ['username'], text: '后来' }),
                node({ tag: 'div', cls: ['cooked'], text: '更新的一条回复。' }),
            ],
        });
        tree.root.append(newer);
        await world.rightClick(newer.querySelector('.cooked'));
        assert.equal(world.pendingCount('contains'), 2, 'both answers are still open');

        // The newer reply is the one Chrome confirms first, which is the order that must win.
        await world.release('contains', 1, true);
        assert.equal(world.sends.length, 0, 'a reply saved without the user asking');
        await world.release('contains', 0, true);
        assert.equal(world.sends.length, 0, 'a reply saved without the user asking');
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'post:16/whole');
        assert.equal(world.sends.length, 1);
    });

    it('user permission answer from before a revocation cannot set a ticket', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        resetTextReads();
        world.hold('contains');

        await world.rightClick(tree.text);
        assert.equal(world.pendingCount('contains'), 1, 'the grant answer is open');
        world.revoke('linuxdo');
        await world.quiesce();
        world.grant('linuxdo');
        await world.quiesce();
        assert.equal(world.listenerCount(doc, 'contextmenu'), 1, 'the site never armed again');
        assert.equal(world.pendingCount('contains'), 1, 'the old answer was answered early');

        await world.release('contains', 0, true);
        const refused = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.deepEqual(world.bodyReads(), [], 'the page was read for a reply nobody re-asked');
        assert.deepEqual(textReads(), []);
        assert.equal(refused.length, 0, 'a stale answer made a ticket usable');
        assert.equal(world.sends.length, 0);

        await world.rightClick(tree.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.equal(saved[0].target_key, 'post:15/whole');
        assert.equal(world.sends.length, 1);
    });

    it('user moving to another topic before the answer lands saves nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        resetTextReads();
        world.hold('contains');

        await world.rightClick(tree.text);
        assert.equal(world.pendingCount('contains'), 1, 'the grant answer is open');
        const next = linuxDoTree();
        world.navigate({ url: 'https://linux.do/t/topic/1235', root: next.root });
        await world.quiesce();
        await world.release('contains', 0, true);
        await world.quiesce();

        assert.deepEqual(world.bodyReads(), [], 'the old reply page was read after it moved');
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);

        await world.rightClick(next.text);
        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1, 'a reply on the page the user reached is saveable');
        assert.equal(saved[0].object_key, 'topic:1235');
    });

    it('user closing the reply tab before the answer lands revives nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        resetTextReads();
        world.hold('contains');

        await world.rightClick(tree.text);
        assert.equal(world.pendingCount('contains'), 1, 'the grant answer is open');
        world.closeTab(doc.tabId);
        await world.quiesce();
        await world.release('contains', 0, true);
        await world.quiesce();

        assert.equal(doc.alive, false);
        assert.deepEqual(world.bodyReads(), [], 'a closed page was read');
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);
    });

    it('user menu click already running when the reply tab closes sends nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        const doc = world.current;
        await world.rightClick(tree.text);
        world.hold('inject');
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.quiesce();

        world.closeTab(doc.tabId);
        await assert.rejects(world.release('inject'), /No tab with id/);
        await pending;

        assert.deepEqual(world.bodyReads(), [], 'the reply body was read after the tab closed');
        assert.deepEqual(textReads(), []);
        assert.equal(world.sends.length, 0);
    });

    it('user grant answer shaped like {granted:true} authorises nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        const warn = console.warn;
        const warnings = [];
        console.warn = (...args) => warnings.push(args.join(' '));
        world.grant('linuxdo');
        world.hold('contains');
        try {
            await world.boot();
            await world.quiesce();
            assert.equal(world.pendingCount('contains'), 1, 'the arming sweep is waiting');
            world.openTab({ url: 'https://linux.do/t/topic/1234', root: tree.root });
            resetTextReads();

            await world.release('contains', 0, { granted: true });
            await world.quiesce();
            const doc = world.current;
            await world.rightClick(tree.text);
            const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

            assert.equal(world.listenerCount(doc, 'contextmenu'), 0, 'a wrong shape armed it');
            assert.equal(world.registrations.has('touchai-reply-linuxdo'), false);
            assert.deepEqual(world.bodyReads(), []);
            assert.deepEqual(textReads(), []);
            assert.equal(saved.length, 0);
            assert.equal(world.sends.length, 0);
            assert.deepEqual(
                warnings.filter((one) => /unarmed/u.test(one)),
                []
            );
        } finally {
            console.warn = warn;
        }
    });

    it('user final permission answer arriving after de-authorisation sends nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        // The first check answers, the read runs, and only the last check is left open here.
        world.skip('contains', 1);
        world.hold('contains', 1);
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.quiesce();

        assert.ok(world.bodyReads().length, 'the reply was never read');
        assert.equal(world.sends.length, 0);
        world.revoke('linuxdo');
        await world.quiesce();
        world.grant('linuxdo');
        await world.quiesce();
        await world.release('contains', 0, true);
        while (world.pendingCount('contains')) {
            await world.release('contains');
        }
        await pending;
        await world.quiesce();

        assert.equal(world.sends.length, 0, 'a held answer outranked the revocation');
        assert.match(world.titles.at(-1), /授权|重新右键/u);
    });

    it('user first permission answer held across a revocation reads nothing', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        world.hold('contains', 1);
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.quiesce();

        world.revoke('linuxdo');
        await world.quiesce();
        await world.release('contains', 0, true);
        while (world.pendingCount('contains')) {
            await world.release('contains');
        }
        await pending;
        await world.quiesce();

        assert.deepEqual(world.bodyReads(), [], 'the page was still read');
        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /授权|重新右键/u);
    });

    it('user reply that moved on while it was read cannot send the old text', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        await world.rightClick(tree.text);
        world.hold('inject');
        const pending = world.clickMenu({ menuItemId: REPLY_MENU });
        await world.tick();

        const newer = node({
            tag: 'article',
            id: 'post_16',
            children: [
                node({ tag: 'a', cls: ['username'], text: '后来' }),
                node({ tag: 'div', cls: ['cooked'], text: '更新的一条回复。' }),
            ],
        });
        tree.root.append(newer);
        await world.rightClick(newer.querySelector('.cooked'));
        await world.release('inject');
        await pending;

        assert.equal(world.sends.length, 0);
        assert.match(world.titles.at(-1), /重新右键/u);
    });

    it('user desktop rejection of a reply is shown as the desktop said, not as saved', async () => {
        const world = createWorld();
        const tree = linuxDoTree();
        await armedSite(world, 'linuxdo', 'https://linux.do/t/topic/1234', tree.root);
        world.answer((envelope) => ({ v: 1, id: envelope.id, ok: false, error: 'capture-failed' }));
        await world.rightClick(tree.text);

        const saved = await world.clickMenu({ menuItemId: REPLY_MENU });

        assert.equal(saved.length, 1);
        assert.doesNotMatch(world.titles.at(-1), /已保存/u);
    });
});
