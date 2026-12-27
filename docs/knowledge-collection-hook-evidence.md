# 收藏 hook 验证记录：只观察浏览器可见 UI

配套[产品设计](knowledge-collection-design.md)。离线实验验证浏览器能否关联用户手动点击站内收藏后的页面回执；实站记录逐站核对该次动作的回执是否足以启用联动。

## 2026-12-16 验证进展

| 平台 | 本轮实站观察 | 仍需核对 |
|---|---|---|
| LINUX DO | 匿名浏览可看到主题和楼层结构。固定提交的 Discourse 桌面端在创建请求尚未完成时可以渲染 `.bookmark-menu__title` 的成功文案，移动端等创建完成才显示的 toast 属于全局通知。 | 在登录态由用户手动点击同一主题或楼层的站内书签，核对可归属的成功回执，并分别覆盖保存前取消和保存后关闭提醒菜单。[站点条款](https://linux.do/tos) · [上游组件](https://github.com/discourse/discourse/blob/ac77474119d494def39d3f7d24487d1cddfbac04/frontend/discourse/app/components/bookmark-menu.gjs) |
| NodeSeek | 匿名详情页展示「收藏」入口和楼层自己的永久链接。回复由 `.content-item[data-comment-id]` 标识，楼层链接位于 `.floor-link-wrapper a.floor-link`。待验证路径仅从用户手动点击详情页的「收藏」开始。 | 在登录态由用户点击一次收藏，核对新增、取消和失败反馈，以及详情页或本人收藏列表中的对象身份。不会读取既有收藏列表来补录历史条目。[公开详情](https://www.nodeseek.com/post-1-1) |
| V2EX | 本轮访问公开主题时遇到浏览器挑战。 | 登录态下确认收藏发生在同页更新还是整页返回，以及成功状态与主题的对应关系。 |
| X | 本轮访问帖子时遇到登录提示。 | 登录态下核对书签反馈与被操作卡片自身的 status ID 是否绑定。 |
| YouTube | 匿名样本能打开播放器。 | 登录态下核对添加至「稍后观看」的确认、移除与其他播放列表的区别，以及所操作视频的身份。 |

从仓库根目录运行最新的同页回执夹具，需要已安装的 Chrome、Edge 和仓库依赖。

```bash
node --test apps/desktop/tests/browser-extension/native-bookmark-confirmation.browser.js
```

Chrome `159.0.8154.58` 和 Edge `159.0.4402.55` 各通过 **12/12**。Playwright 在离线上下文内拦截 `.invalid` 夹具导航并直接返回本地 HTML。真实鼠标和 Enter 产生的收藏动作只有在同对象出现新的可见回执后确认一次。提前显示的成功标题、单独变色、旧提示、全局或其他对象通知、隐藏通知、取消、卡片替换、再利用、整页导航、同页路由跳转和脚本点击均无法单独确认。夹具使用自写的 `data-*` 字段以及 CDP 回执绑定。[测试脚本](../apps/desktop/tests/browser-extension/native-bookmark-confirmation.browser.js)

同轮独立原生宿主通过 19 项单元测试及 6 项 Windows 命名管道集成测试，覆盖同一会话两次保存、请求关联、配对失败和回执超时。[原生宿主测试](../apps/desktop/native-host/tests/knowledge_native_host.rs)

Chrome `159.0.8154.58` 和 Edge `159.0.4402.55` 还各完成一次产品扩展到真实 Tauri 桌面程序和隔离 SQLite 文件的端到端验证。桌面程序验证打包宿主后注册当前用户的 Chrome/Edge 原生消息入口；浏览器打开本地合成 V2EX 页面并执行工具栏收藏，数据库新增了与主题键、标题、正文和原始 URL 匹配的一条记录。再次收藏保持相同记录 ID 且没有重复行。关闭桌面程序后，Chrome 显示“TouchAI 未运行”，数据库内容保持不变。临时注册表入口已清理，测试未使用真实网站登录态、账户内容或站点网络请求。

这项验证确认了浏览器、Native Messaging、桌面回执和 SQLite 保存链路，不确认任何站点原生收藏动作与 TouchAI 记录之间的用户触发联动。五站的登录态实测仍待完成，当前逐站联动门均关闭。[联动状态](../apps/browser-extension/src/auto-gate.js)

## 2026-12-27 Chrome 登录态续测

| 平台 | 实站结果 | 当前门控 |
|---|---|---|
| X | 此前在已登录 Chrome 中，对同一条公开 status 从未收藏切换为已收藏。扩展将动作绑定到被操作卡片自身的 status ID，并在原生消息宿主的隔离数据库中保存一条记录。之后撤销了站内测试书签，站内状态复核为未收藏。当前原生宿主数据库仍有一条 `x.com` 记录。 | 已验证并开放。 |
| YouTube | 本轮打开「保存到播放列表」后，当前视频的 `Watch later, Private, Selected` 已处于选中状态，属于预存收藏。没有点击切换或移除，也没有产生新的 TouchAI 记录。不能把已有状态当作本轮用户动作。 | 关闭。 |
| NodeSeek | 当前 Chrome 主页显示「你好啊，陌生人!」以及「登录」「注册」入口；公开主题也显示登录入口。 | 关闭。 |
| V2EX | 当前 Chrome 首页与公开主题 `/t/1` 都显示「登录」「注册」。 | 关闭。 |

当前只开放 `linux.do` 和 `x.com`。YouTube、NodeSeek、V2EX 保持关闭，直到各自真实登录态的一次用户收藏、对象身份、成功回执和本地记录逐站核对。Chrome 扩展详情页确认加载来源为当前工作树，站点权限为「在所有网站上允许」；本轮重载了扩展以载入代码改动，Service Worker 随后显示有效，浏览器权限没有变化。当前测试数据库只确认了 X 记录；没有把合成页面、预存收藏或未登录页面记作实站成功。

## 证据与候选观察点

| 平台 | 本次读到的证据 | 适配器可以试什么；什么不能当作结论 |
|---|---|---|
| NodeSeek | [NodeSeek 收藏文章搜索 v1.0.0 的公开源码](https://greasyfork.org/zh-CN/scripts/590074/code)中 `currentPageItems()` 读取 `.discussion-wrapper .discussion-item` 的可见标题与 `href`，页面为个人空间 `#/collections`；[Nodeseek Pro 的公开源码](https://greasyfork.org/zh-CN/scripts/567109/code)含 `/post-${id}-1` 和 `.floor-link-wrapper`。只静态核对 DOM 部分，没有运行第三方脚本。直接访问[公开主题入口](https://www.nodeseek.com/post-1-1)返回 403，未绕过。 | 可定位 `post-<主题ID>-<页码>`；主题去重，页/楼作为定位。**收藏列表行有社区证据，详情页成功控件未证实**。优先验证用户点击详情页收藏后的对象身份和新增回执；缺即时回执时，只能核对该次待确认主题是否出现在同一用户自然打开的当前收藏页。不知道是不是本次新增或不是同一对象，就不录入。不遍历空间、不翻页、不照搬脚本的「搜索全部」路径。 |
| V2EX | [公开主题 `/t/1`](https://www.v2ex.com/t/1) 的匿名 HTML 返回 200：`link[rel=canonical]` 为 `/t/1`，正文 `.topic_content`，回复 `id="r_5" data-reply-id="5"` 对应展示楼号 **4**。该样本未给登录态「加入收藏 → 取消收藏」的完整交互。 | 以 `/t/<ID>` 为主题键，回复优先用当前可见的实际链接或稳定 `r_<replyId>`，保留分页上下文；不要用显示楼号冒充回复 ID。候选：在**主题**操作区识别新增意图，用户动作后若发生同标签页整页跳转，在返回的同一主题核对已收藏/可取消状态；若是局部刷新则走 DOM 回执。两种生命周期都需登录实测，不能推定 V2EX 一定使用某一种。不会跟随或复制带临时动作参数的链接。 |
| LINUX DO | Discourse 固定提交的[系统测试](https://github.com/discourse/discourse/blob/ac77474119d494def39d3f7d24487d1cddfbac04/spec/system/bookmarks_spec.rb)、[主题页对象](https://github.com/discourse/discourse/blob/ac77474119d494def39d3f7d24487d1cddfbac04/spec/system/page_objects/pages/topic.rb)分别验证了新增成功文案、具体帖内 `.bookmark.bookmarked`、主题菜单 `.bookmark-menu-trigger.bookmarked`。历史调研中 [LINUX DO 规则页](https://linux.do/guidelines)返回 403；这是上游测试，不是部署站测试。 | 在部分版本，点击已创建书签，随后弹出提醒菜单；关掉**已创建后的**提醒框不应撤销 TouchAI 收藏。另一些交互可能在保存前取消：没有成功状态就不入库。先用同一主题/楼层的可见 permalink 绑定对象；主题页脚列出已有楼层书签、修改提醒、键盘打开弹框都不等于新建。 |
| X | 已发布的浏览器扩展 [Control Panel for Twitter 源码](https://github.com/insin/control-panel-for-twitter/blob/master/script.js)引用 `data-testid="tweet"` 和 `bookmark` / `removeBookmark` 控件。它证明这些标记曾被扩展使用，**不证明变色发生在服务端提交之后**。[X 服务条款](https://x.com/en/tos)与站方授权另行审查。 | 对真实书签动作，用被操作卡片**自身**的时间/永久链接绑定 status ID，而非信息流 URL 或被引用帖 ID。控件转换仅作候选，另需绑定对象的可靠成功呈现；不能据无归属 toast、一个 CSS 类或固定延时判成功。文章/媒体只读用户已打开、允许处理的可见部分。 |
| YouTube | [桌面端「稍后观看」说明](https://support.google.com/youtube/answer/56101?hl=en&co=GENIE.Platform%3DDesktop)列出普通视频、Shorts、列表缩略图的不同入口；[带开始时间分享](https://support.google.com/youtube/answer/57741?hl=zh-Hans)确认用户可产生时间链接。两者都不是稳定的 DOM 事件合同。 | 工具栏用 `activeTab` 显式保存视频或当前时刻。首次开启五站联动时列明：YouTube 只认新增至「稍后观看」，无需另开本站。始终要求同一视频、此前未选、页面有可靠的成功反馈。仅打开 Save 对话框、已选列表、其他播放列表、点赞或「加入队列」均不算。不能唯一定位视频时只提供手动保存；不读播放器私有对象、媒体流或字幕请求。 |

**证据等级**：V2EX 匿名页面是实站结构证据；NodeSeek 与 X 的第三方扩展、Discourse 的上游测试是候选线索；YouTube 帮助说明用户动作。它们无一等于五站登录态成功/失败均已验收。部分 DOM/CSS 会变，不能把此表当成永久选择器清单。

## 在两个真实浏览器内验证最小机制

**方法**：Playwright Core 1.58.2 驱动本机安装的 Chrome 与 Edge，新建离线上下文，用 `setContent` 注入自写页面。被动监听器通过 Chromium 的 isolated world 运行，页面自己负责改变按钮/插入状态消息；Playwright 只提供夹具鼠标或键盘动作。没有打开真实站点、加载真实账号、调用站点 API、安装产品扩展或测试 Native Messaging。`data-*` 是**测试用回执**，不是任一网站实际提供的字段。

这段可复现程序借助 `PW_MODULE` 指向本地 Playwright Core 的 `index.mjs` 文件 URL（不设则使用已安装的 `playwright-core`），`BROWSER_CHANNEL` 取 `chrome` 或 `msedge`。在 Node 的模块模式下运行下面的「同页回执」代码块。每例重建页面；将实际投递的对象和预期作精确比较，同时核对原站模拟按钮仍收到正常动作、页面无 HTTP(S) 请求。

```javascript
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PW_MODULE || 'playwright-core');
const channel = process.env.BROWSER_CHANNEL || 'chrome';
const browser = await chromium.launch({ channel, headless: true });
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const network = [];
  context.on('request', r => { if (/^https?:/.test(r.url())) network.push(r.url()); });
  const cases = [
    ['click', ['A']], ['keyboard', ['A']], ['duplicate', ['A']],
    ['initial', []], ['cancel', []], ['optimistic', []], ['rollback', []],
    ['foreign', []], ['recycled', []], ['remove', []], ['synthetic', []],
    ['unrelated', []], ['stale', []]
  ];
  for (const [mode, expected] of cases) {
    const page = await context.newPage();
    const on = mode === 'initial' || mode === 'remove';
    await page.setContent(`<article data-key="A"><button id="save" aria-pressed="${on}">Bookmark</button><button id="like">Like</button></article><section id="notices"></section>`);
    await page.evaluate(mode => {
      globalThis.did = 0;
      const card = document.querySelector('article'), save = document.querySelector('#save');
      const receipt = key => {
        const node = document.createElement('output');
        node.setAttribute('role', 'status'); node.dataset.for = key; node.textContent = 'Added';
        document.querySelector('#notices').append(node);
      };
      if (mode === 'stale' || mode === 'initial') receipt('A');
      document.addEventListener('click', e => {
        globalThis.did++;
        if (mode === 'cancel') return;
        if (mode === 'remove') { save.setAttribute('aria-pressed', 'false'); return; }
        save.setAttribute('aria-pressed', 'true');
        if (mode === 'optimistic' || mode === 'stale') return;
        if (mode === 'rollback') { save.setAttribute('aria-pressed', 'false'); return; }
        if (mode === 'recycled') card.dataset.key = 'B';
        receipt(mode === 'foreign' ? 'B' : card.dataset.key);
        if (mode === 'duplicate') receipt(card.dataset.key);
      });
    }, mode);
    const cdp = await context.newCDPSession(page);
    const {frameTree} = await cdp.send('Page.getFrameTree');
    const {executionContextId: contextId} = await cdp.send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id, worldName: 'touchai-dom-fixture'
    });
    function observe() {
      let pending = null;
      globalThis.delivered = [];
      document.addEventListener('click', e => {
        const button = e.target.closest('button#save');
        if (!e.isTrusted || !button || button.getAttribute('aria-pressed') !== 'false') return;
        const card = button.closest('[data-key]');
        pending = { key: card.dataset.key, card, button };
      }, { capture: true, passive: true });
      new MutationObserver(records => {
        const p = pending;
        if (!p || !p.card.isConnected || p.card.dataset.key !== p.key ||
            p.button.getAttribute('aria-pressed') !== 'true') return;
        const nodes = records.flatMap(r => [...r.addedNodes]);
        if (!nodes.some(n => n.nodeType === 1 && n.matches('[role=status]') &&
            n.dataset.for === p.key && n.textContent === 'Added')) return;
        globalThis.delivered.push(p.key); pending = null;
      }).observe(document.querySelector('#notices'), { childList: true });
    }
    const install = await cdp.send('Runtime.evaluate', {contextId, expression:`(${observe})()`});
    assert.equal(install.exceptionDetails, undefined);
    const button = page.locator(mode === 'unrelated' ? '#like' : '#save');
    if (mode === 'keyboard') await button.press('Enter');
    else if (mode === 'synthetic') await button.evaluate(b => b.click());
    else if (mode !== 'initial') await button.click();
    await page.evaluate(() => new Promise(r => setTimeout(r, 0)));
    const result = await cdp.send('Runtime.evaluate', {contextId, expression:'delivered', returnByValue:true});
    assert.deepEqual(result.result.value, expected, mode);
    assert.equal(await page.evaluate(() => globalThis.did), mode === 'initial' ? 0 : 1, mode);
    await page.close();
  }
  assert.equal(network.length, 0);
  console.log(channel, browser.version(), `${cases.length}/${cases.length} cases; 0 HTTP(S) page requests`);
} finally { await browser.close(); }
```

**结果（2026-11-28）**：Chrome `158.0.8127.88` 和 Edge `158.0.4370.45` 各通过 **13/13**，各自测试页面的 HTTP(S) 请求为 **0**。真实鼠标、Enter、重复回执三项各只入一条；初始已亮、取消、仅乐观变色、回滚、其他对象回执、DOM 行改绑、移除书签、脚本模拟点击、无关按钮和旧提示十项均为零。测试只验证通用观察器，不验证五站已上线，也不把页面 UI 回执宣称为可读取的服务端提交凭据。

## 整页跳转及延迟确认：单独的浏览器验证

这是对 V2EX 候选整页返回、NodeSeek 候选「在自己的收藏页确认」的**协议测试**，不是两个网站的登录态测试。两个 `.invalid` 域名的所有 HTML 导航均由测试进程在本机直接返回；不访问外站、没有平台接口。用新的真实文档和标签页测试关联信息。`fixtureMailbox` 代替 MV3 后台，合成账户连续性/公开资格标记由夹具提供；不能据此推断真实站点一定提供这些标记。生产端识别不了时必须拒绝。

```javascript
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PW_MODULE || 'playwright-core');
const channel = process.env.BROWSER_CHANNEL || 'chrome';
const browser = await chromium.launch({channel, headless:true});
const site = 'https://fixture.invalid';
const cases = [
  ['same-topic',1], ['own-list-row',1], ['different-topic',0],
  ['foreign-origin',0], ['other-tab',0], ['changed-account',0],
  ['expired',0], ['still-unsaved',0], ['foreign-list',0], ['old-bookmark',0]
];
try {
  for (const [mode,want] of cases) {
    const ctx = await browser.newContext({ serviceWorkers:'block' });
    const pending = new Map(); let saves=0, unexpectedRequests=0;
    await ctx.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (!['fixture.invalid','other.invalid'].includes(url.host) || !route.request().isNavigationRequest()) {
        unexpectedRequests++; await route.abort(); return;
      }
      const key = url.pathname === '/t/99' ? '99' : '41';
      const list = url.pathname === '/collections';
      const initial = url.searchParams.has('initial');
      const after = `${mode==='foreign-origin'?'https://other.invalid':site}/${mode.includes('list')?'collections':mode==='different-topic'?'t/99':'t/41'}?after`;
      const state = initial || mode==='still-unsaved' ? 'new' : 'saved';
      const acct = !initial && mode==='changed-account' ? 'B' : 'A';
      const owner = mode==='foreign-list' ? 'B' : acct;
      await route.fulfill({ contentType:'text/html; charset=utf-8', body:`<main data-key="${key}" data-state="${state}" data-account="${acct}" data-owner="${owner}" data-view="${list?'list':'topic'}"><a id="add" href="${after}">加入收藏</a></main>` });
    });
    await ctx.exposeBinding('fixtureMailbox', ({page,frame}, intent) => {
      assert.equal(frame,page.mainFrame());
      const origin = new URL(frame.url()).origin;
      if (intent.kind==='before') {
        if (origin===site && intent.state==='new') pending.set(page,{...intent,origin,until:Date.now()+(mode==='expired'?-1:20000)});
        return;
      }
      const p=pending.get(page);
      if (!p) return;
      pending.delete(page);
      if (Date.now()<=p.until && p.origin===origin && p.doc!==intent.doc &&
          p.key===intent.key && p.account===intent.account && intent.state==='saved' &&
          (intent.view==='topic'||(intent.view==='list'&&intent.owner===p.account))) saves++;
    });
    await ctx.addInitScript(() => {
      const doc=crypto.randomUUID();
      document.addEventListener('click', e=>{
        if (e.isTrusted && e.target.closest('#add')) void globalThis.fixtureMailbox({kind:'before',doc,...document.querySelector('main').dataset});
      },{capture:true,passive:true});
      document.addEventListener('DOMContentLoaded',()=>{
        if (new URL(location.href).searchParams.has('after')) globalThis.done=globalThis.fixtureMailbox({kind:'after',doc,...document.querySelector('main').dataset});
      });
    });
    const p=await ctx.newPage(); await p.goto(`${site}/t/41?initial`);
    let dest=p;
    if (mode==='old-bookmark') await p.goto(`${site}/t/41?after`);
    else if (mode==='other-tab') {
      await p.locator('#add').evaluate(a=>a.target='_blank');
      const [popup]=await Promise.all([p.waitForEvent('popup'),p.locator('#add').click()]); dest=popup;
    } else await p.locator('#add').click();
    await dest.waitForURL('**/*?after'); await dest.waitForLoadState('load');
    await dest.evaluate(()=>globalThis.done);
    assert.equal(saves,want,mode); assert.equal(unexpectedRequests,0,mode);
    await ctx.close();
  }
  console.log(channel,browser.version(),`${cases.length}/${cases.length} navigation cases, local fixture only`);
} finally { await browser.close(); }
```

**结果（同日）**：Chrome `158.0.8127.88`、Edge `158.0.4370.45` 各 **10/10**。只有同主题返回、本人列表中目标行两项各确认一次；其他主题、异源、换标签、变更账号、超期、仍未收藏、别人的列表、无先前意图都不投递。测试页面的文档导航全部由本地夹具提供，无外部平台调用。两组共 23 个不同用例，每个浏览器各跑了一遍。

**夹具之外的发布证据**：本实验没有模拟所有站点，更不能证明某站会先发不可归属 toast 再回滚时仍能获知最终结果。必须经允许在真实站点记录「动作前后可见状态、同一对象的定位、异常时回退」的脱敏 DOM 差异；不得记录网络包、Cookie、完整账号页面。必要时用用户随后**正常打开**的详情或收藏页复核待确认项；做不到则只放行工具栏手动路径。生产扩展实际的跨文档回执、浏览器权限撤销、扩展后台重启、账号切换和桌面回执丢失仍须集成测试，不能由离线用例代替。
