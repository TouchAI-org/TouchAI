import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    FONT_EXPECTED_SHA256,
    resolveVerifiedFontFile,
    sha256OfFile,
} from '../../e2e-tests/e2e-font.js';
import { createSearchWindowHeightPlugins } from './searchWindowHeight.vite.mjs';

// The iframe is the native host. IPC, placement, and native clipping are simulated.
const root = fileURLToPath(new URL('../..', import.meta.url))
    .replaceAll('\\', '/')
    .replace(/\/$/, '');
const output = process.env.TOUCHAI_LAYOUT_OUTPUT;
assert.ok(output, 'Set TOUCHAI_LAYOUT_OUTPUT to an external scratch directory');
await mkdir(output, { recursive: true });
const require = createRequire(`${root}/package.json`);
const { build } = await import(pathToFileURL(require.resolve('vite')).href);
const { chromium } = require('@playwright/test');
const boundary = `
const host=window.frameElement;
let state={defaults:{width:750,height:60},currentWidth:Number(host.dataset.panelWidth),currentHeight:400,heightMode:'auto',monitorHost:true};
let origin={x:0,y:0}, saved=null, moved=()=>{}, resized=()=>{};
const scale=window.devicePixelRatio;
const noop=async()=>{};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const frame=()=>({x:origin.x,y:origin.y,width:host.clientWidth,height:host.clientHeight});
Object.defineProperties(window,{screenX:{get:()=>origin.x},screenY:{get:()=>origin.y}});
const place=async rect=>{
 // The Tauri move notification can arrive before WebView's new viewport.
 moved({payload:{x:rect.x*scale,y:rect.y*scale}});resized();
 await delay(48);
 origin={x:rect.x,y:rect.y};
 Object.assign(host.style,{left:rect.x+'px',top:rect.y+'px',width:rect.width+'px',height:rect.height+'px'});
 window.dispatchEvent(new Event('resize'));
};
export const useSearchWindowApi=()=>({
 outerPosition:async()=>({x:origin.x*scale,y:origin.y*scale}),
 currentMonitor:async()=>({workArea:{position:{x:0,y:0},size:{width:1600*scale,height:1000*scale}},scaleFactor:scale}),
 onMoved:async cb=>{moved=cb;return()=>{}},onResized:async cb=>{resized=cb;return()=>{}},onScaleChanged:async()=>()=>{},
 isMaximized:async()=>false,isVisible:async()=>true,maximize:noop,unmaximize:noop,
 getSearchWindowState:async()=>state,setSearchWindowDefaults:noop,setSearchWindowMinSize:noop,setSearchWindowAllowHeightOverride:noop,resetSearchWindowBounds:noop,
 commitSearchPanelResize:async p=>{
   window.commits.push(p.placement);
   await new Promise(r=>setTimeout(r,48));
   if(window.failPlacement===p.placement)throw new Error('Placement unavailable');
   if(p.placement==='work-area'){saved??=frame();await place({x:0,y:0,width:1600,height:1000})}
   if(p.placement==='restore'&&saved){await place(saved);saved=null}
   await delay(48);
   state={...state,currentWidth:p.to.width,currentHeight:p.to.height};return state;
 }
});`;
const fixture = `<script setup>
import {nextTick,onMounted,ref} from 'vue';
import {useSearchWindowResize} from '${root}/src/views/SearchView/composables/useSearchWindowResize';
import ConversationReadingColumn from '${root}/src/views/SearchView/components/ConversationPanel/components/ConversationReadingColumn.vue';
const ready=ref(false),card=ref(null),frame=ref(null),content=ref(null);
let region=null;
const r=useSearchWindowResize({target:ref(null),card,frame,sessionCount:ref(1),quickSearchOpen:ref(false),defaultSize:ref({width:Number(window.frameElement.dataset.panelWidth),height:60}),ready,preparePanelTransition:async()=>{
 if(window.failPreparation){window.failPreparation=false;throw new Error("Region unavailable")}
 // Region changes reserve the animation without moving the host.
 region=r.nativeRegionViewport.value;
}});
window.commits=[];
const read=()=>{
 const b=card.value.getBoundingClientRect(),h=window.frameElement.getBoundingClientRect();
 const left=Math.max(0,b.left),top=Math.max(0,b.top);
 const right=Math.min(b.right,h.width,region?.width??Infinity);
 const bottom=Math.min(b.bottom,h.height,region?.height??Infinity);
 return {left:left+h.left,top:top+h.top,width:Math.max(0,right-left),height:Math.max(0,bottom-top),contentWidth:content.value.clientWidth,time:performance.now()};
};
onMounted(()=>{ready.value=true});
window.probe={read,
async sampleMotion(){
 const samples=[read()];let settled=false;
 const toggle=r.toggleMaximize().finally(()=>{settled=true});
 while(!settled){
  const [animation]=frame.value.getAnimations();
  if(animation){
   await animation.ready;animation.pause();
   for(const progress of [0,0.1,0.25,0.5,0.75,0.9,1]){animation.currentTime=Number(animation.effect.getTiming().duration)*progress;samples.push(read())}
   animation.finish();break;
  }
  await new Promise(requestAnimationFrame);
 }
 await toggle;await nextTick();samples.push(read());return samples;
},
async run(interrupt=false){await new Promise(r=>setTimeout(r,120));const samples=[read()];let running=true;const tick=()=>{samples.push(read());if(running)requestAnimationFrame(tick)};requestAnimationFrame(tick);try{const first=r.toggleMaximize();if(interrupt){await new Promise(r=>setTimeout(r,120));await r.toggleMaximize()}await first;await nextTick();await new Promise(r=>requestAnimationFrame(r));samples.push(read());return samples}finally{running=false}}};
</script><template><section ref="frame" :style="r.panelStyle.value"><main ref="card" class="search-view-surface-card font-serif bg-search-surface overflow-hidden" :class="{'search-surface-elevated':!r.settledWindowMaximized.value}" :style="{...r.cardStyle.value,height:r.effectiveWindowMaximized.value?'100%':r.cardHeight.value+'px'}">
<ConversationReadingColumn :width="880" controls="prose"><div id="prose" class="reading-viewport h-full overflow-auto"><article ref="content" class="mx-auto w-full max-w-(--column-width) text-reading leading-relaxed">
<section v-for="row in 48" :key="row" class="py-4"><h2 class="mb-4">窗口切换与阅读 {{row}}</h2><p v-for="line in 3" :key="line"><template v-for="phrase in 4" :key="phrase">这是一段已经输出的回答，包含中文、English words、<strong>重点内容</strong>和 <code>window.resize()</code>。切换窗口时保持阅读位置，让用户继续阅读。 </template></p></section>
</article></div></ConversationReadingColumn></main></section></template>
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden}</style>`;
const entry = `${output}/maximize-entry.ts`;
await writeFile(
    entry,
    `import{createApp}from'vue';import App from'probe:fixture.vue';import '${root}/src/styles/tailwind.css';createApp(App).mount('#app');`
);
const modules = {
    'probe:fixture.vue': fixture,
    'probe:boundary': boundary,
    'probe:log': 'export const log=console;',
};
const aliases = {
    '@/app/api/windows/presentation': 'probe:boundary',
    '@/app/api/diagnostics': 'probe:log',
};
const built = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: createSearchWindowHeightPlugins(
        {
            name: 'maximize-boundary',
            enforce: 'pre',
            resolveId: (id) => aliases[id] ?? (id.startsWith('probe:') ? id : null),
            load: (id) => modules[id] ?? null,
        },
        root
    ),
    resolve: {
        dedupe: ['vue', 'motion-v'],
        alias: { ...aliases, '@': `${root}/src`, '@composables': `${root}/src/composables` },
    },
    build: {
        write: false,
        minify: false,
        lib: { entry, name: 'MaximizeProbe', formats: ['iife'] },
    },
});
const assets = (Array.isArray(built) ? built[0] : built).output;
const bundle = assets.find((asset) => asset.type === 'chunk').code;
const css = assets
    .filter((asset) => asset.type === 'asset' && asset.fileName.endsWith('.css'))
    .map((asset) => asset.source)
    .join('\n');
