## 定位精度与位置浮动

在「地域」展开「定位精度与位置浮动」。升级后仍按网站轻微偏移，默认向网页报告 50 米精度。所有地域预设共用这组设置。

- **网页看到的精度**决定网页收到的误差半径。可以按设备估算，也可以在 1 至 10,000 米之间填固定值或范围。自动和范围模式在同一地区保持稳定。
- **网页看到的位置**决定经纬度。可以使用原坐标、按网站轻微偏移，或指定 50 至 10,000 米的浮动半径。半径模式下各网站共用同一个点，可保持不变，也可按浏览器会话、小时或天换点。

例如，要让网站显示 25 米精度，同时保留选中的经纬度，就把精度设为 25 米，位置选「使用原坐标」。正常与回退模式共用同一套计算。换点影响后续读取，回退模式下的定位监听只返回一次位置。

**升级前**请保留完整配置。使用新设置时，完整导出采用 schema 7，旧版回退导出会省略这些设置。本次没有新增权限。

下载 **plate-gate-2.12.0.zip**，用 **SHA256SUMS** 校验后解压，加载含 manifest.json 的文件夹。[中文说明](https://github.com/JohnYinl/plate-gate/blob/v2.12.0/README.zh-CN.md)

## Location controls in 2.12.0

Open **地域 → 定位精度与位置浮动** in the Chinese side panel. Upgrading keeps the small per-site offset and the reported accuracy of 50 m. These settings apply across presets.

- **Accuracy** tells a site how much uncertainty to display. Choose a fixed value, a range (1–10,000 m), or a device-based estimate. Automatic and range values remain stable in the same area.
- **Position** changes the coordinates. Keep the original point, use the per-site offset, or choose a point within 50–10,000 m of the center. In radius mode, sites share the point. Keep it or change it each browser session, hour or day.

For example, set accuracy to 25 m and choose the original point to change the reported uncertainty while keeping your coordinates. Normal and fallback modes use the same calculation. New points affect subsequent reads. A fallback watch returns one fix.

**Upgrading** — Save a full configuration backup. Non-default precision settings use schema 7 on export. Legacy exports omit them. No new permissions are required.

Download **plate-gate-2.12.0.zip**, verify it against **SHA256SUMS**, extract it and load the folder containing manifest.json. [English guide](https://github.com/JohnYinl/plate-gate/blob/v2.12.0/README.md)
