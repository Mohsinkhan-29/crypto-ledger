# Coinfolio

Read-only Binance spot portfolio and P&L dashboard. Next.js, React, TypeScript, Tailwind, Recharts, PostgreSQL.

It opens in **demo mode** (clearly labelled) until you sign in and connect Binance.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in DATABASE_URL and APP_SECRET
npm run dev                  # http://localhost:3000
npm test                     # P&L calculation checks
```

Without `DATABASE_URL` only the demo works. Tables are created automatically.

## Deploy on Render (web app + database)

1. Push this folder to a GitHub repository.
2. Render → New → **Blueprint** → pick the repository. `render.yaml` creates the web service and Postgres in Frankfurt and generates `APP_SECRET`.
3. Open the URL, create your account, then set `ALLOW_SIGNUP=false` in the service's Environment tab.

Render's free plan sleeps when idle, and its free Postgres expires after a limited period. Use a paid plan or an external database to keep data.

## Deploy on Vercel

1. Create a Postgres database in an EU region (Neon or Supabase, for example) and copy its pooled connection string.
2. Vercel → Add New → Project → import the repository.
3. Add `DATABASE_URL`, `APP_SECRET` (`openssl rand -base64 48`) and `ALLOW_SIGNUP`.
4. Deploy. `vercel.json` runs the functions in Frankfurt (`fra1`).

Choose **one** of Render or Vercel; each runs the whole app.

## Create the Binance API key

- Binance → API Management → create a system-generated (HMAC) key.
- Tick **Enable Reading** only. A key that can trade, transfer or withdraw is rejected.
- IP restriction: on Render, add the outbound IP addresses listed under the service's **Connect** menu. Standard Vercel functions have no fixed IP, so use Render if you want this.

**Error 451 / "restricted location":** Binance blocks some server regions, including the US. Keep the EU region, or try another one. Binance.US accounts are not supported. Check that Binance's terms allow you to use it where you live.

## How P&L is calculated

- Weighted average cost per coin, valued in USD. Stablecoins count as $1.
- Realized = sale value − average cost − fees. Conversions and coin-to-coin trades count as sales.
- Unrealized = current value − cost basis. Total = realized + unrealized.
- Deposits, P2P buys and fiat buys enter at market value on that date. Withdrawals leave at cost. Neither is profit; withdrawal network fees are losses.
- Rewards and interest enter at market value on the day received, so only later price changes show as P&L.
- Performance = total P&L ÷ everything brought in from outside (deposits, P2P, fiat).
- Today's P&L and daily bars are the change in total P&L, with days split at 00:00 UTC.

## Limits

- Spot, Funding and flexible Earn (`LD…`) balances only. No futures, margin, locked Earn or staking. Moves into those show as a balance difference, valued at cost.
- P2P history: Binance serves only about the last 6 months. Dust conversions: only the latest records.
- History older than your chosen start date is missing, and the app warns you when that affects a coin.
- A normal sync checks pairs for coins you hold or have moved. Use **Deep scan** in Settings for coins bought and fully sold.
- Sync runs while the dashboard is open (no background job). It resumes where it stopped.
- Balances refresh every 5 minutes; prices stream live over Binance's public WebSocket.
- Order history is not shown separately: filled orders appear as trades.

## Security

- The API secret is encrypted with AES-256-GCM, used only on the server and never returned to the browser.
- Requests are signed server-side. The code has no order or withdrawal calls.
- Passwords are hashed with scrypt; 5 wrong attempts lock sign-in for 15 minutes.
- **Disconnect** deletes the key and all synced data.
- Changing `APP_SECRET` makes stored keys unreadable: disconnect and connect again.

Figures are for monitoring, not tax reporting. Compare them with Binance before relying on them.
