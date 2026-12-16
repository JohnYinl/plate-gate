# Changes

## 2.12.0

[定位精度与位置浮动 · Location accuracy and position updates](release-2.12.0.md)

- Configure accuracy and position independently. Keep a shared point across reconnects and update it on a schedule.
- Preserve existing defaults and import older configurations. Full exports with custom precision use schema 7.

## 2.11.0

First public source snapshot. Existing settings and export identifiers remain compatible.

- Apply temporary page location and language overrides when browser restrictions interrupt debugging. Changing location or language no longer depends on enabling time zone changes.
- Retry after frame changes and remove temporary overrides when the connection recovers. No automatic page reload during this recovery.
- Prevent queued tasks from recreating reload guards after a tab closes.

[Compatibility and measured limits](docs/compatibility.md)
