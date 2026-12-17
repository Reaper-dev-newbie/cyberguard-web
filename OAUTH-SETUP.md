# CyberGuard — Google / Facebook / Apple sign-in setup

The social buttons on `login.html` and `register.html` are wired in code.
They only work after each provider is enabled in the **Supabase Dashboard** for
project `ngwtwzwlusujhypgvhld` — that part cannot be done from this repo.

> Current status: the project's `/auth/v1/settings` endpoint reports
> `google: false`, `facebook: false`, `apple: false`. Until a provider is
> enabled, clicking its button keeps you on the page and shows
> "&lt;Provider&gt; sign-in is not enabled yet..." instead of redirecting to
> Supabase's raw JSON error page. The app checks the public auth settings
> before starting OAuth, so this friendly message appears immediately.

## 1. Supabase URL Configuration (do this first)

Supabase Dashboard → **Authentication** → **URL Configuration**:

- **Site URL:** `http://localhost:3000` (change to your production URL when deployed)
- **Redirect URLs** — add each URL that the app may redirect back to:
  - `http://localhost:3000/frontend/login.html`
  - `http://localhost:3000/frontend/register.html`
  - `https://your-production-domain/frontend/login.html` (when deployed)
  - `https://your-production-domain/frontend/register.html` (when deployed)

The app sends `redirectTo` equal to those exact pages. If a URL is not on this
list, Supabase ignores it and redirects to the Site URL instead, and the page
shows a "redirect URL is not allowed" message.

## 2. Provider callback URL (same for all three providers)

Give this URL to Google, Facebook, and Apple as the authorized redirect /
callback URI:

```
https://ngwtwzwlusujhypgvhld.supabase.co/auth/v1/callback
```

## 3. Google

1. Go to the [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **OAuth consent screen**.
   - User type: **External**
   - Fill in app name, user support email, developer contact email.
   - Scopes: `openid`, `email`, `profile` (these are added by default for sign-in).
   - While testing, add your own Google account under **Test users**; publish the app when ready.
2. Go to **Credentials** → **Create credentials** → **OAuth client ID** → **Web application**.
   - **Authorized JavaScript origins:**
     - `http://localhost:3000`
     - your production origin (for example `https://your-production-domain`)
   - **Authorized redirect URIs:**
     - `https://ngwtwzwlusujhypgvhld.supabase.co/auth/v1/callback`
3. Copy the **Client ID** and **Client secret**.
4. Supabase Dashboard → **Authentication** → **Sign In / Providers** → **Google**:
   - Enable the provider.
   - Paste Client ID and Client Secret → **Save**.

## 4. Facebook

1. Go to [Meta for Developers](https://developers.facebook.com/apps/) → **Create App**.
2. Add the **Facebook Login** product, then open **Facebook Login → Settings**:
   - **Valid OAuth Redirect URIs:** `https://ngwtwzwlusujhypgvhld.supabase.co/auth/v1/callback`
   - Enable Client OAuth Login and Web OAuth Login → **Save changes**.
3. Open **Use Cases** → **Authentication and Account Creation** → edit and make sure
   `public_profile` and `email` are added. Without `email`, Facebook does not
   return the user's email and sign-in cannot complete.
4. Open **App Settings → Basic** and copy the **App ID** and **App secret**.
5. Supabase Dashboard → **Authentication** → **Sign In / Providers** → **Facebook**:
   - Enable the provider.
   - Paste the App ID and App Secret → **Save**.
6. While the Meta app is in Development mode, only accounts added under
   **App Roles → Roles** (testers/admins) can sign in. Switch the app to **Live**
   for public use (Meta requires a privacy policy URL and data-use details).

## 5. Apple

Requires a paid Apple Developer Program membership.

1. In the [Apple Developer Console](https://developer.apple.com/account/):
   - Create an **App ID** (if needed) and a **Services ID** (for example `com.yourteam.cyberguard.web`).
   - Enable **Sign in with Apple** on the Services ID.
   - Configure the Services ID website URLs:
     - Domains: `ngwtwzwlusujhypgvhld.supabase.co`
     - Return URL: `https://ngwtwzwlusujhypgvhld.supabase.co/auth/v1/callback`
   - Under **Keys**, create a key with **Sign in with Apple** enabled and download
     the `.p8` file (it can only be downloaded once). Note the **Key ID** and your **Team ID**.
2. Supabase Dashboard → **Authentication** → **Sign In / Providers** → **Apple**:
   - Enable the provider.
   - **Client IDs:** the Services ID (listed first for web sign-in).
   - **Team ID**, **Key ID**, and the private key contents (`.p8` file).
   - **Save**.

## How it behaves in the app

- **Login page (`login.html`)**
  - "Sign in with Google / Facebook / Apple" calls `supabase.auth.signInWithOAuth()`
    and returns to `login.html`.
  - Existing CyberGuard accounts then follow the normal path: account active →
    business `approved`/`active` → dashboard, else the usual pending/rejected message.
  - Social accounts with no CyberGuard profile yet are sent to `register.html`
    to complete business registration (next section).
- **Register page (`register.html`)**
  - The G / f / ● buttons start the same OAuth redirect, returning to `register.html`.
  - If the account has no profile yet, the page hides the password field and
    social buttons, prefills the owner name and email from the provider, and the
    button becomes **Complete registration**. Submitting calls the existing
    `register_business` RPC, creating the pending business + `business_owner` profile.
  - "Use a different account" signs out and reloads the normal registration form.
  - If the account already has a profile, it is sent to `login.html`, which routes
    it normally.

## Quick test after enabling a provider

1. Start the app (`npm run dev`) and open `http://localhost:3000/frontend/login.html`.
2. Click **Sign in with Google** → choose an account.
3. First-time social account → lands on `register.html` with a "Signed in with Google
   as ..." note → fill in business details → **Complete registration**.
4. Log in as Super Admin and approve the business.
5. Go to `http://localhost:3000/frontend/business.html` → the header shows
   **Go to dashboard**.

## Troubleshooting

| Message shown | Meaning / fix |
|---|---|
| "Google sign-in is not enabled yet..." | Enable the provider in Supabase → Authentication → Sign In / Providers. |
| "redirect URL is not allowed" | Add the login/register page URLs under Authentication → URL Configuration → Redirect URLs. |
| "Redirect URI mismatch" (from Facebook) | The Valid OAuth Redirect URI in the Meta app must be exactly `https://ngwtwzwlusujhypgvhld.supabase.co/auth/v1/callback`. |
| "email is not provided" / missing email from Facebook | Add the `email` permission in the Meta app's use case. |
| An existing email/password user gets a separate account when using Google | Supabase normally auto-links identities with the same email. Make sure the email is verified and the account was created with the same email address. |

Never put provider client secrets or service-role keys in `public/frontend/*` files — they belong only in the Supabase Dashboard.
