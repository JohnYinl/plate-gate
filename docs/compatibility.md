# Compatibility · 兼容性

The 2.12.0 public build passed 46 checks each in isolated Chrome 159.0.8154.59 and Edge 159.0.4402.55 on Windows. A local test extension injected its own frame during or after page load. Both browsers returned the expected coordinates, Asia/Tokyo time and Japanese language headers during fallback. Removing the frame restored the connection without changing the page time origin. These are controlled fixtures, not certification for any particular third-party extension.

Fallback applies to the main page and eligible existing same-origin HTTP(S) frames. It supplies a single static position for a location watch. A hidden frame may remain attached. After bounded retries, reactivate or refresh the tab. Debugger access does not guarantee permission to override native time zone or locale.

Early reads, cached formatters, previously started workers, SharedWorker, ServiceWorker and some URL or module workers can retain original values. Browser internal pages are outside normal coverage. The extension does not route traffic or change public IP.

隔离测试使用本地扩展模拟面板冲突。仅隐藏面板可能无法解除限制。回退定位监听仅提供一次静态位置，跨域框架、首读及部分 Worker 仍可能保留系统值。原生时区或区域格式是否允许更改，由浏览器决定。

Both modes are checked with fixed accuracy and a bounded range. The hourly test sets the next boundary close to the test start and checks two tabs. It does not simulate uninterrupted movement.

定时换点测试将切换时间安排在测试开始后不久，检查两个标签页。浏览器休眠可能推迟更新。
