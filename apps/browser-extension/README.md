# TouchAI 浏览器扩展

把当前网页对象显式保存到本机 TouchAI。点击工具栏图标打开 TouchAI 弹窗，再点击「保存当前网页」。
扩展只读取用户当前可见的内容，不调用平台 API，不拦请求，不在网页里加按钮。
弹窗用思源宋体 SC 展示品牌与标题，站点以本地打包的图标网格分组显示，图标取自 Google Favicon 服务。打开弹窗时不会请求图标服务。

## 已支持

| 站点 | 工具栏保存 | 选中文字后右键 |
| --- | --- | --- |
| LINUX DO | 主题或当前楼层 | 该楼层选段 |
| NodeSeek | 当前主题（页码只作阅读位置） | 楼层或主题内摘录 |
| V2EX | 主题 | 回复选段；无回复 ID 时标为主题内摘录 |
| X | 当前帖子或 Article | 该帖子/文章选段 |
| YouTube | 整部视频 | 「记下这个时刻」保存当前播放时间 |

在扩展弹窗中点击「允许所有网站」，浏览器会请求 HTTP 和 HTTPS 网站权限，以便后续新增平台无需逐站申请。
扩展仍只在已支持站点响应用户的明确操作，不自动扫描网页。收藏接管从用户手动点击站内收藏开始，确认当前对象保存成功后才会录入，仍待逐站验收。
在已授权的 LINUX DO、NodeSeek、V2EX 和 X 详情页，无选区时可右键保存指向的整条回复。

标题、作者和正文只来自页面已渲染内容。图片和字幕不在首版保存范围内。

## 本地安装（Windows）

1. 安装含原生宿主的 TouchAI 构建。开发时从仓库根目录运行 `pnpm tauri dev`，构建程序
   会将宿主放入桌面端随附工具资源。
2. 在 Chrome 或 Edge 打开扩展管理页，启用开发者模式，选择「加载已解压的扩展」，
   指向本目录。
3. 扩展使用固定 ID `fckfppimcpioohhbkckaaoioaaiklalg`。在 TouchAI 设置 → 知识库
   → 浏览器扩展中注册当前 Windows 用户的 Chrome／Edge 原生消息宿主。注册会校验
   随附的 `tools/native-host/touchai-native-host.exe` 与工具清单是否匹配。
4. 先启动 TouchAI，再在网页点击扩展图标并选择「保存当前网页」。桌面提交成功才会显示「已保存」；桌面未
   运行或未配对显示失败，不排队、不自动重试。

## 测试

```bash
pnpm --filter @touchai/browser-extension test
```

测试覆盖五站的对象键、楼层锚点、文章/视频/时间点、选段与拒绝路径；不访问真实站点，
也不代表真实登录态或原生收藏接管已验收。

已安装 Chrome 和 Edge 时，可以从仓库根目录运行离线回执测试。测试范围和实站证据见
[收藏接管验证记录](../../docs/knowledge-collection-hook-evidence.md)。

```bash
node --test apps/desktop/tests/browser-extension/native-bookmark-confirmation.browser.js
```
