<img src="src/icon.png" width="72" alt="PlateGate">

# PlateGate

[简体中文](README.zh-CN.md) · [Download v2.11.0](https://github.com/JohnYinl/plate-gate/releases/tag/v2.11.0) · [Privacy](docs/privacy.md) · [Build and test](docs/testing.md)

Switch the location, time zone and language websites see in Chrome and Edge. Save a regional preset for repeat visits, choose which sites it applies to, and check the result from the browser side panel. Your public IP stays the same.

## Get started

1. Download **plate-gate-2.11.0.zip** from Releases and extract it to a permanent folder.
2. Open `chrome://extensions` or `edge://extensions`, enable developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`.
3. Open an ordinary web page and click PlateGate. Choose a location, time zone and language. Save work in other tabs before choosing **Apply** because matching pages can reload.

[Installation and upgrades](docs/installation.md) · [Compatibility](docs/compatibility.md) · [Changes](CHANGELOG.md)

## What changes

| Setting | Behavior |
| --- | --- |
| Location | Use estimated IP location or a fixed point. Test the result with a page geolocation request. |
| Time zone | Page scripts handle local time by default. Native enhancement is optional. |
| Language | Page language, HTTP language headers and regional formatting can differ. |
| Site scope | One active preset, with domain inclusion and exclusion rules. |
| WebRTC | Optional browser-wide IP handling policy. Leave it unmanaged if another extension controls it. |

A browser restriction on the debugging connection can trigger a temporary script fallback. When an embedded panel disappears, PlateGate can reconnect without refreshing the page. Some early reads and workers can still see system values. [How it works](docs/architecture.md)

<details><summary>Side panel preview · Chinese interface before selecting a web page</summary>

<img src="docs/panel.png" width="320" alt="Region controls, current page checks and preset selector">

</details>

## License

Original PlateGate code is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE) and [third-party terms](THIRD_PARTY_NOTICES.md).
