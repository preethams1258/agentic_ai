# FareHawk AI — Multi-user travel workspace

React + Vite frontend for the FareHawk AI n8n travel search platform.

## What's included

- Supabase email/password authentication with email verification, password reset, and a registration form that collects full name and mobile number.
- User-specific saved travel searches loaded from `public.travel_searches`.
- Overview dashboard populated from the signed-in user's Supabase records.
- Price history populated only from `public.fare_observations` rows created from successful live search responses.
- No fabricated trips, fares, charts, price history, or demo fallback results.
- Search requests send the current Supabase access token to n8n as a Bearer token.
- Responsive sidebar navigation and existing FareHawk search, recommendations, compare, monitoring, and chatbot pages.

## 1. Install

```powershell
npm.cmd install
```

## 2. Configure environment

Copy `.env.example` to `.env` and set the Supabase publishable key from **Supabase → Project Settings → API Keys**.

```env
VITE_SUPABASE_URL=https://tfikbtjrkfymtpvxgxfd.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
VITE_N8N_SEARCH_WEBHOOK=https://farehawk-ai.app.n8n.cloud/webhook/farehawk-search
VITE_N8N_CHAT_WEBHOOK=https://farehawk-ai.app.n8n.cloud/webhook/farehawk-chat
VITE_N8N_CORS_ORIGIN=http://localhost:5173
```

Only use production webhook URLs after the corresponding n8n workflows are published. Configure the n8n webhook to allow the `Authorization` request header and your local frontend origin.

Never place Supabase service-role keys, provider API keys, Gmail credentials, Telegram bot tokens, or MSG91 secrets in this frontend.

## 3. Add real fare-history storage

The initial FareHawk schema contains `travel_searches`. Price history requires a separate observations table because a search record is not itself a time series.

Open **Supabase → SQL Editor → New Query**, paste and run `SUPABASE_PRICE_HISTORY.sql`.

This creates `public.fare_observations`, links each observation to its saved search and authenticated user, and enables Row Level Security. The frontend only inserts a fare observation when a successful live search returns a usable recommended fare. If no fare is returned, no observation is fabricated.

## 4. Run locally

```powershell
npm.cmd run dev
```

Open `http://localhost:5173`.

## Data behavior

- Overview reads the current user's `travel_searches` and `fare_observations` rows from Supabase.
- Price History reads only the current user's `fare_observations` rows.
- Empty database results produce clear empty states, never sample prices.
- Search history is persisted to Supabase after a successful n8n response.
- Deleting a travel search removes its linked observations through the database foreign-key cascade.

## Important backend requirements

- Keep RLS enabled on `profiles`, `travel_searches`, and all other user-owned tables.
- `travel_searches` must permit authenticated users to insert/select/delete rows only when `user_id = auth.uid()`.
- `fare_observations` policies are included in the migration file.
- n8n must validate the Supabase access token and derive the user ID from the verified token, not from an untrusted request body.
- Configure n8n CORS to allow the frontend origin and the `Authorization` header.

## Build

```powershell
npm.cmd run build
```
