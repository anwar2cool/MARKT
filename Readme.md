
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

## Supabase sign-in

The storefront keeps its existing Supabase project URL and publishable key
in `public/main.js`. These are public client values; never replace the
publishable key with a service-role key.

Email/password authentication uses Supabase Auth. To enable Google or Apple
sign-in, enable each provider in the Supabase project's Authentication
settings and add the provider credentials there. Google requires an OAuth
client ID and secret. Apple requires its Services ID, Team ID, Key ID, and
private key. Register the callback URL shown by Supabase with each provider,
and add the deployed storefront URL to Supabase's allowed redirect URLs.

The storefront calls the `markt-api` Supabase Edge Function, whose source is
not included in this repository. That function must independently require an
authenticated user for listing creation and seller-only actions; the public
listings action should remain available without signing in. Client-side
checks improve the flow but are not a substitute for server-side
authorization.
