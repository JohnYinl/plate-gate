# Data handling · 数据处理

PlateGate uses extension storage for settings, presets, site rules, location and diagnostic state. Session state helps reconnect tabs. Site rules and navigation handling use tab information and page URLs. The debugger, scripting and site access permissions allow the extension to apply settings and inspect results on matching pages. Language rules adjust outgoing Accept-Language. Optional WebRTC policy affects the entire regular profile.

Automatic lookup tries ipwho.is, ipapi.co and ipinfo.io in order until a result is available. Providers receive the network request and can see the source IP. Manual coordinates alone may still require a lookup for time zone information. A manual location paired with a valid manual time zone skips that lookup. Opening the map requests resources from tiles.openfreemap.org. Tile requests can indicate the viewing area.

A page can read the values supplied to it. Other extensions, cached references and workers may observe different values. Review exported settings and screenshots before sharing. Removing the extension clears its local extension storage. Exported files remain under your control.

设置、预设、站点规则、位置和诊断状态使用扩展存储。扩展会处理标签页和网址，以便按站点应用配置。自动地域查询会依次尝试上述服务，接收请求的服务能看到来源 IP。只手动设置坐标仍可能联网查询时区。地图瓦片请求可能反映查看的区域。分享设置、截图或日志前请检查其中的私人信息。移除扩展不会删除已导出的文件。

An installation key and a session key keep simulated values stable. They stay in local and session extension storage respectively and are excluded from configuration exports. Sites can compare the shared coordinates in radius mode. Accuracy is simulated. A small reported error does not bound the distance from your actual device.

安装密钥和会话密钥只在本机保存，不随配置导出。半径模式下，不同网站可以比对同一组坐标。精度值是模拟值，无法说明设备的实际位置。
