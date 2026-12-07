import { escapeMarkup } from '../components/ui/keyboard';

export interface ProductScene {
    id: 'clip' | 'shot' | 'file' | 'web';
    question: string;
    quote?: string;
    screenshot?: boolean;
    file?: string;
    tool?: string;
    responseMarkup: readonly string[];
}

const clause =
    "8.2 In no event shall Supplier's aggregate liability exceed the fees paid by Customer in the twelve (12) months preceding the claim.";

export const productScenes: readonly ProductScene[] = [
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
        tool: '读取 销售数据-11月.xlsx',
        responseMarkup: [
            '<div class="mini-widget" role="img" aria-label="四周销售额趋势图"><span style="--h:83%" data-label="43 周"></span><span style="--h:91%" data-label="44 周"></span><span style="--h:89%" data-label="45 周"></span><span class="hi" style="--h:100%" data-label="46 周"></span></div>',
            '<p>第 46 周环比 <b>+12%</b>，是这个月最高的一周。</p>',
        ],
    },
    {
        id: 'web',
        question: '总结这一页的要点',
        tool: '读取浏览器当前页面 · 约 6,400 字',
        responseMarkup: [
            '<p>这篇长文讲了三件事：</p>',
            '<ul><li>混合办公成了默认选项，纯远程的团队在减少。</li><li>效率没有下降，但<b>新人融入的时间变长了</b>。</li><li>做得好的团队，都把“异步写清楚”当成基本功。</li></ul>',
        ],
    },
];

function icon(name: string): string {
    return `<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function renderProductConversation(scene: ProductScene): string {
    const quote = scene.quote ? `<q>${escapeMarkup(scene.quote)}</q>` : '';
    const image = scene.screenshot
        ? '<img class="msg-image" src="/img/context-chart.svg" alt="图表截图" role="img" aria-label="图表截图" width="320" height="160" decoding="async">'
        : '';
    const file = scene.file
        ? `<span class="chip-file">${icon('file-text')}${escapeMarkup(scene.file)}</span> `
        : '';
    const tool = scene.tool
        ? `<div class="msg-step">${icon('check')}${escapeMarkup(scene.tool)}</div>`
        : '';

    return `<div class="msg-u">${quote}${file}${escapeMarkup(scene.question)}${image}</div>
        <div class="msg-user-actions" aria-hidden="true">${icon('copy')}</div>
        ${tool}
        <div class="msg-a">${scene.responseMarkup.join('')}</div>
        <div class="msg-actions" aria-hidden="true">${icon('copy')}${icon('refresh-cw')}</div>`;
}
