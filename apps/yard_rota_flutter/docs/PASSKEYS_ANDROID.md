# Passkeys on Android (owner checklist)

True passkey sign-in (Supabase Auth WebAuthn). **PWA stays on email + password.** iOS is deferred.

## 1. Supabase Dashboard (`jkjvtvwedjiupxoibpld`)

1. **Authentication → Passkeys** → enable Passkey authentication.
2. Set and keep stable:
   - **Relying Party Display Name:** `Yard Rota`
   - **Relying Party ID:** `shunters.net`
   - **Relying Party Origins:** `https://shunters.net`
3. **Authentication → Providers:** leave **Email** enabled (required for PWA and password backup).
4. Do not change existing redirect URLs.
5. Smoke-test: open `https://shunters.net` and sign in with email + password.

## 2. SHA-256 fingerprints

Upload keystore (`~/yard-rota-upload.jks`, alias `upload`):

```bash
keytool -list -v -keystore ~/yard-rota-upload.jks -alias upload
```

Also copy **App signing key certificate SHA-256** from Google Play Console → App integrity.

Put **both** values (colon-separated hex) into:

`public/.well-known/assetlinks.json`

Replace the `REPLACE_WITH_*` placeholders. Redeploy web (merge to `flutter` / Netlify) so:

`https://shunters.net/.well-known/assetlinks.json`

opens as JSON with **no redirect**.

## 3. After deploy

1. Confirm PWA password login still works.
2. Install the Android build, sign in with password, Account → Security → Add passkey.
3. Sign out, then Sign in with passkey.

Password sign-in remains on the login screen as backup.
