
# MARKT

A public marketplace website.

## Features
- Public marketplace browsing
- Buyer and seller accounts
- Product listing submissions
- Product image uploads
- Search and price sorting
- Seller levels
- AI moderation screening
- Admin listing review
- Light and dark themes

## Setup

1. Install Node.js.
2. Run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set a secure SESSION_SECRET.
5. Add your OpenAI API key to enable AI screening.
6. Run `npm start`.

The website runs on the configured PORT.

## Important

Listings require human approval before becoming public.

Payments, seller payouts, email verification, password recovery,
listing editing, and the 8% commission settlement are not yet active.

Use persistent storage when deploying. Do not use this starter
configuration as a production marketplace without security review.

## JARVIS read-only business overview

The server can expose a private, read-only marketplace overview for JARVIS.
Set `JARVIS_ADMIN_API_KEY` to a random secret of at least 32 characters in
the server's encrypted environment variables. Configure the same value as
`MARKT_ADMIN_API_KEY` in JARVIS's encrypted server environment. Never put
either value in browser code, GitHub, or chat.

JARVIS calls `GET /api/jarvis/overview` from its server using the
`x-jarvis-admin-key` header. The endpoint returns aggregate marketplace
counts, a limited moderation queue, recent listing metadata, and active
auction summaries. It does not return passwords, customer email addresses,
or message bodies. Requests are rate-limited and responses are not cached.

Financial values deliberately remain unavailable until Stripe checkout,
verified payment webhooks, refunds, and payout records are implemented.
The endpoint reports this explicitly instead of estimating revenue from
listing prices or bids. This endpoint is read-only and cannot approve
listings, change accounts, issue refunds, or move money.
