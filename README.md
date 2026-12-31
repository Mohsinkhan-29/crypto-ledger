# Coinfolio

Read-only Binance spot tracker. `backend/` (Node 22, no dependencies) runs on Render, `frontend/` (static) runs on Vercel.

## 1. Binance API key
Account > API Management > Create API > System generated (HMAC).
Leave **only "Enable Reading"** ticked. Never enable trading or withdrawals.

## 2. GitHub
Push this folder to a **private** repo. Never commit your key.

## 3. Render (backend)
New > Blueprint > pick the repo. When asked, enter `BINANCE_API_KEY`, `BINANCE_API_SECRET`
and `DASHBOARD_PASSWORD` (12+ random characters).
The region must not be in the US. If the logs show `Binance 451`, recreate the service in Singapore.

## 4. Vercel (frontend)
New Project > same repo > Root Directory `frontend` > Framework "Other" > Deploy.
Open the site, enter your Render URL and dashboard password.

Then set `ALLOWED_ORIGIN` on Render to your Vercel URL (no trailing slash).

## Behaviour
- The first load scans every stablecoin pair and takes several minutes. The header shows progress.
- Free Render sleeps after about 15 idle minutes; history is rescanned on wake. A paid instance stays up.
- Prices refresh every 5 seconds; fills arrive over Binance's user data stream.

## Not included
Futures, margin, funding wallet, pairs quoted in BTC/BNB, deposits and withdrawals.
P&L uses average cost. Fees paid in BNB are valued at today's price. It is not a tax report.

## Check
`cd backend && npm test`
