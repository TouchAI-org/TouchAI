import { escapeMarkup } from '../components/ui/keyboard';
import type { Lang } from '../i18n/site';

export interface ProductScene {
    id: 'clip' | 'shot' | 'file' | 'web';
    question: string;
    quote?: string;
    screenshot?: boolean;
    file?: string;
    /** Built-in tool log line as #920 renders it (ToolActivityHeader): verb, payload, duration. */
    tool?: { verb: string; summary: string; duration: string };
    responseMarkup: readonly string[];
}

const clause =
    "8.2 In no event shall Supplier's aggregate liability exceed the fees paid by Customer in the twelve (12) months preceding the claim.";

const zhScenes: readonly ProductScene[] = [
    {
        id: 'clip',
        question: '这条对我方意味着什么？',
        quote: clause,
        responseMarkup: [
            '<p>简单说：出了问题，对方最多赔你<b>过去 12 个月付过的钱</b>。</p>',
            '<ul><li>上限按“已付费用”算，签约头几个月几乎没有保障。</li><li>“任何情况下”没有排除数据泄露和故意违约。</li></ul>',
            '<p>建议把上限改成年度合同总额，并把这两项列为例外。</p>',
        ],
    },
    {
        id: 'shot',
        question: '这张图说明了什么？',
        screenshot: true,
        responseMarkup: [
            '<p>月活在 <b>6 月见顶（48 万）</b>，之后连续三个月回落，9 月比峰值低约 12%。</p>',
            '<ul><li>3 到 6 月的增长很稳，每月多 4 万左右。</li><li>回落从 7 月开始，建议对照同期留存，看是不是活动带来的用户在流失。</li></ul>',
        ],
    },
    {
        id: 'file',
        question: '画成周趋势图',
        file: '销售数据-11月.xlsx',
        tool: { verb: '已读取', summary: '销售数据-11月.xlsx', duration: '0.4s' },
        responseMarkup: [
            '<div class="mini-widget" role="img" aria-label="四周销售额趋势图"><span style="--h:83%" data-label="43 周"></span><span style="--h:91%" data-label="44 周"></span><span style="--h:89%" data-label="45 周"></span><span class="hi" style="--h:100%" data-label="46 周"></span></div>',
            '<p>第 46 周环比 <b>+12%</b>，是这个月最高的一周。</p>',
        ],
    },
    {
        id: 'web',
        question: '总结这一页的要点',
        tool: { verb: '已读取', summary: 'example.com/remote-work · 6,400 字', duration: '0.8s' },
        responseMarkup: [
            '<p>这篇长文讲了三件事：</p>',
            '<ul><li>混合办公成了默认选项，纯远程的团队在减少。</li><li>效率没有下降，但<b>新人融入的时间变长了</b>。</li><li>做得好的团队，都把“异步写清楚”当成基本功。</li></ul>',
        ],
    },
];

// The same four scenes in English (the /en/ homepage).
const enScenes: readonly ProductScene[] = [
    {
        id: 'clip',
        question: 'What does this clause mean for us?',
        quote: clause,
        responseMarkup: [
            '<p>In short: if something goes wrong, the most they owe you is <b>what you paid in the last 12 months</b>.</p>',
            '<ul><li>The cap is based on fees already paid, so the first few months of the contract are barely covered.</li><li>“In no event” doesn’t carve out data breaches or willful misconduct.</li></ul>',
            '<p>Ask for the cap to be the annual contract value, with those two as exceptions.</p>',
        ],
    },
    {
        id: 'shot',
        question: 'What does this chart tell us?',
        screenshot: true,
        responseMarkup: [
            '<p>Monthly actives <b>peaked in June (480K)</b>, then fell three months in a row. September sits about 12% below the peak.</p>',
            '<ul><li>Growth from March to June was steady, roughly 40K a month.</li><li>The drop starts in July. Compare retention for the same period to see whether users from the campaign are churning.</li></ul>',
        ],
    },
    {
        id: 'file',
        question: 'Chart this by week',
        file: 'Sales-Nov.xlsx',
        tool: { verb: 'Read', summary: 'Sales-Nov.xlsx', duration: '0.4s' },
        responseMarkup: [
            '<div class="mini-widget" role="img" aria-label="Four-week sales trend"><span style="--h:83%" data-label="Wk 43"></span><span style="--h:91%" data-label="Wk 44"></span><span style="--h:89%" data-label="Wk 45"></span><span class="hi" style="--h:100%" data-label="Wk 46"></span></div>',
            '<p>Week 46 is up <b>+12%</b> week over week, the best week this month.</p>',
        ],
    },
    {
        id: 'web',
        question: 'Sum up the key points of this page',
        tool: { verb: 'Read', summary: 'example.com/remote-work · 1,600 words', duration: '0.8s' },
        responseMarkup: [
            '<p>The long read makes three points:</p>',
            '<ul><li>Hybrid is now the default; fully remote teams are shrinking.</li><li>Productivity held up, but <b>onboarding new people takes longer</b>.</li><li>The best teams treat clear async writing as a core skill.</li></ul>',
        ],
    },
];

export const getProductScenes = (lang: Lang = 'zh') => (lang === 'en' ? enScenes : zhScenes);
export const productScenes = zhScenes;

function icon(name: string): string {
    return `<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function renderProductConversation(scene: ProductScene, lang: Lang = 'zh'): string {
    const quote = scene.quote ? `<q>${escapeMarkup(scene.quote)}</q>` : '';
    const image = scene.screenshot
        ? lang === 'en'
            ? '<img class="msg-image" src="/img/context-chart-en.svg" alt="Chart screenshot" role="img" aria-label="Chart screenshot" width="320" height="160" decoding="async">'
            : '<img class="msg-image" src="/img/context-chart.svg" alt="图表截图" role="img" aria-label="图表截图" width="320" height="160" decoding="async">'
        : '';
    const file = scene.file
        ? `<span class="chip-file">${icon('file-text')}${escapeMarkup(scene.file)}</span> `
        : '';
    const tool = scene.tool
        ? `<div class="msg-step tool-call-log-wrapper"><span class="tool-call-log-line"><span class="tool-call-log-verb">${escapeMarkup(scene.tool.verb)}</span><span class="tool-call-log-content">${escapeMarkup(scene.tool.summary)}</span><span class="tool-call-log-duration">(${escapeMarkup(scene.tool.duration)})</span></span></div>`
        : '';

    return `<div class="msg-u">${quote}${file}${escapeMarkup(scene.question)}${image}</div>
        <div class="msg-user-actions" aria-hidden="true">${icon('copy')}</div>
        ${tool}
        <div class="msg-a">${scene.responseMarkup.join('')}</div>
        <div class="msg-actions" aria-hidden="true">${icon('copy')}${icon('refresh-cw')}</div>`;
}
