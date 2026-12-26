# Miniapps

Tracks [#229](https://github.com/TouchAI-org/TouchAI/issues/229).

Miniapp 是一个完整应用包。TouchAI 提供包导入、安装、权限审核、配置、更新和回滚，
以及搜索打开、会话插入和实例管理。应用开发和修改由 Agent 或外部开发工具完成；
设置页用于管理和使用应用。Windows 运行适配器要求
WebView2 156 或更新版本，其他平台暂不开放执行。完整首版仍在实现和验收中，
具体已完成项、原生验证范围和剩余能力见[实现状态](implementation-status.md)。

## 准备应用包

分发文件是 `.miniapp` 扩展名的 ZIP 包，其根目录采用以下布局。无须自己生成安装
UUID 或内容摘要，不能额外套一层目录：

```text
my-miniapp.miniapp
  manifest.json
  app/
    index.html
    assets/...
```

一个只注册独立工具的最小声明：

```json
{
    "manifestVersion": 1,
    "id": "local.my-tool",
    "name": "My tool",
    "version": "1.0.0",
    "hostApi": "^1.0.0",
    "runtime": { "kind": "html" },
    "permissions": [],
    "data": { "schemaVersion": 1 },
    "contributes": {
        "entries": [
            {
                "id": "main",
                "title": "My tool",
                "defaultMode": "standalone_tool",
                "modes": {
                    "standalone_tool": {
                        "entry": "index.html",
                        "instancePolicy": "reuse"
                    }
                }
            }
        ],
        "search": [
            {
                "id": "open",
                "entryId": "main",
                "mode": "standalone_tool",
                "keywords": ["my tool"],
                "accepts": []
            }
        ]
    }
}
```

`entry` 相对于 `app/`。HTML、CSS 和 JavaScript 都属于包资产；包内链接、
硬链接和不安全路径会被拒绝。每包最多 20 MiB、1,000 个资源条目。
目前宿主服务有 `storage.instance`、`storage.app`、`network.request`、`notifications.send`、
`files.select/read/release/export`、`theme.tokens` 和 `theme.snapshot`，版本均为 `1.0.0`。
会话应用还可使用 `conversation.publish` 服务；`ai.request` 提供逐次确认的 AI 请求。
`monitor.read` 提供后台监控的最后成功数据和状态。
`surface.open` 提供同一应用注册入口之间的打开请求。
`configuration.read` 和 `configuration.subscribe` 提供应用配置读取与变更订阅。
声明权限不会自动获得授权；必需服务不可用时拒绝安装。

三种形态按入口独立注册，应用可以只注册其中一种。挂件声明需要尺寸预设，
会话入口使用 `per_invocation`。完整字段、固定参数语义和主题变量见
[contracts.md](contracts.md)。独立工具不强制采用方形布局。

## 导入、安装与维护

1. 打开「设置 → 小程序 → 导入应用包」，选择一个 `.miniapp` 文件。宿主解包并校验
   完整声明与资产，成功后它作为待检查的应用包出现。取消不会写入数据。
2. 展开声明，查看入口、运行形态、申请权限和内容摘要。「检查入口」可以验证
   启动参数与固定参数，但不会运行 HTML。
3. 选择「安装」。宿主建立独立身份和不可变版本，默认停用。审核当前版本申请的
   权限后选择「授权并启用」，便可从注册入口或综合搜索打开。
4. Agent 可以修改并发布原应用的新版本；外部开发则重新打包并导入整个文件。
   已安装卡片中的「选择更新包」列出
   manifest ID 和数据 schemaVersion 匹配的候选。选择后点「更新应用」。
5. 「选择保留版本 → 回滚代码版本」切换代码。原有数据和其他保留版本继续存在。

Agent 的 miniapp 工具按完整应用维护声明和资产，通过原生草稿/发布契约更新原 appId，
并能打开已启用的注册入口。TouchAI 设置页不提供源码编辑器或用户草稿工作区。

会话中的完整 Artifact 可选择「另存为小程序」，指定名称和注册形态后保存为完整应用。
保存的是已展示 Artifact 经同一规则处理的源码，不复制当前表单或运行状态，
应用安装后默认停用，之后从「设置 → 小程序」审核并启用。发布失败时重试复用已保存的
草稿，不要求用户编辑源码，也不自动授予权限。

应用界面使用宿主提供的真实 TouchAI 组件。声明 `requires: {"ui.components":"^1.0.0"}`，
在 HTML 中准备 `<main id="app"></main>`，即可调用：

```js
touchai.ui.mount('#app', ({ h, ref, Button, Input }) => {
    const name = ref('');
    return () =>
        h('div', { class: 'p-4 space-y-4' }, [
            h(Input, {
                variant: 'filled',
                modelValue: name.value,
                'aria-label': 'Name',
                'onUpdate:modelValue': (value) => (name.value = value),
            }),
            h(Button, { variant: 'outline', onClick: () => {} }, () => 'Save'),
        ]);
});
```

`Button`、`Input`、`Switch`、`Badge` 直接从 `components/ui/` 编译；Vue 的 `h`、`ref`、
`computed` 也由宿主提供。样式使用同一 primitive/semantic tokens 和 motion 源文件。
滚动条样式和滚动时显示、空闲时隐藏的行为也直接复用 TouchAI，并遵循减少动画偏好。
无需 CDN、模板编译或复制控件 CSS。每文档最多八个挂载，返回的函数可以卸载，关窗自动释放。
控件运行在应用自身的隔离文档中，不获得 TouchAI DOM 或原生权限。

公共变量包括 `--touchai-color-canvas`、`--touchai-color-text`。
`touchai.theme.getSnapshot()` 返回冻结的
`{contractVersion,revision,mode,locale,reducedMotion,tokens}`；调用
`touchai.theme.subscribe(callback)` 订阅后续变化，并保存其返回函数以取消订阅。
每文档最多 32 个订阅，关窗自动释放。语言、主题和减少动画偏好变化不会重载文档，
保持应用的 `lang`、class 和交互状态，共享控件使用更新后的宿主 tokens。可在 `requires` 中声明
`"theme.snapshot": "^1.0.0"`；旧宿主不会静默忽略必需服务。
详见[主题验收](theme-acceptance.md)。

「已保存的实例」提供打开、暂停/恢复、置顶、尺寸预设和启动恢复。移动、调整尺寸及
关窗会合并保存位置，仍可显式选择「记住当前位置」。
会话实例从其原会话的「继续使用」恢复；重新读取历史不会自动执行代码。
重命名只修改本地显示名，更新和回滚保留该名称。复制创建新的停用应用，不复制
实例、状态或授权。「导出应用包」通过原生保存对话框生成一个可再次导入的 `.miniapp` 文件，
不包含用户数据和授权。数据管理中的 `.touchai` 备份包含数据库、小程序代码、
状态、所选文件、预设及草稿；保留旧的 `.db` 导入导出。恢复后所有小程序停用、
实例暂停，需重新审核权限和配置服务凭据。存在不同本地数据时会报冲突并保留它，
不会覆盖。详见[备份契约](backup-acceptance.md)。

参数表单中的「参数预设」可以保存调用参数和固定参数，选择预设后仍需要明确打开。
升级后不兼容的预设会保留并提示更新。「归档」会停止应用并撤销授权，保留代码、
实例和历史；「显示已归档应用」可以恢复它，恢复后需重新审核权限才能运行。

应用可通过 `contributes.settings: {schema, defaults?}` 声明配置表单，使用与入口参数
相同的受限 JSON Schema。在已安装卡片中打开「应用设置」编辑；校验失败或另一处
已保存时，表单保留输入，并提供显式重新加载。配置对应用可读，凭据应使用服务凭据库。
声明 `configuration:read` 和必需的配置服务后，`await touchai.configuration.read()`
返回冻结的 `{schemaDigest,generation,value}`。`await touchai.configuration.subscribe(callback)`
在交付初始值后返回取消订阅函数，随后交付完整新值，不重载运行界面或修改固定参数。
相同 schema 的版本共享用户覆盖值，各版本保留自己的默认值；schema 变化建立独立记录，
回滚可以恢复旧配置。配置随备份保存，复制和代码导出不包含配置。未填写必需字段时返回
`CONFIGURATION_REQUIRED`。可导入的[配置示例](examples/configurable-counter/manifest.json)
用于验证原生安装与三种界面的实时同步，详见[配置契约](configuration-proposal.md)。

可选顶层 `extensions` 为反向域名键下的静态 JSON 元数据，最多 16 个命名空间、16 KiB。
未知命名空间会保留在包和代码导出中，不会获得执行权限或新增宿主能力。

外部请求使用 `touchai.network.request({url, method?, body?})`，需要声明
`network:request` 和精确的 `network.origins`。原生宿主检查地址、权限、速率和大小，
拒绝重定向、私网及保留地址，返回状态码、正文和来源时间。
在应用的「服务凭据」中可以为当前版本、指定服务保存 Bearer 令牌；令牌保存在
Windows 系统凭据库，并绑定实际安装目录身份，HTML 应用无法直接读取。
新版本、复制的安装和恢复的备份需重新配置。详见 [HTTP 契约](network-acceptance.md)
和[凭据管理](credentials-acceptance.md)。

`touchai.notifications.send({body})` 使用宿主提供的应用名称发送通知，需要
`notifications:send`。每应用每分钟最多三次；返回成功表示系统接受提交，不代表用户已看到。

声明 `files:read` 后，`touchai.files.select()` 让用户通过系统对话框选择文件，返回
临时句柄、名称和大小。`files.read({handle,offset?,limit?})` 按最多 64 KiB 读取
base64 数据；不再需要时调用 `files.release({handle})`。每文件最多 1 MiB，每文档
最多八个句柄，关闭文档即失效。声明 `files:export` 后，
`files.export({name,data,encoding:'utf8'})` 可以导出最多 128 KiB；用户选择保存位置，
已有文件会保留并返回 `FILE_EXISTS`。取消选择返回 `null`。这些 API 不接受任意路径，
搜索栏明确选中的附件经宿主核对、缓存摘要验证和保存后，会以新句柄出现在
`touchai.input.files`，包含 `id`、`kind`、`handle`、`name`、`size`。应用需要声明
`files:read`，对应搜索入口需接受 `file` 或 `image`。保存的文件副本随实例和备份保留，
重新打开会生成新句柄。详见[文件契约](files-acceptance.md)和[搜索附件契约](search-files-acceptance.md)。

会话应用声明 `conversation:result` 后，可调用
`touchai.conversation.publish({submissionId:crypto.randomUUID(),text})` 将文字结果
保存在原会话。重试同一结果要复用提交 ID；同一 ID 的重复提交不会产生重复历史。
结果先由原生保存，再写入会话；中断后显式「继续使用」会补齐已保存结果。
每条最多 16,384 个 Unicode 字符 /32 KiB，每实例最多 64 条；结果按文字展示，
不会执行其中的 HTML 或发起 AI 请求。详见[结果发布契约](results-acceptance.md)。

声明 `ai:request` 后可调用 `touchai.ai.request({prompt}, {signal?})`，返回 `{text}`。
每次请求都由宿主显示应用名、完整请求和模型，用户确认后才在新会话运行；
原会话和编辑器不会自动成为输入。请求最多 8 KiB，最终文字最多 32 KiB，
全局同时一个请求，每应用每分钟三次，总期限三分钟。关闭、暂停或撤销授权会取消。
现有工具批准策略继续生效。详见 [AI 契约](ai-acceptance.md)。

声明 `surface:open` 后可调用
`touchai.surface.open({entryId,mode,arguments?,fixedBindings?},{signal?})`，
必需服务写为 `"surface.open":"^1.0.0"`。目标只能是同一应用当前版本注册的入口。
工具和挂件创建新的独立实例；会话形态显示宿主表单，让用户明确选择会话后保存引用。
成功返回 `{opened:true,mode}`，来源实例的状态、文件句柄、固定参数、后台监控和
自启动偏好不会隐式复制。需要交接的参数必须明确提供，目标契约会重新校验。
全局最多一个请求，每应用每分钟三次，总期限三分钟。取消、关闭、暂停或撤销来源
会结束待确认请求；原生提交开始后的取消为尽力而为，不会删除已创建的独立实例。
历史保存失败会明确报错，不自动重试创建另一份实例。详见[跨形态契约](surface-acceptance.md)。

入口声明 `monitor`、`monitors:run` 和 `network:request` 后，可以在已保存实例中
开启「后台监控」。URL 来自已校验的固定实例参数，只访问声明的 HTTPS 服务，
60 秒至一天一个周期。后台由原生宿主轮询，不运行额外 JavaScript 或 AI 请求。
`touchai.monitor.read()` 返回最后成功 JSON、来源/获取时间、最后错误和开关状态。
失败保留旧数据并退避；提醒只在条件从不满足变为满足时触发，还需 `notifications:send`。
关闭窗口后已开启的监控继续，暂停/禁用取消，完全退出 TouchAI 后停止。备份保留
历史读数，恢复后监控关闭。详见[监控契约](monitor-acceptance.md)。

原始包文件的后续修改不会影响导入副本或已安装版本。旧页面更新失败时先刷新；
中断操作、损坏版本和达到配额都会显示诊断。当前没有自动删除或清理数据的功能。
不要手工编辑 `app.json` 来启用执行或授予权限。

## 开发与验收资料

- [实现状态与验证证据](implementation-status.md)
- [同类产品应用包后缀调研](package-format-research.md)
- [契约和边界](contracts.md)
- [管理流程验收场景](management-acceptance.md)
- [持久化模型](persistence-proposal.md)
- [原生运行验收](native-runtime-acceptance.md)
- [早期原生隔离探针及后续验证范围](probes/native-isolation/README.md)

完整包样例位于 `docs/miniapps/examples/`，复用宿主控件并可打包为 `.miniapp` 后导入。
旧的 `components/miniapps/examples/` Storybook HTML 用于隔离兼容性回归，不作为应用 UI 范本。
可导入的[监控应用包](examples/monitors/README.md)演示股票阈值
和服务端重置状态；使用前需配置真实来源，未包含虚构的 tibo API 或行情数据。
