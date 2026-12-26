# Application package extensions (#229)

Official sources checked on 2026-11-21. This comparison concerns distributable
application packages, rather than source files or settings backups.

| Product | Package extension | Documented behavior |
| --- | --- | --- |
| Raycast | `.rayext` | `npx ray bundle` creates a ZIP containing the optimized extension, with `package.json` and built files at its root. The default filename is `<extension-name>.rayext`. |
| uTools | `.upxs`; older packages used `.upx` | Version 5.0 introduced the UPXS installation format with encryption and developer identity signatures. An older marketplace listing documents `.upx`; the current FAQ describes installing a downloaded package by copying and pasting the file into the launcher. |
| Alfred | `.alfredworkflow` | The workflow editor exports one file. Recipients double-click that file and confirm Import. |
| Flow Launcher | `.zip` | The official plugin publishing guide packages the plugin and dependencies into a ZIP and attaches it to a GitHub release. |
| DeepSeek Harness | `.tgz` for a distributed tarball; npm packages are also supported | `pnpm pack` produces a tarball installed with `dsh plugin add ./hello-plugin-0.1.0.tgz`. A plugin bundle declares `dsh.bundle` in `package.json`. |

The Raycast and Flow Launcher documentation explicitly identifies ZIP as the
container. The uTools release notes describe additional encryption and signature
semantics; this research does not treat UPXS as an ordinary renamed ZIP.

Raycast also uses `.rayconfig` for exported settings and data. That file can
include installed-extension configuration, but it is a setup backup rather than
the `.rayext` application package produced by the extension CLI.

## DeepSeek Harness

The official project is `deepseek-ai/deepseek-harness`, currently documented as a
developer preview. Its installation guide defines a bundle as an npm package
containing a configuration layer. A minimal bundle contains `package.json`,
`cordis.patch.yml`, and its plugin entry code. `dsh.bundle.patch` points to the
patch, and `engines.dsh` declares compatible host versions. A profile selects an
ordered set of bundles; it is distinct from the package users distribute.

The documented distribution options are a registry package, a local checkout, a
Git package, or a `.tgz` produced by `pnpm pack`. The guide does not introduce a
Harness-specific archive suffix. `.js`/`.ts` and `.yml` are source and configuration
files inside that development model, not standalone application package formats.
Installing a local tarball still uses the package manager and its dependency
resolution; the suffix alone does not guarantee an installation works offline.

Current package documentation distinguishes two extension mechanisms:

- Standard and Creator modes use Plugin Manager to install persistent bundles.
  The UI manages installation, selection and enable/disable without requiring
  manual configuration edits. Installed Host code executes in the host process,
  outside the workspace sandbox.
- The dynamic Cordis runner keeps session-owned definitions and immutable
  Package versions in memory. Restart clears those definitions. The current
  runner documentation says shipped model tools do not create or update them;
  programmatic callers and browser controls can operate the retained mechanism.
  Its runtime Package identity does not establish a file extension.

The comparable idea for TouchAI is an application bundle with declared host
compatibility and a separate management interface. Harness's npm dependency
installation and in-process Host authority are different from TouchAI's bounded
asset package and isolated document, so adopting `.tgz` would not by itself adopt
the same extension model.

## Sources

- [Raycast CLI: Bundle](https://developers.raycast.com/information/developer-tools/cli)
- [Raycast: Import & Export](https://manual.raycast.com/import-export)
- [uTools 5.0 release notes](https://res.u-tools.cn/update_description/5.0.0/index.html)
- [uTools marketplace: Local Open, historical `.upx` instructions](https://www.u-tools.cn/plugins/detail/localopen/)
- [uTools FAQ: offline installation, question 6](https://www.u-tools.cn/plugins/topic/48/)
- [uTools application architecture](https://www.u-tools.cn/docs/development/plugin-architecture.html)
- [Alfred: sharing workflows](https://www.alfredapp.com/help/workflows/advanced/sharing-workflows/)
- [Alfred: importing workflows](https://www.alfredapp.com/blog/tips-and-tricks/tutorial-importing-and-setting-up-alfred-workflows/)
- [Flow Launcher: developing Python plugins, publishing section](https://www.flowlauncher.com/docs/#/develop-python-plugins)
- [Flow Launcher documentation source](https://www.flowlauncher.com/docs/develop-python-plugins.md)
- [DeepSeek Harness: official repository](https://github.com/deepseek-ai/deepseek-harness)
- [DeepSeek Harness: package and install a plugin](https://deepseek-harness.github.io/deepseek-harness/en/develop/basic/publish)
- [DeepSeek Harness: configure persistent plugins from a prompt](https://deepseek-harness.github.io/deepseek-harness/en/develop/practice/dynamic-cordis)
- [DeepSeek Harness: Plugin Manager](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/boot/plugin-manager/README.md)
- [DeepSeek Harness: dynamic Host runner](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/extensions/cordis-host-runner/README.md)

## TouchAI recommendation

Use a product-specific extension for the complete application package. `.touchapp`
is the proposed name: it identifies TouchAI and describes an application while
remaining distinct from the existing `.touchai` backup format. `.miniapp` is the
current implemented and tested name; this research does not change it.

The proposed naming change can retain the current ZIP container, root
`manifest.json`, and `app/` resources. Installation remains one complete package.
Version compatibility, validation, permissions and any future signature policy
are properties of the package contract, not of its filename extension.
