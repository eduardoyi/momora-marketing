# Gift Momora pages

Four pages sell and deliver a gift of Momora Plus (a year, optionally with one printed memory book). The backend is the `gift-orders` Edge Function and the `redeem_gift` RPC in the app repo (`docs/plans/gift-subscriptions.md`).

| Page | Source | Output | Indexed | Analytics |
|---|---|---|---|---|
| Landing page and purchase | `src/pages/gift.html`, `src/css/gift-landing.css`, `src/js/gift-landing.js` | `/gift/` | yes (in sitemap) | normal site GTM |
| After payment: choose how to give it, and manage | `gift-manage.html`, `gift-manage-script.js` | `/gift/manage/` | noindex | none |
| Recipient claim | `gift-claim.html`, `gift-claim-script.js` | `/gift/claim/` | noindex | none |
| Printable card | `gift-card.html`, `gift-card-script.js` | `/gift/card/` | noindex | none |

Shared code: `src/js/gift-common.js` (`window.MomoraGift`: API call, `deliverAtFor`, code normalization, date formatting), `src/css/gift.css`, `src/css/gift-fonts.css` (local fonts for the private pages), and the vendored MIT QR encoder `src/js/vendor/qrcode.js` (qrcode-generator 2.0.4, license header kept).

## Config

Same as the friends pass: `npm run build` reads `MOMORA_SUPABASE_URL` and `MOMORA_SUPABASE_ANON_KEY` and injects them as `window.MOMORA_GIFT_CONFIG`. These are public client values; never use a service-role key. Without them the pages build but every request shows a retry error. The Edge Function must be deployed with `GIFT_SITE_ORIGIN` pointing at this site, since Stripe returns buyers to `/gift/manage/?session_id=...` and cancels to `/gift/?checkout=cancelled`.

## Flows

- Buy: a plan button calls `create_checkout` with the product and goes to the returned Stripe URL. Nothing else is asked. If the visitor used the card maker, their names and note go along and are saved with the gift, so they are filled in after payment on any device. `?checkout=cancelled` restores the card.
- Manage: `?session_id=cs_...` calls `confirmation`, polling every 2 seconds for about 30 seconds, then moves the manage token into `#<token>` and loads `get_manage` (polling on while it still says `awaiting_payment`, because Stripe's redirect can beat its webhook). A `needs_setup` gift shows the setup form: print a card or have us email it, the names and the note. "In a hurry?" shows the link and code, which work from payment on. `set_delivery` saves the form. "Change the details" reopens it until the gift is claimed, including switching between card and email; a gift already sent is re-sent now. Email goes out at 9:00 in the buyer's local time on the chosen date; today after 9:00 means now. The token stays in the fragment so a bookmark works; fragments are never sent to a server.
- Claim: `#XXXX-XXXX-XXXX-XXXX` (or typed in, any case, dashes optional) calls `preview`, then email one-time code sign-in (Supabase Auth over `fetch`, as on the pass page), then `redeem_gift`. A failed redeem retries with the verified session, never reusing the spent code.
- Card: `#<manage token>` calls `get_manage`; only `ready_to_give` renders the card. The QR code of `claimUrl` is drawn in the browser from numbers only, so the URL never leaves the page. Print layout is one landscape US Letter sheet, printed on one side: back of the card on the left, front on the right, 10x7 inches with corner crop marks and fold marks. Cut and folded with the printing outside, it is a 5x7 card (`@media print`, `@page` margin 0).

## Privacy rules

- Private pages: `noindex, nofollow`, `no-referrer`, no GTM, no third-party assets.
- Claim codes and manage tokens live only in the URL fragment. The claim page removes the fragment from history before any request. Never add them to query strings, logs or analytics.
- The buy page may use site analytics, but never send names, emails or notes to it. The scripts do not push anything to `dataLayer`.
- Names and notes are always inserted with `textContent`. The only `innerHTML` is the generated QR svg on the card page.

## The landing page

- `/gift/` speaks to the giver (friends, family, shower guests), not the parent, and works all year. `#holiday-banner` (sticky, links to the prices) shows only from November 15 to December 31. The framed drawings are static markup generated with the frame code in `src/js/home.js`.
- The card maker must match the real card at `/gift/card/`. Both use `src/js/gift-card-extras.js`. `fitNote` sizes the note to fill the space above the QR strip, so change both card layouts together.
- Browser storage: `sessionStorage["momora-gift-draft"]` holds the parents, giver and note (also sent with `create_checkout`). `sessionStorage["momora-gift-card"]` holds the kids' names and the photo (resized to 1500 px), which are never sent to a server. They survive checkout in the same tab; on another device the buyer adds them again on the card page.
- A campaign or language version: copy the page and add it to `GIFT_PAGES` and the options branch in `build.js`. Keep prices, refund terms and book shipping countries in step.

## Extending

Add a new status by extending `describe()` in `gift-manage-script.js` and a test in `tests/gift.test.js`. Run `node --test tests/*.test.js` and `npm run build`. Both delivery options were tested end to end in Stripe test mode on 2026-12-11. A claim through Auth on the live project has not been tested.
