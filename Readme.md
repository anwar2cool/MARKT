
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
