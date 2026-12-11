# 记账本 · Reward Tracker

A private, single-user bookkeeping and credit-card rewards dashboard. It pulls transactions, balances and statements from US banks through **Plaid**, and takes in Hong Kong cards and the Apple Card through statement imports. It estimates the points every purchase earns on each card, and turns it all into a billing calendar, benefit trackers, spending analytics and a weekly report. The interface is available in **English and Chinese**, in light and dark.

- **Frontend**: static vanilla JS on GitHub Pages: <https://wxynod.github.io/reward-tracker/>
- **Backend**: a Cloudflare Worker with Workers KV that proxies Plaid, stores the data and sends the weekly push notification
- **No framework, no build step, no database server**: the charts are hand-drawn SVG and the whole UI is one page

> The screenshots come from my own live data, opened on the live site. Card numbers, account owners, Plaid IDs, Zelle counterparties and reference numbers are masked as `****`. The card faces are the card designs the app already uses.

![Points overview](docs/screenshots/01-points-overview.png)

**Contents:** [Points](#points) · [Transactions](#transactions) · [Accounts](#accounts) · [Billing calendar](#billing-calendar) · [Benefits](#benefits) · [Analytics](#analytics) · [Weekly report](#weekly-report) · [Settings](#settings-language-and-appearance) · [Mobile](#mobile) · [Points engine](#how-points-are-estimated) · [Currencies](#currencies) · [Architecture](#architecture) · [Setup](#setup)

---

## What it does

### Points

- **One card per loyalty program**: Chase Ultimate Rewards, Citi ThankYou, Amex Membership Rewards, Marriott Bonvoy, Barclays cash back and Apple Daily Cash. Programs with no linked card are hidden.
- **Balance + Pending.** You record the balance shown by the bank. Points earned since the last statement closing date show as *Pending*. They move into the balance on their own once the closing date passes.
- **Points earned.** Each program's points for today, this week, month, quarter and year.

The **points trend** chart drills down from all time to year, quarter, month and day. Double-click a bar to go down, use the breadcrumb to come back up, or jump to any period with *Pick period*.

![Points trend](docs/screenshots/02-points-trend.png)

**This month by card** lists the cards that earned points this month, with each card's points, spend, average multiplier and the categories that earned them.

![This month by card](docs/screenshots/03-points-by-card.png)

**Amex HK bonus progress** shows the quarterly bonus caps on the Hong Kong Platinum and Explorer cards. The numbers come from a userscript that reads the Amex HK website (see [Hong Kong cards](#hong-kong-cards-and-the-apple-card)).

![Amex HK bonus progress](docs/screenshots/04-amex-hk-tracker.png)

### Transactions

- Monthly list grouped by day, with card, month and text filters, plus a clickable category bar.
- Each row shows the merchant logo (Brandfetch, with category icons as fallback), **Pending** and **payment-channel** (in store / online) tags, and the estimated points with the multiplier used.
- Hong Kong dollar and RMB purchases show the original amount with the US dollar value under it.
- **Benefit credits** (for example the Brilliant $25 dining credit) and **annual fees** are recognised and earn no points.

![Transactions](docs/screenshots/05-transactions.png)

Tap a row to open the **transaction detail sheet**. It shows authorised and posted time, MCC, the app category and Plaid's category with its confidence, the original bank description, the merchant website, a map when the address is known, and counterparties. At the bottom it explains the points: which rule matched, the multiplier, and the key used to remember manual changes. Use the arrows or arrow keys to step through the list.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/06-transaction-detail-1.png" alt="Transaction detail, top"></td>
<td width="50%"><img src="docs/screenshots/06-transaction-detail-2.png" alt="Transaction detail, points section"></td>
</tr>
<tr>
<td align="center"><sub>Status, card, merchant and category</sub></td>
<td align="center"><sub>Payment channel, counterparties and how the points were calculated</sub></td>
</tr>
</table>

### Accounts

- Every bank and account, with a card face, balance, credit limit and a utilisation bar.
- The strip at the top opens the billing calendar and shows the next payment due, the next statement closing and the next annual fee.
- A chip on each card shows the next **payment due date**: date, days left and minimum payment. It turns red once the date has passed.
- Plaid banks, the Apple Card, Amex HK and HSBC HK all sit in the same list. Cards that don't come through Plaid carry a note that says where their data comes from.
- Card faces come from a built-in style library. Private card images can also be loaded from KV, or uploaded as a photo, which is rotated, cropped and compressed in the browser.

![Accounts](docs/screenshots/07-accounts.png)

The **account detail sheet** combines Plaid **Liabilities** data with the app's own calculations:

<table>
<tr>
<td width="50%"><img src="docs/screenshots/08-account-detail-1.png" alt="Account detail, balances and statement"></td>
<td width="50%"><img src="docs/screenshots/08-account-detail-2.png" alt="Account detail, billing cycle and earn rules"></td>
</tr>
<tr>
<td align="center"><sub>Balances, last statement, minimum payment, due date and APRs</sub></td>
<td align="center"><sub>Billing-cycle progress, closing day, card product, earn rules and annual fee</sub></td>
</tr>
</table>

### Billing calendar

- Shows statement **closing days**, **payment due dates** and **annual-fee dates** for every card, each marked with a small card face.
- Annual fees are found by searching past transactions for "annual / membership fee". The next one is projected a year later. Future due dates are estimated from the closing day.
- Hovering an agenda item highlights its day, and hovering a day highlights its events. From an event you can open the account sheet on top of the calendar. Closing it takes you back to the calendar.

![Billing calendar](docs/screenshots/09-billing-calendar.png)

### Benefits

- The **Bonvoy Brilliant monthly $25 dining credit** is tracked automatically, with the matching purchases listed.
- The **Sapphire Reserve credits** sit on one card: The Edit ($250 × 2 a year), select hotels ($250 a year), OpenTable dining and StubHub ($150 each half-year). Usage comes from the statement credits posted to the card, and each credit resets on its own at the start of the year or half-year. The credit list lives in `credits` on the card in `front/rewards.js`.
- So is the **Freedom Flex quarterly 5% rotation**, with progress towards the $1,500 cap and the activation deadline. The next quarter shows up a month early as a *Next quarter* card with its categories and activation window.
- You can add your own tasks: a card, a date range, optional merchant keywords, and a spend amount or purchase-count target.

![Benefits](docs/screenshots/10-benefits.png)

### Analytics

- The **weekly report** card sits at the top. Tap it to open the full report.
- **KPIs**: month to date, month-end projection, 30-day daily average and average ticket.
- **Spending trend** by card or by category, with the same drill-down as the points chart.
- **Category × time** heat matrix, with short notes on unusual changes.

![Analytics: KPIs, trend and category matrix](docs/screenshots/11-analytics-1.png)

- **By card / by category**: spend share, points and average multiplier. **Single card**: 12-month trend, multiplier mix, category mix, top merchants and how much spend earned a bonus.
- **Weekday pattern**, **top merchants**, a GitHub-style **spending calendar** and the **largest purchases**.
- In edit mode you can leave a transaction out of analytics: one purchase, all purchases with the same name in a date range, or all of them. This is meant for things like wallet top-ups and balance transfers. The transaction list still shows them, and points are not affected.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/11-analytics-2.png" alt="Analytics: by card, by category, single card"></td>
<td width="50%"><img src="docs/screenshots/11-analytics-3.png" alt="Analytics: weekday, merchants, calendar, largest"></td>
</tr>
</table>

### Weekly report

- One report per week, Monday to Sunday. It shows the week's spend by day against last week's daily average, the daily average for both weeks, points earned, and where the money went by category or by merchant.
- You can page back through every past week, open a list of all reports, and choose which cards to count. The card choice is saved in the browser, and new cards are counted by default.
- Reports are worked out from the transactions each time they open. Nothing extra is stored.
- With **weekly report notifications** turned on in Settings, the Worker sends a push notification every Sunday at 21:07 Hong Kong time with that week's spend. Tapping it opens the report. On iPhone and iPad this needs iOS 16.4 or later and the app opened from the home screen.

<p align="center"><img src="docs/screenshots/12-weekly-report.png" alt="Weekly report" width="70%"></p>

### Settings, language and appearance

The gear button opens the settings panel.

- **Language** sits at the top. The choice is saved in the browser, and every page, sheet, chart label, tooltip and message follows it.
- **Appearance**: light or dark, or follow sunrise and sunset. The location for sunrise is estimated from the time zone, or taken once from the browser if you allow it. **Font**: Serif, Sans or System.
- **Weekly report notifications**, **Update** (edit mode for multipliers and balances) and **card mapping** follow below.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/13-settings-en.png" alt="Settings in English"></td>
<td width="50%"><img src="docs/screenshots/13-settings-zh.png" alt="Settings in Chinese"></td>
</tr>
<tr>
<td align="center"><sub>English</sub></td>
<td align="center"><sub>中文</sub></td>
</tr>
</table>

![Dark mode](docs/screenshots/14-dark.png)

### Mobile

On small screens the layout becomes a phone layout. Sheets open as bottom sheets that you can swipe down to close, the calendar goes full screen, and every dropdown, month picker and date picker opens as a bottom sheet with large touch targets. The app can be saved to the home screen through its web-app manifest and icons: a full-bleed Apple touch icon, "any" and maskable Android/desktop icons, a monochrome icon for Android themed icons, a notification badge, and an SVG + ICO favicon. They are all drawn as SVG in `scripts/build_icons.mjs`. Run `node scripts/build_icons.mjs` to write them into `front/` again.

![Mobile](docs/screenshots/15-mobile.png)

---

## How points are estimated

The rewards engine is `front/rewards.js`.

1. Each account is mapped to a **card product**. Mapping is automatic from the account name, or you choose it in Settings or in the account sheet. Generic names such as "CREDIT CARD" get a picker.
2. Each transaction is classified by **MCC**. When there is no MCC, the app uses Plaid's `personal_finance_category`, and then any merchant rules you have taught it.
3. The product's rules give the multiplier. Supported rule types:
   - bonus categories with a fallback base rate
   - **caps**, for example Freedom Flex 5% up to $1,500 per quarter, then 1x
   - **date-bounded rules** with `from`/`to`. Quarterly rotations are added this way.
   - **merchant lists** (`merchants`) for categories the bank defines by merchant name, such as Chase's select streaming services, and **exclusions** (`exclude`), such as Walmart and Target for rotating grocery
   - **stacked rates** ("7x = 1 base + 4 + 2 everyday dining")
   - "top category of the month" for Custom Cash
4. Refunds give points back. Payments, transfers, benefit credits and annual fees earn **0**.
5. In edit mode (gear, then *Update*) you can override the multiplier on any transaction. The override is remembered per MCC, or per merchant when there is no MCC.

**Built-in products**

| Issuer | Cards |
|---|---|
| Chase | Sapphire Reserve, Sapphire Preferred, Freedom Unlimited, Freedom Flex |
| Citi | Strata Elite, Strata Premier, Strata, Double Cash, Custom Cash |
| American Express | Platinum, Gold, Green, Blue Business Plus, Blue Cash Everyday/Preferred, EveryDay, Marriott Bonvoy Brilliant |
| American Express HK | Platinum, Explorer (spending and bonus progress only) |
| Barclays | Samsung Galaxy Card, View, AARP Travel/Essential |
| Apple | Apple Card |

Each issuer also has an "other" product. Hong Kong cards (Amex HK and HSBC HK) are tracked for spending only, and the app does not estimate their points. The Amex HK bonus progress comes from the tracker userscript. Points are **estimates**. The bank statement is always the source of truth.

---

## Currencies

Everything is summed in US dollars. Hong Kong dollar amounts use the HKMA daily closing rate for each transaction date. HKMA publishes with a delay of a few weeks, so recent dates use the ECB reference rate until the HKMA rate arrives. RMB (only on the HSBC Pulse RMB account) uses the ECB rate. The Worker refreshes the rates every day and sends them with `/api/data`. If the Worker has none, the browser fetches them from Frankfurter. When no rate is close enough to the date, a fixed rate is used and the page says that totals include estimates.

---

## Architecture

```
 Browser (GitHub Pages)                 Cloudflare Worker                     Plaid
┌──────────────────────┐   HTTPS +    ┌──────────────────────────┐   API    ┌──────────────┐
│ index.html + *.js    │ ───────────▶ │ /api/*  (CORS-locked)    │ ───────▶ │ Transactions │
│ vanilla JS, SVG      │  Bearer      │ HMAC session tokens      │          │ Liabilities  │
│ Plaid Link (iframe)  │  token       │ Plaid secret lives here  │          │ Institutions │
│ Service worker (push)│              │ Cron: sync, FX, push     │          └──────────────┘
└──────────────────────┘              └────────────┬─────────────┘
                                                   │
 Import scripts and userscripts ──── ingest ──────▶│
 (Amex HK, HSBC HK)                   token        │
                                            Workers KV (DB)
                               items, transactions, sync cursors,
                          liabilities, rewards settings, benefits,
                        FX rates, push subscriptions, card faces, logos
```

### Plaid usage
| Endpoint | Purpose |
|---|---|
| `/link/token/create` | New links request `transactions` with `optional_products: ["liabilities"]`. Update mode with `additional_consented_products` adds Liabilities to existing links without using up a new connection. |
| `/item/public_token/exchange` | Stores the access token in KV (server side only). |
| `/transactions/sync` | Incremental sync with stored cursors and `include_original_description`. A full re-sync keeps the previous accounts if Plaid briefly returns none. |
| `/transactions/refresh` | "Refresh from bank" button, and a daily scheduled run. |
| `/accounts/get`, `/liabilities/get` | Balances, limits, statement balance, minimum payment, due date and APRs. These also feed auto-detection of the closing day. |
| `/institutions/get_by_id` | Bank logos and brand colours, cached in KV. |

Each transaction is slimmed before storage. It keeps the amount, dates, merchant, MCC, PFC category, payment channel, pending flag and website, plus a compact `detail` object used by the detail sheet.

### Scheduled jobs

| Cron (UTC) | Hong Kong time | Job |
|---|---|---|
| `0 22 * * *` | 06:00 daily | Ask Plaid to fetch new transactions from every bank |
| `17 1 * * *` | 09:17 daily | Refresh HKD rates and sync |
| `7 13 * * SUN` | 21:07 Sunday | Sync, then send the weekly report notification |

The page also syncs on its own when the last sync is more than two hours old.

### Worker API

Every route except `/api/login` needs `Authorization: Bearer <session token>`. The three `/api/manual/*` write routes also accept the ingest token.

| Method | Path | Description |
|---|---|---|
| POST | `/api/login` | `{username, password}` gives `{token, exp}` |
| POST | `/api/link-token` | Creates a Link token. With `item_id` it opens update mode; `add_liabilities` asks for Liabilities consent. |
| POST | `/api/exchange` | Exchanges `public_token` and stores the item |
| POST | `/api/sync` | Incremental `/transactions/sync` for all items, plus balances and liabilities |
| POST | `/api/refresh` | Asks Plaid to refresh from the bank |
| POST | `/api/resync` | Resets cursors and pulls the full history again (keeps existing data) |
| GET | `/api/data` | Items, accounts (with liabilities), transactions, benefits, rewards settings, trackers, FX rates |
| POST | `/api/items/remove` | Disconnects a bank and deletes its data |
| PUT | `/api/rewards` | Card mapping, learned rules, balances, closing days, card faces, analytics exclusions |
| PUT | `/api/benefits` | Benefit and task list |
| POST | `/api/manual/import` | Adds transactions for cards outside Plaid (Apple Card CSV, Amex HK, HSBC HK). Known IDs are skipped. |
| POST | `/api/manual/state` | Balances, limits and statement details for those cards |
| POST | `/api/manual/tracker` | Amex HK bonus progress |
| GET | `/api/logos` | Institution logos (KV cache) |
| GET | `/api/cardlib` | Private card-art library (KV only, never in the repo) |
| GET / PUT | `/api/cardimgs`, `/api/cardimg` | Uploaded card photos |
| GET | `/api/push/key` | Public VAPID key |
| POST | `/api/push/subscribe`, `/api/push/unsubscribe`, `/api/push/test` | Weekly report notifications for this device |

### Frontend files (`front/`)
| File | Role |
|---|---|
| `index.html`, `style.css` | Shell, tabs, sheets; warm "paper" theme with a dark version; responsive from 320 px phones to wide screens |
| `theme.js` | Light / dark, sunrise and sunset switching, Serif / Sans / System fonts. Runs in `<head>` so a dark page never flashes white. |
| `i18n.js` | English / Chinese switch. The UI is written in Chinese. In English mode a `MutationObserver` translates text nodes and `placeholder` / `title` / `aria-label` before paint, using exact phrases, regex rules (dates, amounts, counts) and phrase fragments. Untranslated strings are collected in `RT_I18N.missing`. |
| `config.js` | Worker URL and Brandfetch client ID (public by design) |
| `maps-key.js` | Google Maps Embed key, written by the Pages workflow from a repo secret (git-ignored) |
| `util.js` | Shared helpers loaded first: local-date maths, non-spend categories, zh/en text helpers, swipe-to-close for bottom sheets |
| `select.js` | One dropdown for every `<select>`, month and date picker: a popover on desktop, a bottom sheet on phones, full keyboard support |
| `app.js` | State, API client, login, Plaid Link, Points / Transactions / Accounts / Benefits tabs, edit mode |
| `rewards.js` | Programs, card products, earn rules, points engine |
| `fx.js` | HKD and RMB to USD by transaction date |
| `icons.js` | 35+ category icons and MCC/PFC to category mapping |
| `brands.js` | Merchant to domain mapping and Brandfetch logo/search |
| `cards.js` | Card-face styles, art library, face chooser, photo processing; adds the card-face style to `select.js` |
| `drill.js` | Reusable drill-down bar chart with breadcrumbs and period picker |
| `analytics.js` | Analytics tab |
| `weekly.js` | Weekly report |
| `ignore.js` | Leaving transactions out of analytics |
| `detail.js` | Transaction detail sheet |
| `acct.js` | Account detail sheet |
| `apple.js` | Apple Card CSV import and statement estimate |
| `calendar.js` | Billing calendar |
| `push.js`, `sw.js` | Notification switch and the service worker that shows the notification (no offline cache) |

All script and style tags carry a `?v=YYYYMMDDx` query for cache busting (currently `20261204e`). Bump it on every frontend change.

### Scripts (`scripts/`)
| File | Role |
|---|---|
| `import_amex_hk.mjs` | Reads Amex HK statement CSVs and pushes the transactions and account details. `--dry-run` previews. |
| `import_hsbc_hk.py` | Reads HSBC HK statement PDFs and pushes transactions, statement details and card faces. `--dry-run` previews. |
| `amex_hk_push.user.js` | Userscript for the Amex HK website: sends the transactions and balances the page loads |
| `hsbc_hk_push.user.js` | Userscript for HSBC HK online banking: sends card balances, statements and posted transactions |
| `amex-rewards-tracker.user.js` | Userscript that tracks the Amex HK quarterly bonus progress and sends it to the app |
| `build_icons.mjs` | Draws every app icon |
| `build_cdhs_font.py` | Builds the subset of the Chinese heading font |

---

## Setup

### 1. Backend (Cloudflare Worker)

```bash
cd back
npm install
npx wrangler login

# KV namespace: put the returned id into wrangler.toml ([[kv_namespaces]] id)
npx wrangler kv namespace create DB

# Secrets (prompted, never committed)
npx wrangler secret put PLAID_CLIENT_ID
npx wrangler secret put PLAID_SECRET
npx wrangler secret put APP_USERNAME
npx wrangler secret put APP_PASSWORD
npx wrangler secret put SESSION_SECRET   # node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
npx wrangler secret put INGEST_TOKEN     # optional: lets the import scripts and userscripts write transactions (never read)

npx wrangler deploy
```

The VAPID key pair for push notifications is created by the Worker the first time it is needed and kept in KV, so it needs no secret.

`wrangler.toml` vars:

| Var | Meaning |
|---|---|
| `PLAID_ENV` | `sandbox` (test with `user_good` / `pass_good`) or `production` |
| `ALLOWED_ORIGINS` | Comma-separated frontend origins allowed by CORS |
| `PLAID_REDIRECT_URI` | Needed for OAuth banks (Chase and others). Must match **Allowed redirect URIs** in the Plaid Dashboard. |

Moving from Sandbox to Production needs the production secret. Banks must also be linked again, because access tokens belong to one environment.

**Optional private card art.** Card images are kept locally (`cards/`, `cardlib_build/`, both git-ignored) and uploaded straight to KV:

```bash
npx wrangler kv bulk put cardlib.json --binding DB --remote
```

### 2. Frontend (GitHub Pages)

1. Repo **Settings → Pages → Source: GitHub Actions**. You only do this once.
2. Set `workerUrl` in `front/config.js`.
3. Optional: add a `GOOGLE_MAPS_EMBED_KEY` repo secret to show maps in the transaction detail sheet.
4. Push. `.github/workflows/pages.yml` publishes `front/` on every change.

Local preview: `cd front && python -m http.server 8000`, then open <http://localhost:8000>. `localhost:8000` is already in `ALLOWED_ORIGINS`.

### 3. Hong Kong cards and the Apple Card

These cards have no Plaid connection, so their data comes in other ways:

- **Apple Card**: export the transactions CSV from Wallet and upload it from the Apple Card account sheet. Files can overlap; transactions already stored are skipped.
- **Amex HK**: run `node scripts/import_amex_hk.mjs` with the statement CSVs, or install `amex_hk_push.user.js` and open the Amex HK website. `amex-rewards-tracker.user.js` adds the quarterly bonus progress.
- **HSBC HK**: run `python scripts/import_hsbc_hk.py` with the statement PDFs, or install `hsbc_hk_push.user.js` and open HSBC online banking.

The scripts sign in with the app's username and password, or use `INGEST_TOKEN`. Statement files stay in git-ignored folders on your own computer.

---

## Security notes

- The Plaid secret and access tokens exist **only in the Worker and KV**. They never reach the browser or the repo.
- Login is checked against Worker secrets with a constant-time comparison. A successful login returns a **14-day HMAC-signed session token**. Rotating `SESSION_SECRET` signs out every device.
- **5 failed logins from one IP lock that IP out for 15 minutes.**
- CORS only allows the configured origins. Every data route needs a valid session.
- The ingest token can only write to the three `/api/manual/*` routes. It cannot read any data.
- `.gitignore` excludes `Credentials*`, `back/.dev.vars`, `.wrangler/`, the private card art and its KV import file, the Amex HK and HSBC HK statement folders, and `front/maps-key.js`.

## Notes

- Plaid amounts are positive for spending and negative for refunds and payments. Benefit-progress amounts are net of refunds.
- Points, currency conversions and benefit progress are estimates for personal tracking only.
