# TouchAI 知识库扩展

把当前网页对象显式保存到本机 TouchAI。扩展只读取用户当前可见的内容，不调用平台
API，不拦请求，不在网页里加按钮。

## 已支持

| 站点 | 工具栏保存 | 选中文字后右键 |
| --- | --- | --- |
| LINUX DO | 主题或当前楼层 | 该楼层选段 |
| NodeSeek | 当前主题（页码只作阅读位置） | 楼层或主题内摘录 |
| V2EX | 主题 | 回复选段；无回复 ID 时标为主题内摘录 |
| X | 当前帖子或 Article | 该帖子/文章选段 |
| YouTube | 整部视频；带时间链接时保存时间点 | 「记下这个时刻」保存当前播放时间 |

标题、作者和正文只来自页面已渲染内容。图片和字幕不在首版保存范围内。

## 本地安装

1. 构建本机转发程序：
   `cargo build --manifest-path apps/desktop/src-tauri/Cargo.toml --bin touchai-native-host`
2. 在 Chrome 或 Edge 打开扩展管理页，启用开发者模式，选择「加载已解压的扩展」，
   指向本目录。
3. 扩展使用固定 ID `fckfppimcpioohhbkckaaoioaaiklalg`。在 TouchAI 设置 → 知识库
   → 浏览器扩展中可以注册当前用户的 Chrome/Edge 原生消息宿主；注册前
   `touchai-native-host.exe` 必须与 TouchAI 主程序在同一目录。安装包尚未自动携带
   该宿主程序，开发时用 `cargo build --bin touchai-native-host` 生成。
4. 先启动 TouchAI，再在网页点击扩展图标。桌面提交成功才会显示「已保存」；桌面未
   运行或未配对显示失败，不排队、不自动重试。

## 测试

```bash
pnpm --filter @touchai/browser-extension test
```

测试覆盖五站的对象键、楼层锚点、文章/视频/时间点、选段与拒绝路径；不访问真实站点，
也不代表真实登录态或原生收藏联动已验收。
