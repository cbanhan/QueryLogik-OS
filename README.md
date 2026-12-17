# QueryLogik Community

**An open-source AI SQL client and Redis browser for macOS.** Ask Claude a question in plain English, inspect the SQL and turn the results into a chart or report. Bring your own Anthropic API key.

[Website](https://querylogik.com/) · [Install from source](#install-and-run) · [Try the SQLite demo](#try-the-sqlite-demo) · [Data and privacy](#data-and-privacy)

Created and maintained by Cameron Banhan. This repository contains the MIT-licensed community desktop app.

## Supported databases

![QueryLogik Community database picker with six connection types](data-app/docs/images/connections.png)

| Database | Example question | Connection |
| --- | --- | --- |
| PostgreSQL | Which features reached the most distinct accounts last week? | Host and credentials or a Postgres URL |
| Amazon Redshift | How did net revenue change across regions? | Warehouse endpoint or Redshift URL |
| MySQL | Which categories sold the most units in paid orders? | Host and credentials or a MySQL URL |
| Cloudflare D1 | Which routes in our requests table had the most errors? | Account ID, database ID and API token |
| SQLite | Which feedback topics have the most open issues? | Local file |
| Redis | Which demo cache keys expire first? | Host and credentials or a Redis URL |

Group relational connections to compare sources in one conversation. For example, combine PostgreSQL feature events and MySQL orders, explain the shared account ID and ask how many buyers tried a new feature. Redis uses a separate workspace with key scans, type checks, value previews and expiration times.

## Features

- PostgreSQL, Amazon Redshift, MySQL, SQLite, Cloudflare D1, and Redis connections.
- Database browsing, saved SQL, connection groups, reusable prompts, and persistent chat history.
- Charts, local report exports, CSV imports, and a standalone schema planner.
- Read-only SQL execution by the AI agent. The manual SQL editor can execute changes using your database permissions. Review SQL before running it. Redis uses read-oriented tools instead of SQL.

## See it in action

### Reusable slash commands

Save a prompt once, find it with `/`, and edit it before sending. Commands belong to a connection or group and can be imported and exported.

![QueryLogik slash-command menu beside a comparative chart](data-app/docs/images/slash-commands.png)

### Chat and SQL, side by side

Explore results visually while inspecting and editing SQL in the same workspace.

![QueryLogik comparative chart beside the SQL editor](data-app/docs/images/chat-and-sql.png)

The picker shows QueryLogik Community. The chart examples show the official macOS app with test data. The community edition shares these workflows. Its branding and update controls differ.

## Requirements

- macOS, with Xcode Command Line Tools (`xcode-select --install`). Windows and Linux are not currently supported or tested.
- Node.js 24 LTS (24.15.0 or later in the 24.x line) or Node.js 26+, and npm.
- Your own Anthropic API key for AI features. Anthropic usage is billed separately.
- Access to a supported database, or a local SQLite file. Cloudflare D1 needs an account ID, database ID, and API token with the appropriate permissions.

## Install and run

```sh
git clone https://github.com/cbanhan/QueryLogik-OS.git
cd QueryLogik-OS/data-app
npm ci
npm run dev
```

Installation rebuilds the native SQLite module for Electron and locally re-signs the development Electron binary. It uses macOS command-line tools and can take several minutes. Keep `package-lock.json`; `npm ci` uses its pinned dependencies.

On first launch, enter your Anthropic API key using the key control on the home screen. Choose **New connection**, select your database type, enter the connection details, test, and save. For SQLite, choose or create a local file. The development-only demo profile contains fictional credentials and cannot connect to a real database.

Use a database account with only the permissions you need. Database connection errors should be resolved before starting a chat. Redis connections operate individually; connection groups are for relational databases.

## Try the SQLite demo

After [installing the app](#install-and-run), run the following in Terminal. It creates a new temporary SQLite file with nine fictional feedback notes and prints its location. No customer data is needed.

```sh
demo="$(mktemp -d)/feedback.sqlite" && sqlite3 "$demo" <<'SQL'
CREATE TABLE feedback (topic TEXT, status TEXT);
INSERT INTO feedback VALUES
  ('Search', 'open'), ('Search', 'open'),
  ('Search', 'closed'), ('Search', 'closed'),
  ('Billing', 'closed'), ('Billing', 'closed'), ('Billing', 'open'),
  ('Exports', 'open'), ('Exports', 'open');
SQL
echo "$demo"
```

Choose **New connection → SQLite**. In the file picker, press **Command + Shift + G**, paste the printed path and open the file. Test and save the connection. Ask Claude:

> How many feedback notes did we receive about each topic? Show a bar chart, then tell me which topic has the highest percentage of open notes.

Check the result in the SQL editor with this read-only query.

```sql
SELECT topic, COUNT(*) AS notes,
       ROUND(100.0 * AVG(status = 'open'), 1) AS open_percent
FROM feedback
GROUP BY topic
ORDER BY notes DESC;
```

| Topic | Notes | Open |
| --- | ---: | ---: |
| Search | 4 | 50.0% |
| Billing | 3 | 33.3% |
| Exports | 2 | 100.0% |

Search received the most notes. Both Exports notes are still open. Ask a follow-up about the counts before prioritizing a fix based on percentages alone.

## Build and test

Run these commands from `data-app/`:

```sh
npm test
npm run test:csv-sqlite
npm run build
npm run test:community-smoke
npm run preview
```

`build` creates compiled files in `out/`; it does not create an installer. For a local unsigned macOS application or DMG:

```sh
npm run package:mac
# Or:
npm run package:mac:dmg
```

Packages are written to `dist/`. These community packages are not signed with an Apple Developer ID or notarized. No company account, signing credentials, or `.env` file is required. You can also run directly with `npm run dev`.

The optional `npm run test:report-export` integration suite requires Poppler (`pdftotext` and `pdftoppm`) and a macOS graphical session.

## Data and privacy

Connections, conversations, rules, and reports are stored locally under `~/Library/Application Support/querylogik-community/`. The community edition uses separate storage from the official QueryLogik app and does not automatically import its data.

AI processing is not offline: prompts, schema information, and selected query results are sent to Anthropic when you use AI features. Database requests go to the databases you configure; D1 requests use Cloudflare's HTTPS API. Review what you share with these services. Credentials use Electron secure storage where available; some database credentials may fall back to local plaintext storage if secure storage is unavailable. D1 token saving requires secure storage. Downloaded connection profiles explicitly contain plaintext credentials: do not commit or publicly share them.

Community builds do not use the official application's update feed or error-reporting service. To update, pull the latest source, run `npm ci`, and rebuild. You can copy error details locally; remove private information before sharing them.

## Maintenance

This project is maintained solely by its creator. **External code or documentation contributions and pull requests are not accepted.** You may fork, modify, and redistribute your own version under the MIT license; this maintenance policy does not limit those rights.

For non-sensitive bug reports, use this repository's Issues. Do not include credentials, connection exports, private SQL results, or chat transcripts. See [SECURITY.md](SECURITY.md) for private vulnerability reporting.

## License

Copyright (c) 2026 Cameron Banhan. Project-owned code is available under the [MIT License](LICENSE). Dependencies retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and bundled notices in `data-app/build/third-party-licenses/`.
