# CyberGuard Web

CyberGuard is a cybersecurity risk and incident management web app for small businesses in the Philippines. It helps business owners track assets, risks, security controls, incidents, employee awareness, and compliance readiness.

## Team

- **Andrie Asaph Ildefonso** — Project Developer
- **Carl Patrick C. Lorono** — System Developer
- **John Lloyd Otero** — Research and Documentation

## Tech stack

- **Next.js 16** (React 18) — app shell and `/dashboard` route
- **Static frontend** in `public/frontend/` — landing, login, register, customer dashboard, Super Admin portal
- **Supabase** — Auth (email/password + OAuth), Postgres, Row Level Security, Edge Functions
- **Vanilla JS + CSS** for the static pages

## Project structure

```
app/                         Next.js routes (redirects / -> /frontend/business.html, /dashboard)
components/                  React dashboard modules
lib/                         Supabase client + shared React hook
public/frontend/             Static HTML/CSS/JS pages
  business.html              Landing page
  login.html / register.html Auth pages (email/password + social sign-in)
  customer-dashboard.html    Business owner/admin/employee portal
  superadmin.html            Super Admin approval + management portal
  css/                       Page stylesheets (shared design system)
  js/                        Supabase config, auth scripts, page logic
  assets/team/               Team photos
supabase/functions/          Edge Functions (cafe-bridge webhook example)
*.sql                        Database schema and additive patches
OAUTH-SETUP.md               Google / Facebook / Apple sign-in setup
CAFE-SETUP.md                HomeBrew Cafe integration webhook guide
public/frontend/SETUP_SUPABASE.txt   Supabase connection + first Super Admin notes
```

## Run locally

Prerequisites: Node.js 20+ and npm.

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env.local` from `.env.example` and fill in your Supabase Project URL and publishable/anon key.
   - `public/frontend/js/supabase-config.js` holds the same public URL and publishable key for the static pages (the static pages do not read `.env.local`).
   - **Never** use a `service_role` / secret key in `.env.local`, `supabase-config.js`, or any file under `public/`. Those keys belong only in Supabase Edge Function secrets.
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000) — it redirects to `/frontend/business.html`.

> Serve the app through `npm run dev` / `npm start`. Do not open the HTML files directly from disk; the scripts expect HTTP and relative Supabase redirects.

## Main URLs

| Page | URL |
| --- | --- |
| Landing | `http://localhost:3000/frontend/business.html` |
| Login | `http://localhost:3000/frontend/login.html` |
| Register business | `http://localhost:3000/frontend/register.html` |
| Customer dashboard | `http://localhost:3000/frontend/customer-dashboard.html` |
| Super Admin portal | `http://localhost:3000/frontend/superadmin.html` |
| Next.js dashboard | `http://localhost:3000/dashboard` |

## Database setup (Supabase)

Run the SQL files in **Supabase Dashboard → SQL Editor**, in this order:

1. `cyberguard_supabase.sql` — core schema, RLS, RPCs, seed subscription plans
2. `cyberguard_supabase_additive_patch.sql` — Super Admin read policies + signup trigger
3. `cyberguard_employees.sql` — employee invites
4. `cyberguard_fix_requirements.sql` — access based on business approval
5. `cyberguard-messaging-schema.sql`
6. `cyberguard-messaging-notifications.sql`

The SQL files are not executed automatically by the app.

### Roles and routing

| Role | Landing after login |
| --- | --- |
| `super_admin` (active) | `/frontend/superadmin.html` |
| `business_owner`, `business_admin`, `employee` | `/frontend/customer-dashboard.html` |

New business registrations start as `pending` and can only log in after a Super Admin approves the business in **New Business Registrations** in the Super Admin portal.

### Create the first Super Admin

Registering through the website only creates business accounts. To create an admin:

1. **Supabase Dashboard → Authentication → Users → Add user → Create new user** (enable Auto Confirm). Copy the user UUID.
2. In **SQL Editor**:

   ```sql
   insert into public.profiles (id, full_name, role, business_id, is_active)
   values ('AUTH_USER_UUID', 'Platform Admin', 'super_admin', null, true)
   on conflict (id) do update
     set role = 'super_admin',
         business_id = null,
         is_active = true,
         full_name = excluded.full_name;
   ```

3. Log in at `/frontend/login.html` with that account — you are redirected to the Super Admin portal, where pending businesses can be approved or rejected.

## Social sign-in (Google / Facebook / Apple)

The buttons are already wired. Providers must be enabled in the Supabase Dashboard with real OAuth credentials and redirect URLs — see [OAUTH-SETUP.md](OAUTH-SETUP.md). Until enabled, clicking a social button shows a friendly in-page message instead of leaving the site.

## Known limits

- Threat monitoring, intrusion detection, and malware detection pages are integration-dependent; the app does not ship endpoint antivirus or network IDS sensors.
- Platform-wide notifications are not configured in the current schema.
- Payment approval is manual through the Super Admin portal after checking the payment record and proof.
- Team member 3 (John Lloyd Otero) currently uses an initials avatar on the landing page until a photo is added under `public/frontend/assets/team/`.

## Security notes

- The Supabase URL and publishable/anon key in `public/frontend/js/supabase-config.js` are client-side values protected by Row Level Security. They are safe to ship in the browser.
- Never commit `.env.local`, `service_role` keys, OAuth client secrets, or the `cg_...` integration key. `.gitignore` excludes local env files.
