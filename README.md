# Laapiz Ops

Your own Linnworks-style dashboard: one place for stock, orders and profit across
Temu, Amazon (FBA and FBM), eBay, TikTok Shop and Shopify.

## What's in it

- **Dashboard**: orders to ship, 30-day sales by channel, stock value, low stock, recent stock movements.
- **Products & stock**: one row per SKU, linked to its listing on each channel (with units per sale for multipacks, and FBA vs FBM). Every stock change is recorded.
- **Invoices**: upload a supplier invoice (PDF or photo). Claude reads the lines, you check and match them, then *Add to stock* updates quantities and the weighted average landed cost (delivery is spread over the lines).
- **Orders**: one queue for every channel. Self-shipped orders take stock automatically, cancellations give it back, FBA orders never touch your stock.
- **Channels**: what each platform needs for API access, fees per channel, sync status.

## Setup

1. Supabase project `laapiz-ops`: run `supabase/migrations/*.sql` in the SQL editor (safe to re-run).
2. Copy `.env.example` to `.env.local` and fill in the values.
3. `npm install && npm run dev`, open http://localhost:3000 and create the owner account
   (the first account to sign up becomes the owner; later accounts must be added to `ops_team`).

Deploy on Vercel with the same environment variables.
