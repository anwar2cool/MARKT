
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

## Stripe Connect sandbox checkout

The payment routes are implemented for **test mode only**. The server accepts
only an `sk_test_` key; live keys are deliberately rejected until a separate
owner-approved release.

- Sellers start Express payout onboarding with `POST /api/stripe/connect/onboard`.
- Seller readiness is checked with `GET /api/stripe/connect/status`.
- A signed-in buyer starts a one-listing Checkout Session with
  `POST /api/checkout` and JSON `{"listingId": 123}`.
- Destination charges retain an 8% MARKT application fee and route the
  remainder to the seller's connected account. MARKT pays Stripe processing
  fees and carries destination-charge refund/dispute exposure.
- Register `POST /api/stripe/webhook` in Stripe Workbench and subscribe to
  `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.expired`, `charge.refunded`,
  `charge.dispute.created`, and `charge.dispute.closed`.
- The webhook verifies Stripe signatures against the raw request body and
  stores event IDs to prevent duplicate order updates.

Configure `STRIPE_SECRET_KEY` with a test secret, `STRIPE_WEBHOOK_SECRET`
with the test endpoint signing secret, and `PUBLIC_BASE_URL` in the server's
encrypted environment. Do not use live keys. Seller transfers are not the same
as bank payouts; connected sellers must complete Stripe's verification and
add an eligible payout account. Processing-fee reconciliation and refund
controls are not implemented yet, so net profit and actual bank payouts are
not reported as if known.

## JARVIS data bridge

The private `GET /api/jarvis/overview` endpoint now reports marketplace
counts and verified sandbox order totals. It is read-only and protected by
`JARVIS_ADMIN_API_KEY`. Keep the endpoint on a persistent Node host with
persistent database storage; the current SQLite database must not be treated
as durable on a serverless filesystem.
