<img src="src/icon.png" width="72" alt="PlateGate">

# PlateGate · 地域切换

[English](README.md) · [下载 2.11.0](https://github.com/JohnYinl/plate-gate/releases/tag/v2.11.0) · [数据处理说明](docs/privacy.md) · [构建与测试](docs/testing.md)

在 Chrome 和 Edge 的侧栏中设置网页读取到的位置、时区和语言。可以跟随网络出口，也可以选定地图上的位置，保存为常用地域预设。公网 IP 不会随之改变。

## 开始使用

1. 下载 **plate-gate-2.11.0.zip**，解压到长期保留的文件夹。
2. 打开 `chrome://extensions` 或 `edge://extensions`，开启开发者模式，点击「加载已解压的扩展程序」，选择包含 manifest.json 的文件夹。
3. 打开普通网页，点击 PlateGate，在「地域」设置位置、时区和语言。仅设置坐标不会自动改变时区。
4. 想立即生效时，先保存其他标签页里的工作。「保存并应用」可能刷新所有窗口中符合范围的页面。回到「当前」分别检测时区、语言和定位。

## 使用边界

- 同一时间使用一个地域预设。可以仅对指定网站生效，也可以排除部分网站。
- 浏览器限制调试连接时，扩展会尝试临时用脚本提供定位和语言。嵌入面板移除后，会尝试在原页面重新连接。
- 网页首次同步读取、已缓存的引用和部分 Worker 仍可能使用系统值。页面语言、请求头和日期格式可能不同。
- WebRTC 地址保护会影响整个普通浏览器配置。如果已有其他扩展负责，保持不接管即可。
- 自动定位会联系第三方服务。固定位置并选择有效的手动时区，可跳过该次出口地域查询。打开地图会产生另外的资源请求。

[安装与升级](docs/installation.md) · [兼容性](docs/compatibility.md) · [架构](docs/architecture.md) · [版本记录](CHANGELOG.md)

<details><summary>尚未选择普通网页时的侧栏</summary>

<img src="docs/panel.png" width="320" alt="地域切换侧栏">

</details>

自有代码采用 [Apache-2.0](LICENSE)。第三方组件的授权与来源见 [NOTICE](NOTICE) 和 [第三方说明](THIRD_PARTY_NOTICES.md)。
