# Friends pass page

The private link is `/pass/#<48 lowercase hex characters>`. The fragment is read in memory and immediately removed from browser history. The page has no analytics or third-party assets. It sends the token only to the authenticated redemption RPC; it must not be added to logs or query strings.

The site build accepts `MOMORA_SUPABASE_URL` and `MOMORA_SUPABASE_ANON_KEY` as environment variables. Set them to the same project's public URL and publishable/anon key used by the app in the production build environment. These values are public client configuration, not service credentials. Ordinary builds work without them, but pass redemption shows a retry error until they are configured. Never use a service-role key. Ensure the project's Auth email template sends a code and its allowed origins support this site.

The page calls Supabase Auth OTP and verifies it before invoking `redeem_friend_pass(p_token)`. A failed redemption can be retried without reusing the one-time code. Run `node --test tests/pass.test.js` and `npm run build` to validate changes. The flow has not been tested against live Auth or the database.
