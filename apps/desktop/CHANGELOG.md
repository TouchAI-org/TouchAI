# 更新日志

## [1.3.0](https://github.com/TouchAI-org/TouchAI/compare/v1.2.2...v1.3.0) (2026-12-30)


### Features

* **agent-service:** translate unified reasoning level in providers ([#561](https://github.com/TouchAI-org/TouchAI/issues/561)) ([99d5406](https://github.com/TouchAI-org/TouchAI/commit/99d54063a32d6b94b07920bbfb9154e071b02c0a))
* **agent:** add durable context compaction and cache-aware requests ([#762](https://github.com/TouchAI-org/TouchAI/issues/762)) ([a365029](https://github.com/TouchAI-org/TouchAI/commit/a36502976473dcec814a1446e21c2075e9696ea8))
* **agent:** queue and steer messages during a run ([#796](https://github.com/TouchAI-org/TouchAI/issues/796)) ([3e3c556](https://github.com/TouchAI-org/TouchAI/commit/3e3c5560e3a697472cb38ced8d1feca4984759cf))
* **agent:** separate task runtime ownership and progress writes ([#736](https://github.com/TouchAI-org/TouchAI/issues/736)) ([31fe710](https://github.com/TouchAI-org/TouchAI/commit/31fe71014d1f0f4c2ada2fa7d43ca85cd892ea98))
* **agent:** stream tool call results through unified message parts ([#571](https://github.com/TouchAI-org/TouchAI/issues/571)) ([a4bcbdc](https://github.com/TouchAI-org/TouchAI/commit/a4bcbdc6107c53bd59840fab6526b2887bd8a2c3))
* **analytics:** add in-memory product analytics foundation ([#711](https://github.com/TouchAI-org/TouchAI/issues/711)) ([1d86b23](https://github.com/TouchAI-org/TouchAI/commit/1d86b23451ab56df878bb3054eed349c93ae688b))
* **analytics:** batch native events to R2 ([#729](https://github.com/TouchAI-org/TouchAI/issues/729)) ([7f0911c](https://github.com/TouchAI-org/TouchAI/commit/7f0911c7d8bc1239810828de5284f2080afeeb52))
* **analytics:** complete product surface and MCP analytics ([#717](https://github.com/TouchAI-org/TouchAI/issues/717)) ([d8deed2](https://github.com/TouchAI-org/TouchAI/commit/d8deed2d3b0e4ab504d9ae27dd81ba8d95c66f93))
* **analytics:** instrument agent request, tool and approval lifecycle ([#714](https://github.com/TouchAI-org/TouchAI/issues/714)) ([8431256](https://github.com/TouchAI-org/TouchAI/commit/843125646789dda6a03731d0821630fddb66b1ad))
* **chat:** collapse completed work ([#906](https://github.com/TouchAI-org/TouchAI/issues/906)) ([c059a87](https://github.com/TouchAI-org/TouchAI/commit/c059a8782fca6cf2a734e5700091196d10524df5))
* **computer-use:** add desktop drivers and persistent activity feedback ([#730](https://github.com/TouchAI-org/TouchAI/issues/730)) ([1d22b62](https://github.com/TouchAI-org/TouchAI/commit/1d22b62bd3574faa18b152bc28dc47c5b274d46f))
* **conversation:** add adjustable reading width ([#803](https://github.com/TouchAI-org/TouchAI/issues/803)) ([4de351c](https://github.com/TouchAI-org/TouchAI/commit/4de351cbdf76506b4fe245f5ce4278dfdcf57549))
* **desktop:** add previewable message rail ([#716](https://github.com/TouchAI-org/TouchAI/issues/716)) ([05c3b1a](https://github.com/TouchAI-org/TouchAI/commit/05c3b1a0be0ceb4686135f85c2db4d85c372f016))
* **desktop:** bind model operations and preserve assistant originals ([#901](https://github.com/TouchAI-org/TouchAI/issues/901)) ([72bd8fe](https://github.com/TouchAI-org/TouchAI/commit/72bd8fe68fb8c9f95ebc584c3fca20b9d9382ca3))
* **desktop:** complete keybinding customization rollout ([#443](https://github.com/TouchAI-org/TouchAI/issues/443)) ([0f6f936](https://github.com/TouchAI-org/TouchAI/commit/0f6f936f5ac86c2eed2c2a7b65cd1040c5332f25))
* **desktop:** preserve interleaved reasoning and output progress ([#556](https://github.com/TouchAI-org/TouchAI/issues/556)) ([16f6e8c](https://github.com/TouchAI-org/TouchAI/commit/16f6e8c135a1f8139ad1b23fb159fba47a18e8e2))
* **desktop:** refine session status reminder summaries ([#446](https://github.com/TouchAI-org/TouchAI/issues/446)) ([18fa3df](https://github.com/TouchAI-org/TouchAI/commit/18fa3df65c3b886dc8b55ed1504ba414178dfd82))
* **desktop:** refine shared storage cleanup and settings startup ([#1033](https://github.com/TouchAI-org/TouchAI/issues/1033)) ([d877359](https://github.com/TouchAI-org/TouchAI/commit/d877359161e8184f16adb7321933389f8e4c7b2d))
* **desktop:** smooth main window corners and make conversation text resizable ([#1021](https://github.com/TouchAI-org/TouchAI/issues/1021)) ([f32bf5e](https://github.com/TouchAI-org/TouchAI/commit/f32bf5ee2f0d44a6c5a140cc190bf698866e1d7d))
* **desktop:** support adaptive tool timeouts ([#409](https://github.com/TouchAI-org/TouchAI/issues/409)) ([76c3e3e](https://github.com/TouchAI-org/TouchAI/commit/76c3e3ed6f2dee97e5ca82b5a2910b584c7caa57))
* **desktop:** unify restrained interaction motion ([#564](https://github.com/TouchAI-org/TouchAI/issues/564)) ([03d1119](https://github.com/TouchAI-org/TouchAI/commit/03d111920398d474e3845a85453c41c6112e0bb2))
* **logging:** add a batched structured log core ([#665](https://github.com/TouchAI-org/TouchAI/issues/665)) ([acbdb4a](https://github.com/TouchAI-org/TouchAI/commit/acbdb4a2be3caad84a4aa911852247d6bf1261b3))
* **logging:** add crash records and diagnostic bundles ([#669](https://github.com/TouchAI-org/TouchAI/issues/669)) ([e62f444](https://github.com/TouchAI-org/TouchAI/commit/e62f444576362d36506c86b04b0087855298054f))
* **logging:** correlate frontend, ipc and rust traces ([#668](https://github.com/TouchAI-org/TouchAI/issues/668)) ([302ca6f](https://github.com/TouchAI-org/TouchAI/commit/302ca6ff57e52d0d1b002ee60cb69c4de6b3ecc1))
* **models:** add typed model operations and native agent image output ([#900](https://github.com/TouchAI-org/TouchAI/issues/900)) ([bf7ba45](https://github.com/TouchAI-org/TouchAI/commit/bf7ba452508600dabc5b8dd64e67bf9af850cace))
* **privacy:** integrate local masking and reviewable records ([#826](https://github.com/TouchAI-org/TouchAI/issues/826)) ([05a91bd](https://github.com/TouchAI-org/TouchAI/commit/05a91bd87b8aa95fb9c97b561efd5d7aaaf61597))
* **providers:** add Magpie gateway ([#558](https://github.com/TouchAI-org/TouchAI/issues/558)) ([51e2ea2](https://github.com/TouchAI-org/TouchAI/commit/51e2ea2728b524b02bb5d823044e39e9a1847892))
* **search-view:** add keep-visible shortcut and compact toolbar hints ([#1037](https://github.com/TouchAI-org/TouchAI/issues/1037)) ([d360049](https://github.com/TouchAI-org/TouchAI/commit/d360049d3d261c498cdc93bf0851374b89f2baef))
* **search-view:** keep window visible when app loses focus ([#1029](https://github.com/TouchAI-org/TouchAI/issues/1029)) ([5e11a46](https://github.com/TouchAI-org/TouchAI/commit/5e11a4684fcbbb67af72c13bb91a6e6b1d667ade))
* **search:** add DeepSeek search provider with source cards and inline citations ([#582](https://github.com/TouchAI-org/TouchAI/issues/582)) ([87c5a91](https://github.com/TouchAI-org/TouchAI/commit/87c5a914fa9f922431f702543f3a5a73923ceb8e))
* **search:** add path references, folder search and bounded images ([#798](https://github.com/TouchAI-org/TouchAI/issues/798)) ([ae6aadc](https://github.com/TouchAI-org/TouchAI/commit/ae6aadc68610c8d320678ce2e42e380191a015ab))
* **search:** add provider routing and engine-backed page reading ([#814](https://github.com/TouchAI-org/TouchAI/issues/814)) ([a47119b](https://github.com/TouchAI-org/TouchAI/commit/a47119b3c5c340a532a44d720aec870a58147e36))
* **search:** name skill and file shortcuts in the placeholder ([#821](https://github.com/TouchAI-org/TouchAI/issues/821)) ([c45b67b](https://github.com/TouchAI-org/TouchAI/commit/c45b67b8942ccea4f24988acca43b58a2caa593b))
* **search:** unify result panels and inline file and Skill completion ([#784](https://github.com/TouchAI-org/TouchAI/issues/784)) ([3aa6265](https://github.com/TouchAI-org/TouchAI/commit/3aa6265145c4c8e2cac640c0698c9998c6e9cf47))
* **search:** unlock keyless quota for Tavily, Exa and Firecrawl ([#589](https://github.com/TouchAI-org/TouchAI/issues/589)) ([d9891bb](https://github.com/TouchAI-org/TouchAI/commit/d9891bb6714d47642f60bbf3b6a688426a312ee1))
* **settings:** add animation speed and automatic motion reduction ([#754](https://github.com/TouchAI-org/TouchAI/issues/754)) ([3e70e4d](https://github.com/TouchAI-org/TouchAI/commit/3e70e4db1038dc0600e4746b23ba23f54bf41496))
* **settings:** establish single-owner settings service ([#734](https://github.com/TouchAI-org/TouchAI/issues/734)) ([aae4b08](https://github.com/TouchAI-org/TouchAI/commit/aae4b0809a19e322a2d50fc59bcb4a95f5965db1))
* **settings:** refine settings experience and update reminders ([#579](https://github.com/TouchAI-org/TouchAI/issues/579)) ([1b81800](https://github.com/TouchAI-org/TouchAI/commit/1b8180052a2bdd57c82a920a4a71725b9dfaf471))
* **skills:** add scoped discovery and private skill execution ([#783](https://github.com/TouchAI-org/TouchAI/issues/783)) ([e100d6d](https://github.com/TouchAI-org/TouchAI/commit/e100d6d3a8c31e154a7f4654bbcd659d265dc982))
* **storage:** add granular cleanup, scoped backups and recoverable data operations ([#802](https://github.com/TouchAI-org/TouchAI/issues/802)) ([fe1c550](https://github.com/TouchAI-org/TouchAI/commit/fe1c5505552976bfc7e0c6e8347e316269745197))
* stream text with blur in and show remote images ([#1023](https://github.com/TouchAI-org/TouchAI/issues/1023)) ([7d3f251](https://github.com/TouchAI-org/TouchAI/commit/7d3f251aa04ec4a0f5cacfc838dd834d89018eb6))
* **updater:** harden update recovery and release delivery ([#776](https://github.com/TouchAI-org/TouchAI/issues/776)) ([c6fb073](https://github.com/TouchAI-org/TouchAI/commit/c6fb07391d576d3b4e8ad453af4b3ac863a294f0))
* **updater:** show changelog across skipped releases ([#795](https://github.com/TouchAI-org/TouchAI/issues/795)) ([b8e853d](https://github.com/TouchAI-org/TouchAI/commit/b8e853df4e0215073466c79bbd3f595e0f3f9c3b))
* **usage:** add local usage, cost, and timing ledger ([#578](https://github.com/TouchAI-org/TouchAI/issues/578)) ([79e2422](https://github.com/TouchAI-org/TouchAI/commit/79e2422c31a2bd6da9ce720f4fcb95c86194f55a))


### Bug Fixes

* **agent-service:** match namespaced model ids and prefer upstream metadata ([#576](https://github.com/TouchAI-org/TouchAI/issues/576)) ([57dcce1](https://github.com/TouchAI-org/TouchAI/commit/57dcce15b9391a0f27b8095d5336c5639eb7791c))
* **agent:** show the retry status inside the pending answer ([#838](https://github.com/TouchAI-org/TouchAI/issues/838)) ([fa680cf](https://github.com/TouchAI-org/TouchAI/commit/fa680cfc50076358dc2a0c764a516a4fda41d0f1))
* **analytics:** suppress collection in automated environments ([#799](https://github.com/TouchAI-org/TouchAI/issues/799)) ([86e06d9](https://github.com/TouchAI-org/TouchAI/commit/86e06d93dac2ed977570639a5e06b1c5e93685d9))
* **assets:** try another CDN when font bytes are invalid ([#687](https://github.com/TouchAI-org/TouchAI/issues/687)) ([76ca085](https://github.com/TouchAI-org/TouchAI/commit/76ca08528cdb5e34d8657bd08adc9488a439e8a0))
* **bash:** keep newer cancellation registration after stale completion ([#708](https://github.com/TouchAI-org/TouchAI/issues/708)) ([4140ab5](https://github.com/TouchAI-org/TouchAI/commit/4140ab5fd031f1c5fda9a35ed030f0fa20cf2943))
* **browser:** ask once per browser operation ([#800](https://github.com/TouchAI-org/TouchAI/issues/800)) ([2092e06](https://github.com/TouchAI-org/TouchAI/commit/2092e060182fdafb8a13b51e16afb91fe6ac0a81))
* **build:** bound the bundled rtk download and keep build output UTF-8 ([#732](https://github.com/TouchAI-org/TouchAI/issues/732)) ([80a25f2](https://github.com/TouchAI-org/TouchAI/commit/80a25f236263e1a5f467726156c1e76a6da676b7))
* **ci:** isolate WebDriver ports for desktop smoke workers ([#987](https://github.com/TouchAI-org/TouchAI/issues/987)) ([56cc01c](https://github.com/TouchAI-org/TouchAI/commit/56cc01c14c8c46a1e0df1c817d374daef06e58fa))
* **ci:** match coverage paths against the repository root ([#660](https://github.com/TouchAI-org/TouchAI/issues/660)) ([55e71e9](https://github.com/TouchAI-org/TouchAI/commit/55e71e9576cbadb1459e8a1b0f99195027539ac8))
* **ci:** preserve quoted arguments when spawning release commands ([#647](https://github.com/TouchAI-org/TouchAI/issues/647)) ([db839b6](https://github.com/TouchAI-org/TouchAI/commit/db839b6148e924af3a48be11c83f394f67744193))
* **ci:** resolve the Windows pnpm shim before release commands ([#1004](https://github.com/TouchAI-org/TouchAI/issues/1004)) ([d46af5e](https://github.com/TouchAI-org/TouchAI/commit/d46af5e182375b4b09f34c835bdfa17cae84980d))
* **ci:** stabilize UI preview and patch coverage ([#770](https://github.com/TouchAI-org/TouchAI/issues/770)) ([1b6d2d7](https://github.com/TouchAI-org/TouchAI/commit/1b6d2d759096050914beb758e1948779cac7afda))
* **clipboard:** decode extensionless images by file content ([#683](https://github.com/TouchAI-org/TouchAI/issues/683)) ([8f3b6da](https://github.com/TouchAI-org/TouchAI/commit/8f3b6dadda5cb4e1a0170b3d551031bf516f4044))
* **clipboard:** decode file URLs into native paths ([#674](https://github.com/TouchAI-org/TouchAI/issues/674)) ([ef1292c](https://github.com/TouchAI-org/TouchAI/commit/ef1292c9b2c7336ee365b462a974bcd1d6c94db5))
* **clipboard:** include native image layout in cache identity ([#662](https://github.com/TouchAI-org/TouchAI/issues/662)) ([b778523](https://github.com/TouchAI-org/TouchAI/commit/b778523494b178ae7b1489ffbcc7161844786ceb))
* **clipboard:** preserve visible HTML with fractional opacity ([#658](https://github.com/TouchAI-org/TouchAI/issues/658)) ([800a34f](https://github.com/TouchAI-org/TouchAI/commit/800a34fa7890a8b3686ec3ef631727bce446daaa))
* **coverage:** measure only the files the report can contain ([#677](https://github.com/TouchAI-org/TouchAI/issues/677)) ([2442fc6](https://github.com/TouchAI-org/TouchAI/commit/2442fc69ec5ab6edaef4e7cd8fd7fd2a4ad8850e))
* **deps:** remediate dompurify and zod advisories ([#652](https://github.com/TouchAI-org/TouchAI/issues/652)) ([41b841f](https://github.com/TouchAI-org/TouchAI/commit/41b841f10efaeaab5544b2782ba85a82d6f66167))
* **desktop:** draw window borders on content with native gray ([#765](https://github.com/TouchAI-org/TouchAI/issues/765)) ([2467ac1](https://github.com/TouchAI-org/TouchAI/commit/2467ac1217cb7ccdc903073966ac597624c4bdf2))
* **desktop:** hide idle scrollbars and soften active thumbs ([#815](https://github.com/TouchAI-org/TouchAI/issues/815)) ([f30acf0](https://github.com/TouchAI-org/TouchAI/commit/f30acf0984d988e9bd57a272c9f6be5949f0e823))
* **desktop:** identify model requests with the TouchAI user agent ([#888](https://github.com/TouchAI-org/TouchAI/issues/888)) ([5830380](https://github.com/TouchAI-org/TouchAI/commit/58303807ca3f05d7212404c635bf5b6db440313b))
* **desktop:** install the e2e bridge when no surface commit is pending ([#1005](https://github.com/TouchAI-org/TouchAI/issues/1005)) ([ea68064](https://github.com/TouchAI-org/TouchAI/commit/ea6806405e94a67f330ce04174f81d969c0c25ab))
* **desktop:** leave maximized surface when exiting a conversation ([#839](https://github.com/TouchAI-org/TouchAI/issues/839)) ([2e2c58f](https://github.com/TouchAI-org/TouchAI/commit/2e2c58f765ffda64654f17907cb56faedea8251d))
* **desktop:** rebuild a cleaned attachment cache before reusing its row ([#836](https://github.com/TouchAI-org/TouchAI/issues/836)) ([4844030](https://github.com/TouchAI-org/TouchAI/commit/48440305965e8058e44dca22ccaa640c2303d6c9))
* **desktop:** restore rounded window corners on Linux ([#629](https://github.com/TouchAI-org/TouchAI/issues/629)) ([21e261a](https://github.com/TouchAI-org/TouchAI/commit/21e261a1343087d7dc75414dbb46a12a98630da6))
* **desktop:** resume conversation follow when the bottom is reached during streaming ([#825](https://github.com/TouchAI-org/TouchAI/issues/825)) ([d3069db](https://github.com/TouchAI-org/TouchAI/commit/d3069dbdc3fc67cade0d0634bfd6b683c051830b))
* **desktop:** reuse app vite plugins in layout harness ([#840](https://github.com/TouchAI-org/TouchAI/issues/840)) ([#847](https://github.com/TouchAI-org/TouchAI/issues/847)) ([2273d21](https://github.com/TouchAI-org/TouchAI/commit/2273d21dca3cf8586438338b87e2ee5cd174bc37))
* **desktop:** ship 2-minute Bash default and ignore below-min timeout suggestions ([#574](https://github.com/TouchAI-org/TouchAI/issues/574)) ([41d45ef](https://github.com/TouchAI-org/TouchAI/commit/41d45efd1a17c7aea24c839052a0f21acd59c356))
* **desktop:** unify window chrome across platforms ([#744](https://github.com/TouchAI-org/TouchAI/issues/744)) ([e9d1dd5](https://github.com/TouchAI-org/TouchAI/commit/e9d1dd59a9d85d37691ebafc93535ff20d53ccb6))
* **logging:** keep provider bodies and mcp secrets out of logs ([#664](https://github.com/TouchAI-org/TouchAI/issues/664)) ([ad77c34](https://github.com/TouchAI-org/TouchAI/commit/ad77c340ee70b85feef84d83c7f1e592f94a4773))
* **logging:** redact built-in tool audit payloads ([#670](https://github.com/TouchAI-org/TouchAI/issues/670)) ([ec114b4](https://github.com/TouchAI-org/TouchAI/commit/ec114b43ff0b3faa7f319a4095f17efebc775355))
* **release:** bundle Linux RPM with an RPM-safe version ([#573](https://github.com/TouchAI-org/TouchAI/issues/573)) ([94442bf](https://github.com/TouchAI-org/TouchAI/commit/94442bf87d9b30a59b84310baaf981739f07b623))
* **search-view:** prevent tool output overlap ([#1025](https://github.com/TouchAI-org/TouchAI/issues/1025)) ([ea0f387](https://github.com/TouchAI-org/TouchAI/commit/ea0f387075404eadb451c09f3425f621c3ee554d))
* **search:** invalidate caches for subsecond file changes ([#685](https://github.com/TouchAI-org/TouchAI/issues/685)) ([c50eeb4](https://github.com/TouchAI-org/TouchAI/commit/c50eeb4868c9358d300795943ac68a737b622d23))
* **search:** preserve window pin intent after native updates ([#807](https://github.com/TouchAI-org/TouchAI/issues/807)) ([eb677b5](https://github.com/TouchAI-org/TouchAI/commit/eb677b585e76aa6ddd08ec02f18649f54b296d57))
* **search:** stop source favicon flickering during streaming output ([#585](https://github.com/TouchAI-org/TouchAI/issues/585)) ([9a64456](https://github.com/TouchAI-org/TouchAI/commit/9a644560887df4cad07dd536c90493bbe7baa976))
* **settings:** keep MCP server cards legible in narrow panels ([#1038](https://github.com/TouchAI-org/TouchAI/issues/1038)) ([ceec8b9](https://github.com/TouchAI-org/TouchAI/commit/ceec8b9d517e8768f381f65e601c9d20ef14470a))
* **settings:** preserve drag and click interactions in settings window ([#562](https://github.com/TouchAI-org/TouchAI/issues/562)) ([d0c9ecd](https://github.com/TouchAI-org/TouchAI/commit/d0c9ecd272cfb53c78d9f658eed05cb06bd1a5c3))
* **settings:** unblock shortcut changes when the saved shortcut is occupied ([#1043](https://github.com/TouchAI-org/TouchAI/issues/1043)) ([d6afa58](https://github.com/TouchAI-org/TouchAI/commit/d6afa586996d3d47ab86adf73d32b920f52074c8))
* **startup:** exit unattended initialization failures without modal hangs ([#808](https://github.com/TouchAI-org/TouchAI/issues/808)) ([8e7ac8b](https://github.com/TouchAI-org/TouchAI/commit/8e7ac8b37a5618cacd1af3c466b039d40b81c5ff))
* **system:** reject bundled binary with mismatched digest ([#705](https://github.com/TouchAI-org/TouchAI/issues/705)) ([0e78766](https://github.com/TouchAI-org/TouchAI/commit/0e787669292e18bac858f1e1a3b015fc17778239))
* **test:** stabilize storage cleanup range filtering ([#997](https://github.com/TouchAI-org/TouchAI/issues/997)) ([3a636d9](https://github.com/TouchAI-org/TouchAI/commit/3a636d946966cc844e96e58798114486fa87cbb9))
* **test:** stabilize visual capture and layout readiness ([#969](https://github.com/TouchAI-org/TouchAI/issues/969)) ([f1493a6](https://github.com/TouchAI-org/TouchAI/commit/f1493a60c37ffae30969d0178909047f8458e38e))
* **test:** use the default timeout for bundled ripgrep ([#985](https://github.com/TouchAI-org/TouchAI/issues/985)) ([f55de17](https://github.com/TouchAI-org/TouchAI/commit/f55de1700601721e3e734bf959861c990da2ad3d))
* **test:** wait for notification stack expansion ([#984](https://github.com/TouchAI-org/TouchAI/issues/984)) ([38d1e11](https://github.com/TouchAI-org/TouchAI/commit/38d1e118430ec57e64541999bbca869f2bda9647))
* **ui:** align fallback code block line numbers ([#1027](https://github.com/TouchAI-org/TouchAI/issues/1027)) ([3b20685](https://github.com/TouchAI-org/TouchAI/commit/3b206853ce500829fca275800b3ceb24a6a89066))
* **ui:** generate images through the normal composer ([#902](https://github.com/TouchAI-org/TouchAI/issues/902)) ([04b8947](https://github.com/TouchAI-org/TouchAI/commit/04b894790fe7c87b91002273338d14f64811ce5b))
* **ui:** keep image settings visible with search overlays ([#1020](https://github.com/TouchAI-org/TouchAI/issues/1020)) ([f2a60b0](https://github.com/TouchAI-org/TouchAI/commit/f2a60b0da92357a15fb515afa916a630f1f2add3))
* **ui:** paint the shipped serif and centre dialogs ([#640](https://github.com/TouchAI-org/TouchAI/issues/640)) ([9fd936a](https://github.com/TouchAI-org/TouchAI/commit/9fd936a65cc7149527a6483565c9c66e978887cd))
* **ui:** restore conversation styles while retaining compaction ([#781](https://github.com/TouchAI-org/TouchAI/issues/781)) ([fee7c76](https://github.com/TouchAI-org/TouchAI/commit/fee7c76f4a1fb44ad487fdb4fb2235d8ff1d199a))
* **updates:** let only the current check write updater state ([#830](https://github.com/TouchAI-org/TouchAI/issues/830)) ([f5cc329](https://github.com/TouchAI-org/TouchAI/commit/f5cc329eddf0a676dc3334bfe38c7824d4e50886))
* **updates:** report delta transfers and keep dialog actions visible ([#887](https://github.com/TouchAI-org/TouchAI/issues/887)) ([8a609e8](https://github.com/TouchAI-org/TouchAI/commit/8a609e809672eba9ae5bf59b0e5d61274d7b5977))
* **updates:** settle a failed channel switch and check write order ([#850](https://github.com/TouchAI-org/TouchAI/issues/850)) ([de0ccea](https://github.com/TouchAI-org/TouchAI/commit/de0ccea786cc88ef73dd75dda4d6fa77b8156466))
* **widget:** persist the full widget snapshot through history ([#832](https://github.com/TouchAI-org/TouchAI/issues/832)) ([ab7c95a](https://github.com/TouchAI-org/TouchAI/commit/ab7c95a1824083e168acc243ec140673462bd3cf))
* **window:** contain Settings chrome and soften shared borders ([#782](https://github.com/TouchAI-org/TouchAI/issues/782)) ([0013ee1](https://github.com/TouchAI-org/TouchAI/commit/0013ee1bd46245374c1ba795d5dcb8633623bcc7))
* **window:** keep the search surface transparent and warm after idle ([#828](https://github.com/TouchAI-org/TouchAI/issues/828)) ([1628e54](https://github.com/TouchAI-org/TouchAI/commit/1628e5434af44494fc4bbafc54b09e50c334e459))
* **window:** recover from WebView2 renderer failures ([#748](https://github.com/TouchAI-org/TouchAI/issues/748)) ([58941a6](https://github.com/TouchAI-org/TouchAI/commit/58941a654e82caf35c81aff20201951bb1dd240b))


### Performance

* **agent:** reduce shell and tool execution latency ([#883](https://github.com/TouchAI-org/TouchAI/issues/883)) ([a387da8](https://github.com/TouchAI-org/TouchAI/commit/a387da85c27720fd3f26610636b06e763a766109))
* **desktop:** improve startup, streaming and conversation rendering ([#692](https://github.com/TouchAI-org/TouchAI/issues/692)) ([4d69d78](https://github.com/TouchAI-org/TouchAI/commit/4d69d78c17c4fd7073b3ae3143bff244ce023364))

## [1.2.2](https://github.com/TouchAI-org/TouchAI/compare/v1.2.1...v1.2.2) (2026-10-07)


### Bug Fixes

* **e2e:** enable WebView2 remote debugging for Windows CI ([#522](https://github.com/TouchAI-org/TouchAI/issues/522)) ([b115814](https://github.com/TouchAI-org/TouchAI/commit/b1158146762299d7324d3295a6bb572d387af82d))
* **release:** prune orphaned R2 release assets ([#507](https://github.com/TouchAI-org/TouchAI/issues/507)) ([5f269d0](https://github.com/TouchAI-org/TouchAI/commit/5f269d0accc17184d5c2a593e5d91df58daedbea))
* **release:** skip empty scheduled nightly releases ([#505](https://github.com/TouchAI-org/TouchAI/issues/505)) ([2c154b6](https://github.com/TouchAI-org/TouchAI/commit/2c154b6eb2f24c4df9eae1419b94471c8c4e1dbd))

## [1.2.1](https://github.com/TouchAI-org/TouchAI/compare/v1.2.0...v1.2.1) (2026-06-29)


### Bug Fixes

* **clipboard:** sanitize rich clipboard content ([#473](https://github.com/TouchAI-org/TouchAI/issues/473)) ([36ab91c](https://github.com/TouchAI-org/TouchAI/commit/36ab91c20d2e7f82db81612a48e921b31cd68c2c))
* **desktop:** remove expired Xiaomi activity support ([#472](https://github.com/TouchAI-org/TouchAI/issues/472)) ([ba8011f](https://github.com/TouchAI-org/TouchAI/commit/ba8011fe21a47044fba52b128b85ecd0ef107d58))
* **desktop:** stabilize frontend dependency upgrade ([#475](https://github.com/TouchAI-org/TouchAI/issues/475)) ([fa38949](https://github.com/TouchAI-org/TouchAI/commit/fa389492dac9396cca00140dbc628cd8f0d0572d))
* **http-scope:** allow explicit port numbers in HTTP URL patterns ([#498](https://github.com/TouchAI-org/TouchAI/issues/498)) ([72a6e3c](https://github.com/TouchAI-org/TouchAI/commit/72a6e3c1a2c9a3bdf89d9604f23d667a69947a47))

## [1.2.0](https://github.com/TouchAI-org/TouchAI/compare/v1.1.1...v1.2.0) (2026-06-10)


### Features

* **browser:** add web search and browser-grounded automation ([#444](https://github.com/TouchAI-org/TouchAI/issues/444)) ([7ee73d1](https://github.com/TouchAI-org/TouchAI/commit/7ee73d13c69170c814e209d6e75cc74ce7059ae1))


### Bug Fixes

* **agent-service:** preserve request errors during auth cleanup ([#448](https://github.com/TouchAI-org/TouchAI/issues/448)) ([ee1f698](https://github.com/TouchAI-org/TouchAI/commit/ee1f698ff76fbc7bd09104439087b5fc114d032f))
* **desktop:** cache browser discovery in settings ([#453](https://github.com/TouchAI-org/TouchAI/issues/453)) ([0106912](https://github.com/TouchAI-org/TouchAI/commit/010691238ed25c4685245153302de7990de7eb36))

## [1.1.1](https://github.com/TouchAI-org/TouchAI/compare/v1.1.0...v1.1.1) (2026-06-08)


### Bug Fixes

* **agent-service:** preserve network errors when provider classification fails ([#411](https://github.com/TouchAI-org/TouchAI/issues/411)) ([36044b6](https://github.com/TouchAI-org/TouchAI/commit/36044b6df0ff89b43c07e2585794728f41567a30))
* **agent:** classify localized cancellation errors ([#339](https://github.com/TouchAI-org/TouchAI/issues/339)) ([c3d675e](https://github.com/TouchAI-org/TouchAI/commit/c3d675ee5b21ca17a2f98223d4ae02e2776808ec))
* **agent:** sync switched model on active reattach ([#366](https://github.com/TouchAI-org/TouchAI/issues/366)) ([1ddc767](https://github.com/TouchAI-org/TouchAI/commit/1ddc767d81451377cd8e5161c1a12c4075a49791))
* **ai-sdk:** retain streamed tool call names ([#362](https://github.com/TouchAI-org/TouchAI/issues/362)) ([eb372b1](https://github.com/TouchAI-org/TouchAI/commit/eb372b18708778a031f8a71fb81a9d920232db3c))
* **desktop:** invalidate MiMo managed auth on bare 401 ([#408](https://github.com/TouchAI-org/TouchAI/issues/408)) ([6199d1c](https://github.com/TouchAI-org/TouchAI/commit/6199d1c65879b9fdca2257b405f627f37df4fa1a))
* **desktop:** preserve message bubble line breaks ([#412](https://github.com/TouchAI-org/TouchAI/issues/412)) ([691b23a](https://github.com/TouchAI-org/TouchAI/commit/691b23a1fc8b3141887fc80104699b2a6f85ff93))
* **desktop:** prevent shell vars from rendering as math ([#419](https://github.com/TouchAI-org/TouchAI/issues/419)) ([bd98f76](https://github.com/TouchAI-org/TouchAI/commit/bd98f76b1fbf99c71879e847ef3d8e2502babca7))
* **markdown:** keep renderer mounted on final output ([#420](https://github.com/TouchAI-org/TouchAI/issues/420)) ([8287c9d](https://github.com/TouchAI-org/TouchAI/commit/8287c9da3637d0cd19fe31d3854402e319b5ca45))
* **sessions:** retain provider during metadata refresh ([#360](https://github.com/TouchAI-org/TouchAI/issues/360)) ([792512b](https://github.com/TouchAI-org/TouchAI/commit/792512b96dc18b185f12647a4f86558a5a6f0b47))
* **webfetch:** validate redirect targets ([#306](https://github.com/TouchAI-org/TouchAI/issues/306)) ([4e637a9](https://github.com/TouchAI-org/TouchAI/commit/4e637a992dbdfadcbf72f4e053518e164235fd62))

## [1.1.0](https://github.com/TouchAI-org/TouchAI/compare/v1.0.0...v1.1.0) (2026-06-03)


### Features

* **notification:** adjust approval reminder notification behavior ([#384](https://github.com/TouchAI-org/TouchAI/issues/384)) ([75b93d8](https://github.com/TouchAI-org/TouchAI/commit/75b93d82a6cf1963fe2169a909b3c40cf2653cd0))


### Bug Fixes

* **agent-service:** refresh model metadata on startup ([#383](https://github.com/TouchAI-org/TouchAI/issues/383)) ([fcb3cd9](https://github.com/TouchAI-org/TouchAI/commit/fcb3cd9c9afaf7dcf8d4d02693e8b55dc1937a05))
* **agent-service:** show friendly unsupported input errors ([#407](https://github.com/TouchAI-org/TouchAI/issues/407)) ([b35f7ce](https://github.com/TouchAI-org/TouchAI/commit/b35f7ce2ec26b368090a00faf6e13a00eebe3c4b))
* **desktop:** add win10 rounded corner fallback ([#403](https://github.com/TouchAI-org/TouchAI/issues/403)) ([4517de8](https://github.com/TouchAI-org/TouchAI/commit/4517de8cab416437de4176ec4332f4f9deb51061))
* **desktop:** improve cold startup first paint ([#401](https://github.com/TouchAI-org/TouchAI/issues/401)) ([1dd33ca](https://github.com/TouchAI-org/TouchAI/commit/1dd33cae8e54be364f2af05e2f801becbd733bf4))
* **desktop:** improve font loading diagnostics ([#405](https://github.com/TouchAI-org/TouchAI/issues/405)) ([e425600](https://github.com/TouchAI-org/TouchAI/commit/e425600f9dc64978f13c2353fac1f98a8a3513de))
* **desktop:** make font loading deterministic ([#392](https://github.com/TouchAI-org/TouchAI/issues/392)) ([7aef4f7](https://github.com/TouchAI-org/TouchAI/commit/7aef4f7f55c07f4b8c51074a467836e1aba38801))
* **desktop:** preserve generated visualization styling ([#387](https://github.com/TouchAI-org/TouchAI/issues/387)) ([edac12c](https://github.com/TouchAI-org/TouchAI/commit/edac12ccdc66d6e21b1de2b3709f17f33e427ec1))
* **search:** center single-line search bar content ([#399](https://github.com/TouchAI-org/TouchAI/issues/399)) ([04650bb](https://github.com/TouchAI-org/TouchAI/commit/04650bb93b4d6a17efbbc986dc75d7ce30374b89))
* **search:** remeasure window height on activation ([#382](https://github.com/TouchAI-org/TouchAI/issues/382)) ([d71a223](https://github.com/TouchAI-org/TouchAI/commit/d71a22310839a2003bbe88d553cf70f2447bd9e3))

## [1.0.0](https://github.com/TouchAI-org/TouchAI/compare/v0.1.0...v1.0.0) (2026-06-02)

<p align="center">
  <img src="/docs/images/touchai-mimo.png" alt="TouchAI × 小米 MIMO" />
</p>

> 2026 年 6 月 1 日至 6 月 14 日，**小米 MiMo 为 TouchAI 提供限免 Tokens 支持**。活动期间，MiMo 设为默认模型提供商，授权即用，轻松体验。

---

经过半年的密集开发，我们很高兴地宣布 **TouchAI 1.0.0** 正式发布！我们定义它为下一代桌面效率Agent，专为提升你的Agent使用效率设计。

## ✨ 核心亮点

### **1. 一触即达，不打断工作流**
- **全局快捷键唤起**：`Alt+Space` 召之即来挥之即去，AI 始终在你身边。
- **全键盘操作**：无需鼠标，纯键盘即可完成所有交互。
- **智能窗口伸缩**：输入时小巧不遮挡，响应时自动展开，始终处于最佳位置。

### **2. 桌面上下文，更懂你的需求**
- **文件感知**：智能识别当前桌面文件、剪贴板、窗口等上下文信息。
- **附件投递**：支持拖拽/粘贴文件附件，AI 直接读取并理解内容。
- **文件检索**：内置 ripgrep，支持连接Everything，轻松检索全机。

### **3. 从对话到执行，真正“有用”的桌面 Agent**
- **真实工具调用**：不只是聊天，TouchAI 能直接操作文件、执行命令、检索信息。
- **内置精简工具**：文件读写、Bash 执行、网页浏览、文件搜索、可视化等。
- **可视化交互 UI**：Widget 渲染引擎支持图表、流程图等丰富可视化内容。

### **4. 灵活的模型与扩展**
- **BYOK 支持**：自带 API 密钥，无厂商锁定，自由切换服务商。
- **MCP 支持**：连接更广阔的工具生态，无限扩展 Agent 能力。

---

## 📍 功能预告

v1.0.0 只是开始。接下来我们将继续重磅增强 Agent 能力：

- **Skills** — 技能市场，按需安装，扩展 Agent 能力边界
- **CDP（Chrome DevTools Protocol）** — 深度浏览器控制与自动化
- **Computer Use** — 桌面操作自动化，AI 直接操控你的电脑
- **记忆系统** — 长期记忆与个性化上下文，越用越懂你
- **MiniApp 生态** — 更丰富的可视化应用与交互体验
- **自动化工作流** — 定时任务与触发器编排，解放重复劳动

更多能力持续开放中，敬请期待，也欢迎更多朋友参与贡献！

---

## 🙏 特别致谢

感谢所有为 TouchAI v1.0.0 做出贡献的开发者：

**核心维护者：** @hiqiancheng

**社区贡献：** @ThunderTr77, @sakukae, @TheEverests, @jiang171, @ARCJ137442, @velga111, @CelesteLP, @cjc0013, @icy-bean, @snowjuly, @xlocalvn-svg, @karry-083

---

## 📥 立即体验

**下载地址：** [GitHub Releases](https://github.com/TouchAI-org/TouchAI/releases)

**系统要求：**
- Windows 10/11
- macOS 12+
- Linux（Ubuntu 20.04+, Fedora 35+）

---

## 💬 反馈与支持

如有任何疑问、建议或问题：
- 提交 [Issue](https://github.com/TouchAI-org/TouchAI/issues)
- 前往 [TouchAI × Mimo 反馈专贴](https://github.com/TouchAI-org/TouchAI/discussions/348) 反馈

---

# Changelog

## [1.0.0](https://github.com/TouchAI-org/TouchAI/compare/v0.1.0...v1.0.0) (2026-06-02)

<p align="center">
  <img src="/docs/images/touchai-mimo.png" alt="TouchAI × Xiaomi MiMo" />
</p>

> From **June 1 to June 14, 2026**, **Xiaomi MiMo offers complimentary token support for TouchAI**. During the event period, MiMo will be set as the default model provider — simply authorize and start using it for a seamless experience.

---

After six months of intensive development, we are thrilled to announce the official release of **TouchAI v1.0.0**! We define it as the next-generation desktop productivity Agent, purpose-built to supercharge your Agent workflow.

## ✨ Highlights

### **1. One-Touch Access, Zero Workflow Interruption**
- **Global hotkey activation**: `Alt+Space` — summon and dismiss instantly. AI is always within reach.
- **Full keyboard control**: Complete every interaction with your keyboard alone, no mouse required.
- **Smart window resizing**: Compact when you're typing so it never blocks your work, auto-expands when the response is ready, always in the optimal position.

### **2. Desktop Context, Smarter Responses**
- **File awareness**: Intelligently detects current desktop files, clipboard content, active windows, and other contextual information.
- **Attachment drop-off**: Drag-and-drop or paste file attachments; the AI reads and understands the content directly.
- **File search**: Built-in ripgrep and Everything integration for lightning-fast full-machine search.

### **3. From Conversation to Execution — A Truly "Useful" Desktop Agent**
- **Real tool calls**: Not just a chatbot — TouchAI operates files, executes commands, and retrieves information directly.
- **Built-in lightweight tools**: File read/write, Bash execution, web browsing, file search, visualization, and more.
- **Interactive visual UI**: The Widget rendering engine supports rich visualizations including charts, flowcharts, and more.

### **4. Flexible Models & Extensions**
- **BYOK (Bring Your Own Key)**: Bring your own API key — no vendor lock-in, freely switch between providers.
- **MCP support**: Connect to a broader ecosystem of tools, infinitely extend your Agent's capabilities.

## 📍 What's Coming Next

v1.0.0 is just the beginning. We will continue to massively enhance Agent capabilities:

- **Skills** — A skill marketplace: install on demand to extend the boundaries of your Agent.
- **CDP (Chrome DevTools Protocol)** — Deep browser control and automation.
- **Computer Use** — Desktop automation, letting AI directly control your computer.
- **Memory System** — Long-term memory and personalized context, getting smarter the more you use it.
- **MiniApp Ecosystem** — Richer visual apps and interactive experiences.
- **Automation Workflows** — Scheduled tasks and trigger orchestration to eliminate repetitive work.

More capabilities are continuously rolling out — stay tuned! Contributions from the community are always welcome.

---

## 🙏 Special Thanks

A heartfelt thank-you to everyone who contributed to TouchAI v1.0.0:

**Core Maintainer:** @hiqiancheng

**Community Contributors:** @ThunderTr77, @sakukae, @TheEverests, @jiang171, @ARCJ137442, @velga111, @CelesteLP, @cjc0013, @icy-bean, @snowjuly, @xlocalvn-svg, @karry-083

---

## 📥 Get It Now

**Download:** [GitHub Releases](https://github.com/TouchAI-org/TouchAI/releases)

**System Requirements:**
- Windows 10/11
- macOS 12+
- Linux (Ubuntu 20.04+, Fedora 35+)

---

## 💬 Feedback & Support

For any questions, suggestions, or issues:
- Submit an [Issue](https://github.com/TouchAI-org/TouchAI/issues)
- Visit [TouchAI × MiMo Feedback Thread](https://github.com/TouchAI-org/TouchAI/discussions/348)

---

**TouchAI v1.0.0 — Not just conversation, but action.**

[Download Now](https://github.com/TouchAI-org/TouchAI/releases) · [Open Source](https://github.com/TouchAI-org/TouchAI) · [Feedback](https://github.com/TouchAI-org/TouchAI/discussions/348)