const fontFile =
    process.env.TOUCHAI_LAYOUT_FONT ??
    (await resolveVerifiedFontFile({ cacheDirectory: `${output}/fonts` }));
assert.equal(sha256OfFile(fontFile), FONT_EXPECTED_SHA256);
const font = await readFile(fontFile);
const browser = await chromium.launch({
    channel:
        process.env.TOUCHAI_LAYOUT_BROWSER ?? (process.platform === 'win32' ? 'msedge' : undefined),
    headless: true,
});
const browserCdp = await browser.newBrowserCDPSession();
const system = await browserCdp.send('SystemInfo.getInfo');
await writeFile(
    `${output}/browser.json`,
    JSON.stringify(
        {
            version: browser.version(),
            devices: system.gpu.devices,
            renderer: system.gpu.auxAttributes.glRenderer,
            features: system.gpu.featureStatus,
        },
        null,
        2
    )
);
await browserCdp.detach();
const results = [];
function edges(frame) {
    return [frame.left, frame.top, frame.left + frame.width, frame.top + frame.height];
}
function assertTransition(samples, from, to, reduced) {
    const start = edges(from),
        end = edges(to);
    let intermediates = 0;
    for (const sample of samples) {
        const progress = edges(sample).map(
            (edge, index) => (edge - start[index]) / (end[index] - start[index])
        );
        assert.ok(
            Math.max(...progress) - Math.min(...progress) < 0.03,
            `user sees all four edges move together: ${JSON.stringify({ sample, progress })}`
        );
        edges(sample).forEach((edge, index) =>
            assert.ok(
                edge >= Math.min(start[index], end[index]) - 1 &&
                    edge <= Math.max(start[index], end[index]) + 1,
                'user sees no jump outside the animated bounds: ' + JSON.stringify(sample)
            )
        );
        if (progress.every((value) => value > 0.02 && value < 0.98)) intermediates++;
    }
    assert.ok(
        reduced ? intermediates === 0 : intermediates >= 3,
        'user receives continuous motion or an immediate reduced-motion change'
    );
    edges(samples.at(-1)).forEach((edge, index) =>
        assert.ok(Math.abs(edge - end[index]) <= 1, 'user reaches the requested final bounds')
    );
}
try {
    for (const width of [420, 750])
        for (const scale of [1, 1.5])
            for (const reduced of [false, true]) {
                const page = await browser.newPage({
                    viewport: { width: 1600, height: 1000 },
                    deviceScaleFactor: scale,
                    reducedMotion: reduced ? 'reduce' : 'no-preference',
                });
                const errors = [];
                page.on('pageerror', (error) => errors.push(error.message));
                await page.route('https://layout.test/font.woff2', (route) =>
                    route.fulfill({
                        body: font,
                        contentType: 'font/woff2',
                        headers: { 'Access-Control-Allow-Origin': '*' },
                    })
                );
                await page.setContent(
                    `<iframe data-panel-width="${width}" style="position:absolute;left:0px;top:0px;width:1600px;height:1000px;border:0"></iframe>`
                );
                const host = page.frames()[1];
                await host.setContent(
                    `<style>${css}\n@font-face{font-family:'Source Han Serif SC';src:url('https://layout.test/font.woff2') format('woff2');font-weight:200 900}main{font-family:'Source Han Serif SC',serif}</style><div id="app"></div>`
                );
                await host.addScriptTag({ content: bundle });
                await host.waitForFunction(() => window.probe?.read().height === 400);
                await host.evaluate(() => document.fonts.ready);
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('Performance.enable');
                const measure = async () => {
                    const metrics = await cdp.send('Performance.getMetrics');
                    return Object.fromEntries(
                        metrics.metrics.map(({ name, value }) => [name, value])
                    );
                };
                const recordedRuns = [];
                const run = async () => {
                    const before = await measure();
                    const samples = await host.evaluate(() => window.probe.run());
                    const after = await measure();
                    recordedRuns.push({
                        samples,
                        metrics: Object.fromEntries(
                            [
                                'LayoutCount',
                                'LayoutDuration',
                                'RecalcStyleCount',
                                'RecalcStyleDuration',
                                'TaskDuration',
                                'JSHeapUsedSize',
                                'Nodes',
                            ].map((key) => [
                                key,
                                key === 'Nodes' || key === 'JSHeapUsedSize'
                                    ? after[key]
                                    : after[key] - before[key],
                            ])
                        ),
                    });
                    return samples;
                };
                const initial = await host.evaluate(() => window.probe.read());
                if (width === 750 && scale === 1 && !reduced) {
                    await host.evaluate(() => {
                        window.failPreparation = true;
                    });
                    await assert.rejects(
                        host.evaluate(() => window.probe.run()),
                        /Region unavailable/
                    );
                    assert.deepEqual(
                        edges(await host.evaluate(() => window.probe.read())),
                        edges(initial)
                    );
                    await host.evaluate(() => {
                        window.failPlacement = null;
                    });
                }
                const expanded = await run();
                if (width === 750 && scale === 1 && !reduced) {
                    await host.evaluate(() => {
                        window.failPreparation = true;
                    });
                    await assert.rejects(
                        host.evaluate(() => window.probe.run()),
                        /Region unavailable/
                    );
                    assert.deepEqual(
                        edges(await host.evaluate(() => window.probe.read())),
                        edges(expanded.at(-1))
                    );
                    await host.evaluate(() => {
                        window.failPlacement = null;
                    });
                }
                const restored = await run();
                for (let cycle = 0; cycle < 3; cycle++) {
                    await run();
                    await run();
                }
                // Geometry uses the real WAAPI effect at controlled times. Wall-clock
                // samples above remain performance evidence, not a scheduler-dependent test.
                const sampledExpand = await host.evaluate(() => window.probe.sampleMotion());
                const sampledRestore = await host.evaluate(() => window.probe.sampleMotion());
                const interrupted = await host.evaluate(() => window.probe.run(true));
                edges(interrupted.at(-1)).forEach((edge, index) =>
                    assert.ok(
                        Math.abs(edge - edges(initial)[index]) <= 1,
                        'user reverses an unfinished maximize back to its original position'
                    )
                );
                assert.deepEqual(
                    await host.evaluate(() => window.commits),
                    [],
                    'user maximizes and restores without any native host placement'
                );
                assert.deepEqual(errors, []);
                await page.screenshot({
                    path: `${output}/maximize-restored-${width}-${scale}-${reduced}.png`,
                });
                results.push({
                    width,
                    scale,
                    reduced,
                    initial,
                    expanded,
                    restored,
                    interrupted,
                    recordedRuns,
                    sampledExpand,
                    sampledRestore,
                });
                await cdp.detach();
                await page.close();
            }
} finally {
    await browser.close();
    await writeFile(`${output}/maximize-results.json`, JSON.stringify(results, null, 2));
}
for (const result of results) {
    const maximized = { left: 0, top: 0, width: 1600, height: 1000 };
    assertTransition(result.sampledExpand, result.initial, maximized, result.reduced);
    assertTransition(result.sampledRestore, maximized, result.initial, result.reduced);
    for (const samples of [
        result.sampledExpand,
        result.sampledRestore,
        ...result.recordedRuns.map((run) => run.samples),
    ]) {
        const widths = new Set(samples.map((sample) => sample.contentWidth));
        assert.ok(
            widths.size <= 2,
            `user given a long conversation when first maximizing or restoring then avoids intermediate text reflows: ${JSON.stringify({ width: result.width, scale: result.scale, widths: [...widths] })}`
        );
    }
}
console.log(
    `PASS: ${results.length} width/DPI/motion combinations; simultaneous edges, restored position, interrupted reversal and stable cold/warm content layout`
);
