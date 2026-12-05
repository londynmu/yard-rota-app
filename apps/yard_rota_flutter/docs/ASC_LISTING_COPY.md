# App Store Connect – ready-to-paste copy (English U.K.)

Use this while filling **Yard Rota** → Distribution / App Information / Privacy.  
Staff-only app → prefer **Unlisted** after first approval: https://developer.apple.com/support/unlisted-app-distribution/

China banners on the Distribution page: ignore unless you sell in China Mainland.

---

## 1. App Information

| Field | Value |
|---|---|
| Name | Yard Rota |
| Subtitle (30 chars max) | Yard shifts & breaks |
| Bundle ID | com.shunters.rota |
| SKU | yard-rota-ios |
| Primary language | English (U.K.) |
| Category primary | Business |
| Category secondary | Productivity (optional) |
| Content rights | Does not contain third-party content you do not have rights to |
| Age rating | Complete questionnaire → typically **4+** (no unrestricted web, no gambling, etc.) |

**Privacy Policy URL:** `https://shunters.net/privacy-policy.html`  
**Support URL:** `https://shunters.net`  
**Marketing URL (optional):** leave blank or `https://shunters.net`  
**Copyright:** `2026 Michal Warda` (or your company name)

---

## 2. Version page (iOS App → 4.3.1 or current build)

If ASC still says **1.0**, either edit the version number to **4.3.1** (to match the IPA) or keep 1.0 only if the uploaded build is also 1.0. Our IPA is **4.3.1 (11)** — prefer matching.

### Promotional text (optional, 170 chars)

```text
Plan shifts, book breaks, complete PreCheck, and get reminders — built for yard shunters.
```

### Description

```text
Yard Rota helps approved yard staff manage their shifts and day-to-day yard work.

• See your rota and availability
• Book and track breaks during your shift
• Complete tug PreCheck with photos
• Get push reminders for breaks, PreCheck, and rota updates
• Sign in with email and password, or a passkey (Face ID / Touch ID)

Access is for approved staff only. New accounts must complete a profile and wait for administrator approval.

Support: support@shunters.net
Privacy: https://shunters.net/privacy-policy.html
```

### Keywords (100 chars max, comma-separated, no spaces after commas preferred)

```text
rota,shifts,breaks,yard,shunter,precheck,tug,logistics,schedule,staff
```

### What's New (for this version)

```text
First iOS release with push notifications and passkey sign-in (Face ID / Touch ID).
```

### Screenshots

Required for App Store submission (TestFlight can work with a processed build first).

- At least iPhone 6.7" / 6.9" screenshots (portrait).
- Take from the running app: Home / Breaks, Calendar or My Rota, PreCheck, Account.
- English UI only (already in the app).

### App Review contact

| Field | Suggestion |
|---|---|
| First name | Michal |
| Last name | Warda |
| Phone | your mobile |
| Email | tideend@gmail.com |

### Demo account (App Review Information)

Use a **pre-approved shunter** account with some rota/break data:

```text
Email: <demo shunter email>
Password: <demo password>

Notes for reviewer:
This app is for approved yard staff only. Sign in with the demo account above.
Accounts are created by staff and approved by a yard administrator.
Camera is used only to scan tug QR codes and attach PreCheck photos.
Account deletion: Home → Account → Delete account.
Passkeys are optional; password sign-in always works.
```

### Export compliance

- Encryption: **No** (or: uses only standard HTTPS / exempt encryption).  
  Matches `ITSAppUsesNonExemptEncryption = false`.

### Advertising Identifier

- No / does not use IDFA.

---

## 3. App Privacy (sidebar → App Privacy)

**Do you or your third-party partners collect data?** → **Yes**

**Tracking?** → **No** (NSPrivacyTracking = false)

Add these data types (all **Linked to identity**, **not used for tracking**):

| Data type | Purpose |
|---|---|
| Email Address | App Functionality |
| Name | App Functionality |
| User ID | App Functionality |
| Photos or Videos | App Functionality (PreCheck / profile) |
| Other User Content | App Functionality (rota, breaks, availability, PreCheck answers) |
| Product Interaction | Analytics (first-party screen views only) |

No advertising data, no precise location required for listing (unless you later add it).

Privacy Policy URL again: `https://shunters.net/privacy-policy.html`

---

## 4. TestFlight first (recommended order)

1. Transporter → upload `Yard Rota.ipa`.
2. Wait until build appears under **TestFlight** (processing can take 5–30 min).
3. Add yourself as Internal Tester → install on iPhone.
4. Smoke-test login, passkey, push.
5. Then finish Distribution listing + screenshots.
6. Request **Unlisted App** before / after first public-style release.
7. Only then **Add for Review**.

China / AIGC compliance banners: skip if Availability does **not** include China Mainland.

---

## 5. Availability

- Countries: United Kingdom (and any other you need).  
- **Unlisted** once approved (staff link only) — do not rely on a public browseable listing.
