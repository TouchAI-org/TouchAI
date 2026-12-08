# TouchAI 官网首页 · 结构与文案

2026-12-07 重新设计，关联 [#617](https://github.com/TouchAI-org/TouchAI/issues/617) / PR #919。

定位：TouchAI 不替代 Codex 这类重场景工具，而是日常那些需要 AI 的小事——降低人与 AI 接触的摩擦：随处唤起（Alt Space，不打断工作流）、自动上下文、更快。全页按「入口 → 自动上下文 → 快」组织，重 Agent 能力降为一张卡。

保留：浅色、Logo、得意黑标题（仅 H1）、原版首屏 Aurora 背景、PR #919 顶栏（字标改用官方 wordmark `public/img/touchai-wordmark.svg`）。
配色：取自桌面端 PR #920 的中性色板（纸白 `#fbfbfa` / `#f7f6f2`、墨色 `#21201c` / `#30302e` / `#63635e`、发丝线 8% 墨色），品牌蓝 `#2D78FB` 只作点缀。
字体：MiSans（本地子集，`public/fonts/misans/`，见 `scripts/subset-misans.py`），回退 PingFang SC / 微软雅黑；对话内容用思源宋体栈（同 #920）。
原则：能用画面说的不用文字；标题 2–6 字，说明一句话；无倾斜、无指针跟随、无浮动摇摆。

## 页面结构

| #   | 区块       | 形式                                                                                     | 文案                                          |
| --- | ---------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- |
| 0   | 导航       | 悬浮胶囊，滑动指示块；GitHub 实时星数；下载                                              | 场景 · 能力 · 开源                            |
| 1   | 首屏       | 原版 Aurora + 四张素材卡 + 按 #920 还原的搜索窗：选中 → 附件插入 → 输入 → 发送 → 向上展开 | 让AI离你再近一点 / 搜索、资料、AI，一触即达   |
| 2   | 理念       | 大字随滚动逐词点亮（两行）                                                               | 不用切换，不用复制粘贴。在哪看到，就在哪问。  |
| 3   | 场景 01–05 | 左侧编号步骤，右侧吸顶窗口（纸色底、白卡）随步骤切换                                     | 带上手边的 / 答案有出处 / 懂你的资料 / 替你动手 / 敏感不外传 |
| 4   | 能力 Bento | 特色能力各一卡；通用 Agent 能力合并为一张「基本功」                                       | 不止一个对话框                                |
| 5   | 信任条     | 12 家模型服务商 + 三格：自带 Key / 数据在本机 / 开源 GPL-3.0                             |                                               |
| 6   | 下载       | 纸色面板 + Logo + 三平台卡片（按访客系统推荐）+ 1.3 Beta + 全部版本                       | 下载 TouchAI / 免费、开源                     |
| 7   | 页脚       | Logo、开源链接、伙伴、版权、统计说明                                                     |                                               |

## 能力卡片

| 卡片                 | 卖点                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------ |
| 联网搜索（宽）       | 无需配置，开箱即用；19 个搜索源 Logo（与 #920 `searchProviderLogos` 一致），自动选源、多源并查、引用回原文 |
| @ 引用文件（高）     | 全机搜索：所有磁盘的文件与文件夹                                                           |
| 一键来去             | Alt+Space 唤起/收起                                                                        |
| 替你操作电脑（宽）   | 看屏幕、点击、输入、拖拽                                                                   |
| 接管已开的浏览器     | 浏览、填表、取证，每步权限可控                                                             |
| 敏感信息不出本机（宽） | 发送前本地遮蔽，回复里再还原                                                             |
| 知识库 / 模型升级链 / 可视化回答 | 各一句                                                                         |
| 基本功（通栏）       | / $ 技能、先确认再执行、内置工具 + MCP、排队与插队、读当前网页、历史与压缩、全键盘操作、钉住窗口、用量统计、数据管理、三通道更新、中英文界面 |

搜索源：AnySearch、Wikipedia、OpenAlex、Semantic Scholar、GitHub、Tavily、Exa、Firecrawl、Keenable、Brave、SearXNG、DeepSeek、知乎、元宝、Grok、豆包、千帆、TinyFish、Serper。「开箱即用」依据：自动模式与 Wikipedia 无需 Key，AnySearch / OpenAlex / Semantic Scholar / GitHub / Tavily / Exa / Firecrawl / Keenable 的 Key 可选。

需产品确认是否随当前版本发布：电脑控制、浏览器控制、MCP、技能管理、模型升级链、用量统计、三通道更新、#920 的搜索源；知识库按 PR 文档同步上线。

## 首屏搜索窗（对齐 PR #920）

- 尺寸：750×60 预设按比例缩为 680 宽；输入栏 min-h 60、py 8、pl 14、pr 12、gap 10；32px 圆形模型 Logo（发丝描边）；输入 20px / 32px 行高，`#30302e`，占位「搜索文件，或向 AI 提问…」`#6b6a65` 细体；无发送按钮。
- 外观：圆角 20（superellipse 1.25）、描边 `rgb(33 32 28 / .07)`、阴影 `0 1px 2px rgb(30 25 20/.05), 0 18px 50px rgb(30 25 20/.1)`、底色 `#f7f6f2`。
- 附件：Badge input 规格（h 32、圆角 10、pl 10、pr 6、底 `#efeee9`），插入 150ms 不透明度 + scale .98。
- 对话：自下而上展开（grid-rows 0fr→1fr，320ms `cubic-bezier(.4,0,.2,1)`），内容 opacity .5→1、y 4px→0（250ms `cubic-bezier(.22,1,.36,1)`）；用户气泡圆角 20、底 `#eae9e4`；回答 15px / 1.8 宋体；工具栏 h 48、图标 16。

## 动效

- 全部动效在 `prefers-reduced-motion: reduce` 下停在最终画面（首屏显示回答，理念文字全亮）。
- 首屏动画只在可见时播放；离开视口回到最终画面。

## 测试

- `apps/site/tests/home.check.mjs`：构建产物静态检查（唯一 H1、区块、锚点、功能文案、搜索源、Aurora、本地字体、下载与项目链接、SEO）。
- `apps/site/tests/layout.check.mjs`：桌面 / 移动无横向滚动、首屏动画、场景跟随、减少动效。
- `apps/desktop/tests/site/*.test.ts`：首屏时序、场景切换、系统推荐等交互单测。

## 理念句备选

1. 不用切换，不用复制粘贴。在哪看到，就在哪问。（正式页采用）
2. AI 不该在另一个窗口里。按一下，它就在手边。
3. 少一次切换，少一次粘贴，和 AI 说话就快一点。

## Alt Space 区块（v6，正式页，位于理念句之后）

`src/components/AltSpaceSection.astro` + `src/scripts/altspace.ts`，合并方案 A 与 C：

- 左：滚动驱动的大字（不再有 Alt/Space 小字行）「在[图标 + 文档/网页/表格/聊天/编辑器]里，按一下就问。」，图标与全站同一套线性图标，随文字一起切换；下方 5 段进度。
- 右：一个桌面上同时摆着 5 个应用窗口。每一步对应窗口前置 → Alt Space 唤起 #920 搜索窗（中心向上下展开，自动带上下文 chip）→ 输入 → 回答展开 → 再按一次 Alt Space（或点别处失焦）隐藏 → 结果写回原窗口（之后的步骤里保持已写回）。
- 唤起时背景加一层轻遮罩（淡色 + 1.5px 模糊），收起后撤掉。
- ≤960px：不做滚动粘附，单窗口 + 定时循环；减少动态 / 无 JS：停在第一个回答。
- 原能力区「随叫随到，用完即走」卡片与此重复，已移除（知识库、需要时也能动手改为宽卡补齐网格）。

## Alt Space 方案原型（评审用）

`SITE_CONCEPTS=1 pnpm --filter @touchai/site build` 才会生成 `/concepts/a|b|c|ac`（ac = 上面的正式区块）（noindex，不进导航与 sitemap；正式构建不包含）。每个页面是完整首页，在理念句之后插入方案区块，左下角可切换。

- A 桌面：模拟桌面上的文档、网页、表格、聊天窗口，Alt Space 在当前窗口上唤起，回答后再按一次 Alt Space 收起，结果写回原处；计数「切换窗口 0 次」与本次用时。
- B 对比：同一个问题两条泳道同时计时，以前 7 步（切换 3 次）对 TouchAI 3 步（切换 0 次）。
- C 滚动：滚动依次经过文档 / 网页 / 表格 / 聊天 / 编辑器，大字「在[应用]里，按一下就问。」随之切换，搜索窗在每个应用上唤起并带上对应上下文。

## 对齐 PR #920 的细节（v5）

- 展开：原生窗口保持垂直中心不变（`core/window/resize.rs` `centered_window_y`），卡片同时向上下展开；卡片内编辑器贴底（SearchView `justify-end`）。
- 图标：未选模型时 LogoButton plain 显示 TouchAI Logo（`assets/logo.svg`，size-8 rounded-full）。
- 边框：卡片 1px window stroke + `::after` 叠在内容之上的 1px `#e2e1de` 描边；对话中输入栏 `border-t border-hairline`、底色与卡片相同。
- 工具调用：`ToolActivityHeader` / `.tool-call-log-*` 一行日志（动词 + 内容 + 耗时，text-tertiary、0.9em），不是卡片。

## v7 调整

- 首屏只留一个上下文窗口（选中的合同条款 PDF）+ #920 输入窗；去掉底部「任意应用里按 Alt Space 唤起」。
- 隐藏方式统一为「再按一次 Alt Space / 失焦」，站内所有动画、按键提示、文案、测试均不再出现 Esc。
- 背景图（均来自 PR #919，`public/img/scenes/*`、`public/img/wallpaper.webp`）：场景舞台 dawn / frost / meadow / hills / wallpaper 随步骤淡入淡出；Alt Space 区块桌面用 dawn；能力卡顶部渐隐 meadow / hills / frost / dawn / wallpaper；下载舞台用 wallpaper。
- 下载：三张系统卡（大图标 + 一个「下载」按钮），版本、体积、系统要求、其他格式（.rpm/.AppImage）悬停才出现；自带 Key / 数据在本机 / GPL（含 star）/ Beta / 全部版本收成一排图标，悬停显示说明。
- 供应商：模型服务商跑马灯上方加「自带 Key，接入 12 家模型服务商」；搜索源卡标题「19 个搜索源，开箱即用」，每个 logo 悬停显示名称。

## v8 调整

- 首屏场景：文档条款 / 截图 / 表格 / 网页四个场景不再堆在首屏，移到场景区第 1 步「上下文自动带上」：顶部四个标签（文档、截图、表格、网页），#920 搜索窗里依次演示各自的上下文和回答（每 5 秒自动切换，可点选）。AC 区块里另有文档 / 网页 / 表格 / 聊天 / 编辑器 5 个窗口。
- 能力卡「每件小事，都快一点」：去掉照片背景，改为取自首屏 Aurora 的淡紫 / 薄荷 / 蓝渐变底 + 首屏纸质颗粒（`paper-grain.svg`）+ 顶部 1px 高光；可视化回答的柱图改为白色柱 + 品牌蓝高亮。
- 删除「该有的，都有」整张卡：先确认再执行、历史与压缩、读当前网页、排队与插队、钉住窗口、三通道更新、中英文界面、数据管理直接删除；内置工具 + MCP 改为「MCP 支持」，与「/ $ 技能」合并成动效卡「技能与 MCP」；模型升级链并入模型服务商跑马灯下方的说明；全键盘操作（按键依次点亮）、用量统计（数字滚动 + 一周柱图）各自独立成卡。
- 最终卡片（4 列网格，无空洞）：全机搜索（高）、19 个搜索源、敏感信息不出本机、知识库、可视化回答、需要时也能动手、技能与 MCP、全键盘操作、用量统计。
- 下载标题：Logo 与「下载 TouchAI」同一行。
- 页脚：浅色纸质 + 超大 TouchAI 字标贴底出血，淡紫 / 薄荷 / 蓝渐变填充 + 纸质颗粒，鼠标移动时在字标上点亮品牌蓝（触屏为缓慢漂移），链接悬停有渐变下划线。参考：save.design/elements/footer、bestsaaswebdesigns.com/glossary/footer-wordmark、abduzeedo.com/footer-design-inspiration-only-gallery-earth（Mitra：奶油底 + 柔光渐变 + 出血字标）。

## v9 调整

- 「每件小事，都快一点」：卡片统一为一种极浅的品牌蓝底（#f0f4fb）+ 纸质颗粒，不再用多色渐变。
- 「自带 Key，接入 12 家模型服务商」并入卡片网格，成为最后一张通栏卡（跑马灯 + 「模型升级链：难题自动换更强的模型。」），原先独立的跑马灯区块删除。最终卡片：全机搜索（高）、19 个搜索源、敏感信息不出本机、知识库、可视化回答、需要时也能动手、技能与 MCP、全键盘操作、用量统计、模型服务商（通栏）。
- 理念句「不用切换，不用复制粘贴。在哪看到，就在哪问。」改为固定在屏幕中央：区块高 260vh，文字 sticky，滚动期间屏幕上只有这句话（导航也淡出），按进度逐词点亮；「切换」「复制粘贴」前各加一枚线性图标（窗口切换、剪贴板粘贴）。
- 场景 01 的四个标签（文档 / 截图 / 表格 / 网页）随滚动进度自动切换（该步骤高 150vh，左侧文字 sticky），点击仍可手动选择，下一次滚动切片时继续跟随；对话气泡上方留出 20px 空间。
- 高亮统一：选中 / 激活态不再用黑底，改为白色浮起胶囊 + 品牌蓝文字 + 细蓝色描边与柔和蓝色阴影（场景标签、技能与 MCP 的轮流高亮、键帽、推荐下载按钮、当前步骤圆点、开关、进度条、方案切换条）。主要行动按钮（立即下载等）仍用深色，因为它们是 CTA 而不是高亮；提示气泡改为白色浮层。
- 页脚：去掉渐变字标与圆形色块，改为安静的浅色页脚，一枚单一柔和灰调的超大 TouchAI 字标（向下渐隐，不再有鼠标光效）；链接悬停为品牌蓝下划线。
- 首屏方案（仅评审用，/concepts/hero-1|2|3，noindex）：
  1. 首屏 1：标题 + 副标题 + #920 输入框 + 按钮；输入框里的上下文胶囊自动打字，依次带上 复制的内容 / 截图 / 文件 / 网页，只显示问题，不显示回答。
  2. 首屏 2：标题 + 按钮 + 一个居中对称的产品舞台，里面只有一个 #920 窗口，原位回答（合同条款）。
  3. 首屏 3：超大排版标题 + 输入框作为视觉锚点，上方一排安静的「上下文来源」标签随输入框同步高亮。
  多场景（文档 / 截图 / 表格 / 网页）的完整演示只保留在场景 01，Alt Space 区块负责「在 xxx 里，按一下就问」，首屏不再重复。正式首页保持 v8 不变，等选定后再替换。

## v10 调整

- 首屏：采用首屏 1 作为正式首屏（标题 + 副标题 + #920 输入框，上下文胶囊自动打字）；输入框下方的「立即下载 / GitHub」两个按钮删除，入口只留右上角导航。`/concepts/hero-1|2|3` 保留作参考。
- 理念句：「切换」「复制粘贴」连同图标用品牌蓝（`--blue`，与 Alt Space 里轮换的应用名一致，未点亮时是同色的淡蓝）；固定期间不再隐藏导航（去掉 `body.is-focus`）。
- Alt Space：唤起时的遮罩加强（`rgb(240 239 234 / .66)` + `blur(9px) saturate(.55)`），背景窗口明显退后，TouchAI 窗口保持清晰。
- 场景区：标题与第 1 步之间留出 40–84px。场景 01 改为从窗口钉住（`.scene-sticky` 到顶）开始计算，四个标签平分滚动距离（该步高 270vh，第一个标签占满完整一段），不会一进入就跳到第二个；点击左侧「01」落在窗口刚钉住、第一个标签的位置。
- 与 PR #920 源程序对齐的组件（`apps/desktop/src`）：
  - 要查就查：`WebSearchSourcesCard.vue`（176 × 84 来源卡、0.5px hairline、radius-control、ui-50 底、标题 12px/500 两行截断、站点名 + 序号）、`RevealBadge.vue`（h-5 圆角胶囊 + 16px 搜索源 logo，悬停展开名称）、`ToolActivityHeader.vue` / `.tool-call-log-*`（动词 + 摘要 + 搜索源徽标 + 耗时）、`SourceFavicon.vue`（无图标时的 oklch 渐变字母圆）、`InlineLink.vue` + `WebSearchHoverCard.vue`（12px 图标 + 链接色文字，悬停下划线，700ms 后出现悬浮卡：站点、标题、摘要）。
  - 顺手办了：`AskUserApproval.vue`（`composer-panel` 贴在输入栏上方、32px 图标块 + 标题「命令执行确认」+ 说明、`CodeBlock inset` 命令、底部「已等待 4s」+ 拒绝 `Esc` / 批准 `Enter` 两个 pill 按钮）、`ApprovalWaitTime.vue`、`ShortcutChip.vue`、`Button` soft / primary pill。
  - 配色用 PR #920 的中性色板（ui-50 `#fbfbfa`、ui-gray-50 `#f1f1ef`、ink-600 `#63635e`、ink-700 `#30302e`、ink-800 `#21201c`、hairline = ink-800 8%）。
- 你的资料也算：左右两张卡等高（grid `align-items: stretch`）。
- 敏感不外传：改为流程动画（12 秒循环）：你的电脑里输入含邮箱、电话的话 → 本地遮蔽成 `{{EMAIL_1}}` `{{PHONE_1}}`（占位符格式与 #920 隐私过滤一致）→ 只有占位符文字发往云端模型 → 模型回复里仍是占位符 → 回到本机还原。线条风格、品牌蓝点缀；减少动态时静止显示完整流程。「敏感信息不出本机」卡片的遮蔽示意同步改为 `{{EMAIL_1}}` 占位符。
- 「每件小事，都快一点」：卡片改为白底 + 右下角极淡的品牌蓝渐变（`radial-gradient(… rgb(45 120 251 / .075) …)`，白色占绝大部分），去掉纸质颗粒，所有卡片一致。
- 下载：
  - 删除「免费使用」；Logo 紧贴「TouchAI」之前（「下载 [logo] TouchAI」）。
  - 卡片默认只有图标、系统名、一个「下载」按钮，三张等高对称；悬停（或键盘聚焦）的那一张用 `grid-template-rows: 0fr → 1fr` 平滑增高，露出版本 · 系统要求、其他格式和「全部版本」，其余不动。触屏设备（`hover: none`）默认展开且保持等高；窄屏为一行一张的横向卡片。
  - 卡片上方新增「正式版 1.2.2 / Beta 1.3」分段标签（白色胶囊 + 品牌蓝高亮）：切换后三张卡的版本、体积、链接一起换（正式版 `v1.2.2/TouchAI-1.2.2-*`，Beta `v1.3.0-beta.5/TouchAI-beta-1.3.0-beta.5-*`，均为 GitHub Release 真实资源名；「全部版本」指向 Releases）。原来的图标行（自带 Key / 数据在本机 / GPL + Star / Beta / 全部版本）删除。
- 页脚：链接只留 GitHub、Discussions、反馈问题；删除版本发布、参与贡献、许可证、安全策略；左下角三个友链（Xiaomi MiMo 生态伙伴、LINUX DO、ExoMind）删除，保留版权行。
- 其他：`backdrop-filter` 与 `-webkit-backdrop-filter` 的书写顺序改为先前缀后标准（构建工具会丢掉前面的那条，之前 Firefox 里没有毛玻璃）。

## v11 调整

- 首屏：三行宽度统一（输入框宽度跟随标题宽度，1440 下 592 / 598px）；搜索框去掉 CSS 边框，只保留 #920 SearchView 卡片的 `::after` 1px 内描边，与真实一致（所有模拟窗口同样处理）。
- 每个固定屏（理念句、Alt Space、场景区）在固定期间底部显示一枚上下浮动的下滑箭头，固定快结束时淡出。理念句顶部、Alt Space 底部各加一小块与首屏同款的极光动效（同一 Aurora 组件，低透明度、径向遮罩，离屏暂停）。
- Alt Space：键帽更大并带按下动画，每个应用里从切片 3% 一直保持到 42%（与窗口打开、开始打字重叠），区块加长到 820vh；窄屏定时循环里键帽也停留约 1.6s。TouchAI 窗口左上 / 右上图标改为 #920 `ConversationToolbar.vue` 的映射（`appIconMap.ts`：new-session = lucide square-pen、chat-history = messages-square、maximize、pin，均为 16px、stroke 2）。
- 日常小事，一句话办好：五个步骤都固定（每步 190vh，左侧标题 sticky + 一条进度线），步骤内的滚动按阶段播放右侧窗口：
  - 02 全网搜索：问题 → 搜索记录与四张来源卡依次滑入 → 回答 → 第一个引用的悬浮卡打开。
  - 03 你的资料也算：问题 → 「正在参考 3 份资料」，三份文件依次点亮 → 回答 → 引用标签。
  - 04 顺手办了：问题 + 搜索记录 → 批准面板升起 → 「批准」按下 → 面板收起，出现「已运行 移动 23 张截图」与结果。
  - 05 保护你的隐私：见下。
  点击左侧步骤会落在该步骤开始处，从第一帧播放。
- 上下文自动带上：四个对话叠放在同一格里交叉淡入（旧的 0.3s 淡出上移，新的 0.08s 后淡入），气泡、工具行、回答各段依次出现，窗口高度不再跳动。
- 全网搜索 / 保护你的隐私：标题与描述按要求改为「全网搜索 · 内置丰富数据源，免配开箱即用」「保护你的隐私 · 本地模型脱敏，个人事务放心交给她」。
- 引用链接按 #920 重做：`InlineLink.vue`（12px 圆形站点图标 + 0.3em 间距 + 上移 2px，链接色 ink-600，悬停变 ink-800，下划线是距基线 0.12em 的 1px 背景、ink-600 33%）、`SourceFavicon.vue`（真实站点图标，圆形；本地存 `public/img/favicons/tauri.svg`、`github.svg`）、`HoverTooltipContent`（radius-control、border-subtle、ui-50、px-2.5 py-1.5、宋体 12/20、popover 阴影）。来源卡同样用真实图标。
- 隐私示意三个方案（仅评审，noindex，`/concepts/privacy-1|2|3/#scene-privacy`）：
  1. 模糊：上面是你的电脑（原文），箭头「发往云端」，下面是云端模型看到的（邮箱、电话是模糊块），回复回到本机后还原。
  2. 扫描：一句话，盾牌扫描线扫过，邮箱、电话变成圆点；下面「云端收到：•••」，最后「回复回到你这里，自动还原」。
  3. 对照：左「你看到的」（原文）、右「AI 看到的」（`{{EMAIL_1}}` / `{{PHONE_1}}` 占位符翻牌出现），然后两边各出现回复。
  正式页用方案 3：一眼看出差别，不需要解释文字，且与 #920 隐私过滤的占位符格式一致。
- 每件小事卡片文案：全局搜索「是启动器，也可以一键发给agent」、可视化回答「用最快的时间最直观回答你的问题」、知识库「知识本地保存，自动参考精准回答」、能说，也要能干「支持电脑、浏览器操作，尽管丢下你繁琐的任务。」、技能与 MCP「一键调用技能和MCP，操作快一点再快一点。」。
- 全局搜索卡：按 #920 `QuickSearchPanel` 的快捷键提示，底部「Enter 打开 / Tab 引用给 AI」；8s 循环：先作为启动器（Enter 按下），再 Tab 把文件变成输入框里的附件胶囊并带上「总结要点，做成三页 PPT」。
- 能说，也要能干卡：浏览器里的报销表单，指针移到「金额」点击输入、移到「事由」输入、点「提交」，右侧任务清单依次打勾，最后「已提交」提示（8s 循环，减少动态时显示完成态）。
- 用量统计卡：按 #920 `UsageDashboard` 的实时曲线：tok/s 实时速度（宋体大数字 + 绿点）、最近 12 秒速率曲线（chart-1 ink-700 线、10% 面积、末端圆点、虚线峰值线）、本周 tokens 与输入 / 输出分项，卡片可见时每 250ms 推进一次。
- 下载：标题为「下载 [logo] TouchAI」；正式版 / Beta 改为 shadcn Tabs 样式（浅灰底 + 白色激活胶囊 + 墨色文字，不显示版本号，版本在卡片里）；蓝色舞台预留卡片展开后的高度，悬停时舞台高度不变。
- 屏与屏之间：去掉分隔细线；「每件小事」区块上下 120px 渐变到页面底色，下载区与页脚之间同样渐变。

## v12 调整

- 去掉页中段极光条：Alt Space 底部 `#alt-aurora` 移除；`.accent-aurora--bottom` 隐藏；理念句极光减弱。蒙层改为更淡的 `rgb(33 32 28 / 0.28)` + `blur(14px)`。
- Alt Space 滚动阶段重排：到达 → 蒙层 → 居中 Alt+Space 键帽（按下后消失）→ 窗口出现 → 打字 → 回答 → 离开 → 写回；键帽停留加长。
- 场景 01（桌面上下文）：对话叠放改为绝对定位 + `syncScene01Height`，切换 tab 时窗口高度跟随内容，不再留固定空高。
- 场景步骤文案（t25u）：
  - 01 桌面上下文：选中的、复制的、你在做的，随时让Agent接手。
  - 02 全网搜索：内置丰富数据源，免配开箱即用。（不变）
  - 03 你的收藏派上用场：一句话搜你积累的收藏和资料，知识不再吃灰。
  - 04 随时都在的帮手：随时随地一触即达的AI伙伴，做你的第三只手。
  - 05 保护你的隐私：本地模型脱敏，个人事务放心交给她。（不变）
  - 06 全键盘操作（新增）：从唤起到发送，手不用离开键盘，所以更快。右侧为 `.kbx` 快捷键流程卡（Alt+Space → @ → ↑↓ → Tab → Enter → Esc），强调全程不用鼠标。
- 正式页隐私示意改为方案 1（你的电脑 / 云端看到的模糊块）；方案 2、3 仍在 `/concepts/privacy-2|3` 评审。
- 「每件小事，都快一点」卡片围绕「快」重写，避免与场景区重复；去掉功能区全键盘卡（改由场景 06 承担）：
  - 全局搜索：敲几个字就找到，Enter 打开，Tab 发给 AI。
  - N 个搜索源，开箱即用：不用先配源，问了就查，结果马上回来。
  - 隐私自动处理好：无需手动去隐私，发出去之前已经遮好。
  - 知识库随时可调用：收藏就在手边，一句话调出来用。
  - 可视化回答：数字一出来就是图，扫一眼就懂。
  - 能说，也要能干：不用切窗口点来点去，一句话交代完。（去掉 todo 清单）
  - 技能与 MCP：斜杠一敲技能上手，少点几步就办完。
  - 用量统计：用量实时看得见，不用再翻账单。（柱状 + 实时曲线并排，去掉 I/O 行）
- 下载：三张卡始终展开显示体积；体积 Windows 19.0 / 30.0 MB、macOS 11.4 / 26.9 MB、Linux 18.5 / 29.0 MB；Tabs 下方显示 `V1.2.2` / `V1.3.0` +「全部版本」；次要 Linux 格式只走 Releases。
- 功能描述句末统一为 `。`。
- 样机（对话气泡、工具行、引用、用量数字等）改用思源宋体，与 #920 `TouchAI Source Han Serif SC` 一致；营销壳仍用 MiSans。`SourceHanSerifSC-subset.woff2` 由 `scripts/subset-source-han-serif.py` 从 jsDelivr VF 子集生成。

## v13 调整

- 样机字体：只有输入框的 placeholder 和输入文字改用 #920 `--font-sans`（`tokens/primitive.css` 原样：`'Segoe UI Variable Text', 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Microsoft YaHei UI', 'Microsoft YaHei', 'PingFang SC', 'Hiragino Sans GB'`，末尾补 `Noto Sans CJK SC / Noto Sans SC` 兜底）。规格按 `SearchBar/style.css`：`text-xl` 20px / 行高 32px、font-weight normal、color-search-text = ink-700；placeholder 为 ink-500、`font-weight-ultralight` 250；光标 color-search-caret = ink-600。微软雅黑不能作为网页字体分发，只写进字体栈，不打包。其余样机内容（消息、回答、工具行、引用等）仍是思源宋体。
- 去掉页中段所有横向极光：删除理念句顶部的 `statement-aurora`（Alt Space 底部的已在 v12 删除），逐个区块交界截图确认无硬边色带。
- 滚动节奏放慢：理念句 260 → 340vh；Alt Space 960 → 1350vh；场景每步 190 → 280vh（01 为 420vh，06 为 600vh）。每步底部留 44vh 静止区：上一步的标题先停住，下一步标题至少隔开约半屏才进来；非当前步骤标题降到 32% 透明度。
- Alt Space 居中键帽去掉中间的「+」，只剩 Alt、Space 两个键。
- 全网搜索场景不再弹出引用悬浮卡（`il-card` 删除），只保留内联引用。
- 能说也要能干：「提交」改成表单里的普通白色按钮；指针改为深色填充 + 白描边 + 阴影，层级在最上，始终可见。
- 页脚删除「· GPL-3.0-or-later」，只留「© 2026 TouchAI」。
- 下载 Tabs：一枚白色指示块在两个标签下滑动（0.32s），切换后版本行和三张卡淡入上移，依次错开 40ms。
- 「每件小事，都快一点」补上空位：新卡「不用等她说完 · 回答没完就接着说，Enter 排队，Ctrl+Enter 插队。」——来自 #920 `config/searchKeybindings.ts` 的 `search.submit.queue`（Enter，「排队 · 本轮回复后发送」）和 `search.submit.priority`（Mod+Enter，「插队 · 先于排队消息发送」）。
- 06 全键盘操作：换成 CSS 3D 笔记本键盘（浅色铝合金底座、整块 rotateX 38°、按下的键下沉并变品牌蓝），上方是 TouchAI 窗口，键盘下方一行显示当前按键和作用。滚动驱动，11 拍，每拍约 46vh；窄屏隐藏键盘，只留窗口 + 按键提示。

### 06 全键盘演示流程（与 #920 源码一致）

| # | 按键 | 发生了什么 | 源码 |
|---|---|---|---|
| 0 | — | 窗口未唤起 | — |
| 1 | `Alt`+`Space` | 唤起窗口（默认全局快捷键） | `src-tauri/src/core/system/shortcut.rs`（默认 `"Alt+Space"`）、`core/window/search/mod.rs` `resolve_shortcut_action` |
| 2 | `Shift`+`2`（@），再打拼音 `jidu` + `Space` 上屏 | 输入 `@季度`，文件选择器打开，第一项为补全目标 | `SearchBar/composables/useFileAutocomplete.ts` `FILE_TRIGGER`（@ 前可为行首、空白或汉字） |
| 3 | `Tab` | 补全为文件引用（输入框里的附件标签） | `useSearchLogic.ts` `handleEditorKeyDown` → `utils/autocomplete.ts` `handleAutocompleteKeyDown`（Tab / Enter 选中）→ `completeFileReference` |
| 4 | `/` `P` `P` `T` | 输入 `/ppt`，技能选择器打开 | `useSkillAutocomplete.ts` `SKILL_TRIGGER_PATTERN`（`$` 或 `/`，前面可为附件原子节点 `\ufffc`） |
| 5 | `↓` | 高亮技能 | `useSkillAutocomplete.ts` `handleKeyDown` → `moveHighlight` |
| 6 | `Tab` | 插入技能标签 | 同上 `select: selectHighlighted` |
| 7 | 拼音 `zongjieyaodian` `，` `zuochengsanye` + `Space` | 输入「总结要点，做成三页」 | 输入法组合期间按键不被拦截（`searchInteraction.ts` `route` 跳过 `isComposing`） |
| 8 | `Enter` | 发送 | `config/searchKeybindings.ts` `search.submit.queue` 默认 `Enter`；`searchInteraction.ts` `route` → `onSubmit` |
| 9 | `Enter` | 批准命令执行，结果回来 | `searchInteraction.ts` `route`（有待批准时 Enter → `onApproveApproval`，Esc → 拒绝）、`AskUser/AskUserApproval.vue` `handleKey`；按钮文案「批准 / 拒绝」来自 `app/workflows/agent/notifications.ts` |
| 10 | `Alt`+`Space` | 窗口已显示且在前台时再按 → 收起 | `core/window/search/mod.rs`（visible + focused → `Hide`）、CHANGELOG「召之即来挥之即去」 |

技能名 `ppt` 与文件名为示例数据；按键与响应全部来自上表源码。

## v14 调整

### 06 全键盘操作：直接用 #920 的前端组件

窗口不再手画，改为桌面端自己的 Vue 组件：通过 `@astrojs/vue` 在构建时把组件渲染成静态 HTML（不在浏览器里水合），滚动脚本只切换状态。窗口按应用真实像素尺寸绘制（600 × 440 逻辑像素；应用默认宽 750，手机上按 460 宽），再整体 `zoom` 到可用空间。

- 源文件原样复制到 `apps/site/src/vendor/desktop/`（目录结构对应 `apps/desktop/src/`），每个文件首行注明 `Vendored verbatim from TouchAI pr-920 (e62eb2b9): <源路径>`，正文与 #920 逐字节一致（`tests/home.check.mjs` 会用 `git show e62eb2b9:<路径>` 逐个比对）。共 73 个文件，主要有：
  - `views/SearchView/components/AskUser/AskUserApproval.vue`（+ `parts/ApprovalWaitTime.vue`、`parts/ShortcutChip.vue`）
  - `views/SearchView/components/SearchBar/SkillPickerPanel.vue`、`SearchBar/tags/attachment/AttachmentTagView.vue`、`SearchBar/tags/skill/SkillTagView.vue`、`SearchBar/tags/utils.ts`
  - `views/SearchView/components/ConversationPanel/components/UserMessage.vue`、`userMessageParts.ts`
  - `components/ui/result-panel/*`（ResultPanel / ResultItem / ResultShortcut / layout / navigation / types）、`components/ui/{button,badge,card,code-block,code-surface,copy-button,attachment,tooltip,image-preview}`、`components/{AppIcon,appIconMap,SkillIcon,SkillLabel,SkillScopeBadge,PrivacyAnnotatedText,PrivacyProtectionTooltip}`
  - `composables/{useMotion,useMotionPressure,useScrollFade,usePrivacyAnnotations}`、`config/{motion,locales}`、`lib/utils`、`utils/{duration,searchHighlight,text}`、`i18n/format.ts`
  - 样式：`styles/tokens/{primitive,semantic}.css`、`styles/markdown.css`、`styles/motion.css`、`QuickSearchPanel/style.css`、`assets/logo.svg`
- 样式：`scripts/build-desktop-ui-css.mjs` 用 Tailwind 4（与应用同一套 tokens 和 `@layer components`）编译 `styles/site-entry.css`，生成 `desktop-ui.generated.css`，并把所有全局规则（preflight、`:root` 变量、base 层）限定到 `.tai-ui` 里，不影响站点其余部分。站点自己的元素重置（`button`、`img`、`ul` 等）和同名的 `.composer-panel` 规则相应排除了 `.tai-ui` 内部。
- 改写的文件（标注 `SITE COPY` / `SITE ADAPTATION`）：
  - `styles/tailwind.body.css`：`tailwind.css` 从 `:root` 起原样照抄，只去掉开头的 @import（tailwindcss、markstream-vue、katex、vue-sonner 由入口文件处理或不需要）。
  - `SearchBar/style.site.css`、`ConversationReadingColumn.site.css`：应用里是 `<style scoped>`，这里把 `:deep(x)` 展开并挂到组件根类上，声明一字不改。
  - `src/components/desktop/MockSearchBar.vue`：照抄 `SearchBar/index.vue` 的模板和类名；Tiptap 不能在静态页里运行，所以编辑区画成 Tiptap 渲染出的 DOM（`.tiptap > p`，placeholder 用 `is-editor-empty` + `data-placeholder`），里面挂真正的 `AttachmentTagView` / `SkillTagView`。唯一新增的是一个 1.5px 的光标替身（颜色取 `--color-search-caret`）。
  - `src/components/desktop/MockFilePicker.vue`：`QuickSearchPanel` 依赖本地文件索引，无法运行；这里照抄它的模板，直接用真正的 ResultPanel / ResultItem / ResultShortcut，参数按 `useLayout` 在新窗口里算出的值：非紧凑模式默认网格视图（88px 方块、8px 间距、600 宽窗口 6 列）、引用模式的快捷键提示（未高亮时只有「↓ 选择 · Esc 关闭」，高亮后加「Enter / Tab 引用」）、「3 项」状态和「Ctrl + G 切换列表布局」。文件图标是代替系统图标的示例图（`public/img/file-icons/`）。
  - `src/components/desktop/KeyboardFlowWindow.vue`：按 `SearchView/index.vue` 的结构搭窗口——新窗口里文件/技能选择器放在输入框下方的 `#results` 插槽（`floatingPicker = false`）；发送后变成对话窗口，`AskUserApproval` 悬浮在 `composer-overlay` 里（`w-4/5 max-w-composer-overlay`，相对窗口宽 80%）。回答用 `AssistantMessagePart` 的外层结构 + `touchai-markdown`，段落是 markstream-vue 对一个段落节点输出的标记（`.paragraph-node`）。
- 桩模块（标注 `STUB for the website`）：`i18n/index.ts`（`t()` 读取从 `messages.ts` + `skillsMessages.ts` 抽出的真实 zh-CN 词典 `i18n/zh-CN.json`）、`app/api/diagnostics`（日志空操作）、`app/api/privacy`、`app/api/windows/{clipboard,notifications}`（空操作）、`stores/privacy.ts`（隐私过滤关闭）、`app/api/{agent/history,skills/catalog,tools/decisions}.ts` 与 `SearchBar/composables/useSkillAutocomplete.ts`（只有类型，字段名照搬 #920 契约）、`stubs/tiptap-core.ts`、`stubs/tiptap-vue-3.ts`（`NodeViewWrapper` 渲染成 Tiptap 的包裹元素）、`stubs/markstream-vue.ts`。`src/components/desktop/ssr-shim.ts` 给构建时渲染提供一个空的 `document` / `getComputedStyle`。
- 没法直接运行的：`SearchBar/index.vue`（Tiptap 编辑器 + 一整套 composables/store）、`QuickSearchPanel/index.vue`（本地文件索引、设置 store）、`ConversationPanel/index.vue`（虚拟列表、滚动管理、工具栏、Pinia store）、`MarkdownContent.vue`（markstream-vue 渲染器）——按上面的方式照抄模板。对话窗口顶部的工具栏（ConversationToolbar）没有画，只保留它占的 `pt-14` 留白。
- 04「随时都在的帮手」的批准卡片也换成了同一个 `AskUserApproval`（`SceneApproval.vue`，同样放在 `composer-overlay` 里）。请求内容按 `modules/tools/builtin/bash/create.io.ts` 的 `createBashApprovalRequest`：标题「命令执行确认」、命令第一行是 shell 名（macOS 为 Zsh，06 里 Windows 为 Git Bash）、最后一行是工作目录，按钮「批准 / 拒绝」。

### 06 全键盘演示流程（12 拍）

| # | 按键 | 窗口里发生了什么 | 源码 |
|---|---|---|---|
| 0 | — | 窗口未唤起 | — |
| 1 | `Alt`+`Space` | 唤起空白新窗口，显示 placeholder「搜索文件，或向 AI 提问…」 | `shortcut.rs`、`core/window/search/mod.rs` |
| 2 | `Shift`+`2`，拼音 `jidu` + `Space` | 输入 `@季度`，输入框下方展开文件选择器（网格），**此时没有任何高亮** | `useFileAutocomplete.ts` `FILE_TRIGGER`；`SearchView` 里 `autoSelectFirst = floatingPicker`，新窗口为 false |
| 3 | `↓` | 第一项「季度汇报-终稿.xlsx」高亮，提示变为「↑ ↓ 选择 · Enter / Tab 引用 · Esc 关闭」 | `autocomplete.ts` `handleAutocompleteKeyDown`；`QuickSearchPanel` `shortcuts` |
| 4 | `Tab` | `@季度` 变成文件引用标签（AttachmentTagView） | `completeFileReference` |
| 5 | `/` `P` `P` `T` | 输入 `/ppt`，技能选择器打开（未高亮，提示「↑ ↓ 选择 · Esc 关闭」） | `useSkillAutocomplete.ts` `SKILL_TRIGGER_PATTERN`；`SkillPickerPanel` `shortcuts` |
| 6 | `↓` | 高亮技能 pptx，提示加上「Enter / Tab 插入」 | `useSkillAutocomplete.ts` `moveHighlight` |
| 7 | `Tab` | 插入技能标签（SkillTagView） | `selectHighlighted` |
| 8 | 拼音 `zongjieyaodian` `，` `zuochengsanye` + `Space` | 输入「总结要点，做成三页」 | `searchInteraction.ts` `route` 跳过 `isComposing` |
| 9 | `Enter` | 发送：窗口变成对话（UserMessage：附件卡 + 技能 + 文字），`AskUserApproval` 出现在输入框上方 | `search.submit.queue` = `Enter` |
| 10 | `Enter` | 批准，卡片收起，回答出现 | `searchInteraction.ts`（待批准时 Enter → approve）、`AskUserApproval.vue` `handleKey` |
| 11 | `Alt`+`Space` | 收起窗口 | `core/window/search/mod.rs`（visible + focused → Hide） |

文件、技能（pptx，全局技能）与回答是示例数据；组件、类名、尺寸、文案和按键响应都来自 #920。

### 其他

- 「每件小事，都快一点」：删除「不用等她说完」卡片；「自带 Key，接入 12 家模型服务商」移到它的位置，变成宽卡：两行服务商 logo + 名称反向缓慢滚动，下方说明「模型升级链：难题自动换更强的模型。」网格依然铺满、没有空位。
- 下载：去掉 Tabs 下面的「V1.2.2 · 全部版本」一行。版本改成标题「下载 [logo] TouchAI」后面的白色小徽标；切换正式版 / Beta 时，徽标里每一位数字像计数器一样上下滚动（只有不同的位会动，依次错开 35ms）。「全部版本 →」放到三张平台卡下面居中，是一个半透明白底的细描边胶囊链接，正式版指向 Releases 列表，Beta 指向 v1.3.0-beta.5。卡片里的体积（如 30.0 MB）保留。
- 滚动提示：去掉白色圆形底（无背景、边框、阴影），只留下箭头，24px、中灰色 #7a7974，保留上下浮动和淡出。

## v15 调整

### 中英文切换与深色模式（照搬旧版官网）

切换按钮、切换动画和记忆方式全部来自旧版官网 `origin/main`（8207a25d）的 `apps/site/src/pages/index.astro`，代码原样复制后接到新导航里：

| 新站位置 | 旧站来源（origin/main `apps/site/src/pages/index.astro`） |
|---|---|
| `HomePage.astro` `<head>` 里的主题内联脚本（首屏前设置 `html[data-theme]` 和 `theme-color`） | 第 183–200 行，逐字照抄，只把深色的 `theme-color` 换成新站深色底色 `#121211` |
| 导航里的 `.lang-toggle`（地球图标 + 中/EN）、`.theme-toggle`（月亮/太阳），放在 GitHub 与「下载」之间 | 按钮标记与 CSS：第 419–460、601–640 行（`.lang-toggle`、`.theme-toggle`、`.interactive-click.is-pressing` 按下缩放 0.94、`.glimm-click-layer`） |
| `src/scripts/switches.ts` `setTheme` | 第 2870 行起：`touchai-theme`、aria-label「切换黑夜模式 / 切换白天模式」「Switch to dark/light mode」、`aria-pressed` |
| `src/scripts/switches.ts` `setLanguage` | 第 2536 行起：`touchai-language`、默认中文、同步 `<html lang>` 和 head 里的 title / description / og / twitter |
| `src/scripts/switches.ts` `playGlimmSweep` / `ensureGlimmController` | 第 3062–3142 行，逐字照抄：`glimm`（^0.3.1）的 berry 色带从左向右扫过（sweepMs 1320、outroMs 860、bandTight 0.78、peakAlpha 1.16、亮度深色 1.26 / 浅色 1.48、wave 1.34、ripple 1.24、waveSpeed 1.16、swell 1.1），**在色带最亮的中点（onMidpoint）才切换**主题或语言 |
| 点击处理（按下反馈 + 播放扫光） | 第 3145–3170 行；新站只给这两个开关加按下反馈，不给全站链接加 |

与旧站的唯一结构差异是语言：旧站在一个页面里用 `data-i18n` + 词典替换文字；新站为 SEO 生成两个真实页面（`/` 中文、`/en/` 英文，互相 `hreflang`，`x-default` 指向 `/`）。点击语言开关时仍然在当前页里原地切换、仍然在扫光中点完成：`switches.ts` 预先取回另一语言的页面，用 DOMParser 解析后和当前 DOM 并行遍历，同步文字节点和白名单属性（alt、aria-label、title、placeholder、content、href、src、data-question 等），再更新 head、`<html lang>`、`history.replaceState` 到 `/en/` 或 `/`，并写入 `touchai-language`。两份构建结构一致（测试要求不一致节点数为 0）；正在播放的动画文字（打字、计数、键盘演示）跳过，由各自脚本监听 `touchai:lang` 后按新语言继续。下次打开 `/` 时，如果保存的是英文，`<head>` 里的脚本在首屏前跳转到 `/en/`，不会闪一下中文。

深色模式：第一次访问跟随系统 `prefers-color-scheme`，之后记住用户的选择（与旧站相同，`touchai-theme`）。主题在 `<head>` 里、body 解析前就已确定，没有浅色闪烁。

### 英文首页

- `src/pages/en/index.astro` 渲染同一个 `HomePage`（`lang="en"`）；所有区块、示意窗口、alt、meta / OG / 结构化数据、下载和页脚都有英文版，文案在组件里以 `t('中文', 'English')` 成对书写（`src/i18n/site.ts`）。
- 照搬的 #920 Vue 组件（06 全键盘、04 批准卡片）使用 pr-920 自己的 en-US 词典：从 `messages.ts` / `skillsMessages.ts` / `textMap.ts` 抽出为 `vendor/desktop/i18n/en-US.json`、`textMap-en.json`，`i18n/index.ts` 桩按 `setSiteLocale()` 选择词典。英文示例数据：`Q3 Report-Final.xlsx`、`/pptx`、「summarize into 3 slides」，批准卡片的标题和按钮为应用自己的英文（Confirm command execution 等）。
- 概念页（`/concepts/*`）保持中文，导航里不显示语言开关。

### 深色主题

#920 还没有深色主题（`tokens/semantic.css`：以后的深色主题只需重写这一层），所以深色配色是推导出来的：

- `scripts/build-dark-theme.mjs` 读取 `site.css`，把每条含颜色的声明映射后写入 `src/styles/site-dark.generated.css`（`html[data-theme='dark']` 前缀）。映射在 OKLab 里做：中性色翻转亮度（纸面 `#fbfbfa` → `#191918`，浮起的白色卡片比底色亮一级 `#232323`，墨色 `#21201c` → `#eeede9`），浅色色调变成深色色调，强调色提亮（蓝 `#2d78fb` → `#408cff`），阴影加深。改了 `site.css` 的颜色后重新运行即可。
- 同一个映射也重写了 #920 的 primitive / semantic 色阶（限定在 `.tai-ui` 内），所以照搬的应用组件跟着变深。
- `src/styles/theme-dark.css` 是手调部分：场景壁纸、下载区和 Alt+Space 桌面的壁纸压暗；首屏极光在深色下改用加色发光（`Aurora.js` 监听 `touchai:theme`）。各区块共用同一个底色，区块之间没有色带。

### 字体

- 站点界面（中英文）都用 MiSans，子集按全部构建页面重新生成（含英文字形）。
- 示意窗口里：placeholder 和输入文字用 #920 的 `--font-sans`，其余文字用思源宋体（`--font-serif`，英文也用这一栈）；思源宋体子集同时扫描 `dist/index.html` 和 `dist/en/index.html`。
- 首屏标题字体（得意黑子集）加入英文标题「Bring AI a little closer」的字形：`python3 scripts/subset-hero-font.py SmileySans-Oblique.ttf "让AI离你再近一点Bring AI a little closer"`。
- 生成顺序：构建 → `subset-source-han-serif.py` → 再构建 → `subset-misans.py <MiSans lib/Normal> dist` → 把 `public/fonts/misans/*.woff2` 复制进 `dist`。

### 06 全键盘：窗口在中间出现，向上下两边展开

- 窗口在舞台（键盘上方的画面）垂直居中唤起；之后打开文件/技能选择器、变成对话窗口时，以中心为基准同时向上、向下展开（对应 `core/window/resize.rs` `centered_window_y`），时长和曲线用 #920 的 `SEARCH_SURFACE_MOTION`（卡片 320ms `cubic-bezier(0.4,0,0.2,1)`，选择器展开 380ms `cubic-bezier(0.22,1,0.36,1)`，`grid-template-rows` 0fr → 1fr）。
- 阴影：#920 的 `--shadow-main-window-lift` 是向下 18px 的投影，在应用里被透明原生窗口的边界裁掉；放在开阔的壁纸上就成了窗口下方的一条暗带。网站改为四周均匀的光晕（`0 0 50px`），所有示意窗口共用 `--shadow-window`。
- 同时去掉了 `.tai-ui` 根节点继承来的 `overflow: hidden`（来自 #920 的 body 规则），它把光晕裁成和窗口一样宽，形成窗口周围的硬边色块。
