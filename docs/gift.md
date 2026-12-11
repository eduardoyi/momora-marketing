# Gift Momora pages

Four pages sell and deliver a gift of Momora Plus (a year, optionally with one printed memory book). The backend is the `gift-orders` Edge Function and the `redeem_gift` RPC in the app repo (`docs/plans/gift-subscriptions.md`).

| Page | Source | Output | Indexed | Analytics |
|---|---|---|---|---|
| Buy a gift | `src/pages/gift.html`, `src/js/gift-script.js` | `/gift/` | yes (in sitemap) | normal site GTM |
| Buyer confirmation and manage | `gift-manage.html`, `gift-manage-script.js` | `/gift/manage/` | noindex | none |
| Recipient claim | `gift-claim.html`, `gift-claim-script.js` | `/gift/claim/` | noindex | none |
| Printable card | `gift-card.html`, `gift-card-script.js` | `/gift/card/` | noindex | none |

Shared code: `src/js/gift-common.js` (`window.MomoraGift`: API call, `deliverAtFor`, code normalization, date formatting), `src/css/gift.css`, `src/css/gift-fonts.css` (local fonts for the private pages), and the vendored MIT QR encoder `src/js/vendor/qrcode.js` (qrcode-generator 2.0.4, license header kept).

## Config

Same as the friends pass: `npm run build` reads `MOMORA_SUPABASE_URL` and `MOMORA_SUPABASE_ANON_KEY` and injects them as `window.MOMORA_GIFT_CONFIG`. These are public client values; never use a service-role key. Without them the pages build but every request shows a retry error. The Edge Function must be deployed with `GIFT_SITE_ORIGIN` pointing at this site, since Stripe returns buyers to `/gift/manage/?session_id=...` and cancels to `/gift/?checkout=cancelled`.

## Flows

- Buy: pick product, pick delivery (email or give it yourself), `create_checkout`, redirect to the returned Stripe URL. Email delivery sends `deliverAt` as 9:00 in the buyer's local time on the chosen date; today after 9:00 means now. Dates are clamped inside the server's 400-day window. The form is kept in `sessionStorage` (try/catch) so `?checkout=cancelled` can restore it. It is cleared on a normal visit and after payment is confirmed.
- Manage: `?session_id=cs_...` calls `confirmation`, polling every 2 seconds for about 30 seconds, then moves the manage token into `#<token>` and loads `get_manage`. A receipt-email link opens `#<token>` directly. The token stays in the fragment so a bookmark works; fragments are never sent to a server. `update_delivery` handles email and date changes; a gift already sent is re-sent now.
- Claim: `#XXXX-XXXX-XXXX-XXXX` (or typed in, any case, dashes optional) calls `preview`, then email one-time code sign-in (Supabase Auth over `fetch`, as on the pass page), then `redeem_gift`. A failed redeem retries with the verified session, never reusing the spent code.
- Card: `#<manage token>` calls `get_manage`; only `ready_to_give` renders the card. The QR code of `claimUrl` is drawn in the browser from numbers only, so the URL never leaves the page. Print layout is one landscape US Letter sheet, printed on one side: back of the card on the left, front on the right, 10x7 inches with corner crop marks and fold marks. Cut and folded with the printing outside, it is a 5x7 card (`@media print`, `@page` margin 0).

## Privacy rules

- Private pages: `noindex, nofollow`, `no-referrer`, no GTM, no third-party assets.
- Claim codes and manage tokens live only in the URL fragment. The claim page removes the fragment from history before any request. Never add them to query strings, logs or analytics.
- The buy page may use site analytics, but never send names, emails or notes to it. The scripts do not push anything to `dataLayer`.
- Names and notes are always inserted with `textContent`. The only `innerHTML` is the generated QR svg on the card page.

## Campaign landing pages

- `/gift/for-parents/` (`src/pages/gift-for-parents.html`, `src/css/gift-for-parents.css`, `src/js/gift-for-parents.js`) is the ad landing page for gift buyers (grandparents, friends, shower guests). It speaks to the giver, runs all year and makes no API calls. `#holiday-banner` (sticky, links to the prices) shows only from November 15 to December 31. The framed drawings are static markup generated with the frame code in `src/js/home.js`.
- Every CTA hands off to `/gift/?from=parents[&product=year|year_book]` and writes the typed details to `sessionStorage["momora-gift-prefill"]`. `gift-script.js` reads that key once on a normal visit, then deletes it. `?product=` picks the product. Filling in the card preselects "I'll give it myself".
- The card preview must match the real card at `/gift/card/`. Both use `src/js/gift-card-extras.js`: the kids' names and the photo for the front live in `sessionStorage["momora-gift-card"]` (the photo resized to 1500 px in the browser) and are never sent to a server. `fitNote` sizes the note to fill the space above the QR strip, so change both card layouts together. They survive checkout in the same tab; on another device the buyer adds them again on the card page.
- A new campaign or language version: copy the page, add it to `GIFT_PAGES` and the options branch in `build.js`, and reuse the same prefill key. Keep the prices, the refund terms and the book shipping countries in step with `/gift/`.

## Extending

Add a new status by extending `describe()` in `gift-manage-script.js` and a test in `tests/gift.test.js`. Run `node --test tests/*.test.js` and `npm run build`. The flows have not been tested against live Stripe, Auth or the database.
