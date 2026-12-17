# Changelog

## 2.0.2 — December 17, 2026

- Move version information into the connections sidebar and add a View Change Log link.
- Update Electron, database drivers, HTML sanitization and build dependencies.
- Restrict native operations to the main app window and isolate local exports.
- Require secure storage for new passwords and API keys, and improve TLS certificate handling.

## 2.0.1 — December 16, 2026

- Choose a database from a grid of logos. Saved cards show database types, including up to three distinct logos and an overflow count for groups.
- Make Back buttons and saved connection colors easier to see.
- Add Claude Haiku 5.5 to chat and Schema Planner, keep existing model selections, and move earlier generations under Older models.
- Correct the Sonnet 5 context meter to use one million tokens and update the Anthropic SDK to 1.21.0.

## 2.0.0 — Initial community source edition

- Desktop database chat, SQL editing, charts, reports, CSV imports, and schema planning.
- Bring your own Anthropic API key; no product license key required.
- Separate community app identity and local storage.
- Local macOS builds without company signing credentials or production update/report services.

This version identifies the application source baseline. Publication date will be recorded in the GitHub release when published.
