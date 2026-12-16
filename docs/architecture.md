# Architecture · 架构

- The [service worker](../src/background.js) loads background modules. Configuration snapshots feed site selection, native commands and language header rules.
- [Position sampling](../src/background/precision.js) computes the coordinates and accuracy for both delivery paths. Session changes and scheduled updates affect position independently of reported accuracy. Timer delivery can be delayed while the browser sleeps.
- [Session management](../src/background/sessions.js) tracks attachment ownership. [Fallback](../src/background/fallback.js) installs reversible overrides in eligible documents and observes frame changes while restricted.
- The [time zone build](../scripts/build-timezone.cjs) adapts pinned modules into a static page script. The bridge communicates settings between isolated and page contexts. Explicitly selected time zones retain their usual meaning.
- The [panel](../src/panel-entry.js) separates configuration, delivery status and measured page values.

后台按站点范围选择应用目标，分别处理调试连接、语言请求头和时区。侧栏把保存设置、送达状态和网页实测分开显示。脚本回退仅在连接受限时尝试，恢复后撤销临时覆盖。
