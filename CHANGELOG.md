# Changes

## 2.11.0

First public source snapshot. Existing settings and export identifiers remain compatible.

- Apply temporary page location and language overrides when browser restrictions interrupt debugging. Changing location or language no longer depends on enabling time zone changes.
- Retry after frame changes and remove temporary overrides when the connection recovers. No automatic page reload during this recovery.
- Prevent queued tasks from recreating reload guards after a tab closes.

[Compatibility and measured limits](docs/compatibility.md)
