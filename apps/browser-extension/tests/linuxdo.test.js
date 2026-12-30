import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { captureLinuxDo, locateLinuxDo } from '../src/linuxdo.js';

describe('user saves a LINUX DO topic or one of its replies', () => {
    it('user gets the topic identity from the topic id and not the slug', () => {
        const located = locateLinuxDo('https://linux.do/t/some-slug/1234', null);

        assert.deepEqual(
            {
                object_key: located.object_key,
                target_key: located.target_key,
                open_url: located.open_url,
                open_precision: located.open_precision,
            },
            {
                object_key: 'topic:1234',
                target_key: 'topic/whole',
                open_url: 'https://linux.do/t/1234',
                open_precision: 'exact',
            }
        );
    });

    it('user gets a reply identity from the server post number', () => {
        const located = locateLinuxDo('https://linux.do/t/some-slug/1234/12', null);

        assert.equal(located.target_key, 'post:12/whole');
        assert.equal(located.open_url, 'https://linux.do/t/1234/12');
        assert.equal(located.post_number, 12);
    });

    it('user reopens the saved topic link and keeps the same topic identity', () => {
        const original = locateLinuxDo('https://linux.do/t/some-slug/1234');

        assert.deepEqual(locateLinuxDo(original.open_url), original);
    });

    it('user reopens the saved reply link and keeps the same topic and reply identity', () => {
        const original = locateLinuxDo('https://linux.do/t/some-slug/1234/12');

        assert.deepEqual(locateLinuxDo(original.open_url), original);
        assert.deepEqual(locateLinuxDo(`${original.open_url}/?track=qa#reply`), original);
    });

    it('user cannot save a lookalike host or an invalid reply number', () => {
        for (const url of [
            'https://linux.do.example/t/topic/1234',
            'https://linux.do/t/topic/1234/9007199254740992',
            'https://linux.do/t/1234/12/extra',
        ]) {
            assert.equal(locateLinuxDo(url), null);
        }
    });

    it('user saving selected text gets an excerpt, not the whole post', () => {
        const capture = captureLinuxDo(
            {
                url: 'https://linux.do/t/some-slug/1234/12',
                title: '如何区分主题书签和回复书签',
                body: '整楼的原文，不应该被选中文字替代后还标成全文。',
                author: '林川',
                focusedPostNumber: 12,
                selectionText: '只改提醒时间，并不意味着又收藏了一条新回复。',
            },
            '只改提醒时间，并不意味着又收藏了一条新回复。'
        );

        assert.equal(capture.coverage, 'excerpt');
        assert.equal(capture.selector_kind, 'quote');
        assert.equal(capture.selector_value, '只改提醒时间，并不意味着又收藏了一条新回复。');
        assert.equal(capture.body, '只改提醒时间，并不意味着又收藏了一条新回复。');
        assert.equal(capture.author, '林川');
    });

    it('user selecting a different floor on the topic page gets that floor, not post 1', () => {
        const capture = captureLinuxDo(
            {
                url: 'https://linux.do/t/some-slug/1234',
                title: '如何区分主题书签和回复书签',
                body: '首帖正文',
                author: '楼主',
                focusedPostNumber: null,
                selectedPostNumber: 15,
                selectionText: '我想保留这一条补充。',
            },
            '我想保留这一条补充。'
        );

        assert.equal(capture.target_key, 'post:15/whole');
        assert.equal(capture.open_url, 'https://linux.do/t/1234/15');
        assert.equal(capture.coverage, 'excerpt');
    });

    it('user selecting text without a floor anchor gets an explicit topic excerpt', () => {
        const capture = captureLinuxDo(
            {
                url: 'https://linux.do/t/some-slug/1234',
                title: '主题',
                body: '首帖正文',
                author: '楼主',
                focusedPostNumber: null,
                selectedPostNumber: null,
                selectionText: '没有楼层锚点的选段。',
            },
            '没有楼层锚点的选段。'
        );

        assert.match(capture.target_key, /^excerpt:[0-9a-f]{8}\/whole$/u);
        assert.equal(capture.open_url, 'https://linux.do/t/1234');
        assert.equal(capture.open_precision, 'parent');
    });

    it('user is refused when the page has no visible post body', () => {
        assert.throws(
            () =>
                captureLinuxDo(
                    {
                        url: 'https://linux.do/t/some-slug/1234',
                        title: '只有标题',
                        body: '',
                        author: null,
                        focusedPostNumber: null,
                    },
                    '',
                    { intent: 'parent' }
                ),
            /missing-body/u
        );
    });

    it('user is refused on an unsupported page', () => {
        assert.equal(locateLinuxDo('https://linux.do/u/someone', null), null);
        assert.throws(
            () =>
                captureLinuxDo({
                    url: 'https://linux.do/u/someone',
                    title: '用户页',
                    body: '正文',
                }),
            /unsupported-page/u
        );
    });
});
