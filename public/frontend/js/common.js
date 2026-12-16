
/* ==========================================
   CYBERGUARD SHARED SUPABASE CLIENT
   Used by Login, Customer Dashboard,
   and Super Admin.
========================================== */

(() => {
  const cfg = window.CYBERGUARD_SUPABASE;

  // Check Supabase configuration.
  if (
    !window.supabase ||
    !cfg ||
    !cfg.url ||
    !cfg.anonKey ||
    cfg.url.includes('YOUR_SUPABASE') ||
    cfg.anonKey.includes('YOUR_SUPABASE')
  ) {
    console.error(
      'CyberGuard: Supabase URL / anon key are not configured.'
    );

    window.CG_CONFIG_ERROR =
      'Supabase URL / anon key are not configured.';

    return;
  }

  // Initialize Supabase client.
  window.sb = window.supabase.createClient(
    cfg.url,
    cfg.anonKey,
    {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    }
  );

  window.CG = {

    // Get authenticated user's profile.
    async getProfile(userId) {
      const { data, error } = await window.sb
        .from('profiles')
        .select('id,business_id,full_name,role,is_active')
        .eq('id', userId)
        .maybeSingle();

      if (error) throw error;

      return data;
    },

    // Get business information.
    async getBusiness(businessId) {
      const { data, error } = await window.sb
        .from('businesses')
        .select('*')
        .eq('id', businessId)
        .maybeSingle();

      if (error) throw error;

      return data;
    },

    // Redirect users according to their role.
    redirectForRole(role) {
      if (role === 'super_admin') {
        window.location.replace('/frontend/superadmin.html');
        return;
      }

      if (
        ['business_owner', 'business_admin', 'employee'].includes(role)
      ) {
        window.location.replace('/frontend/customer-dashboard.html');
        return;
      }

      window.location.replace('/frontend/login.html');
    },

    // Display messages.
    setMessage(selector, message, isError = true) {
      const el = document.querySelector(selector);

      if (!el) return;

      el.textContent = message || '';
      el.dataset.kind = isError ? 'error' : 'success';
    },

    // Friendly names for the social sign-in providers.
    providerLabel(provider) {
      return {
        google: 'Google',
        facebook: 'Facebook',
        apple: 'Apple'
      }[provider] || 'Social';
    },

    // Providers that are disabled in Supabase only report an error after the
    // browser leaves the app for Supabase's /authorize URL, which then shows a
    // raw JSON error page. Read the public auth settings first so the page can
    // show a readable message instead of navigating away.
    _oauthSettings: undefined,

    _loadOAuthSettings() {
      if (this._oauthSettings) return this._oauthSettings;

      const base = String(cfg.url || '').replace(/\/+$/, '');
      const key = cfg.anonKey;

      const request = (async () => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);

        try {
          const response = await fetch(`${base}/auth/v1/settings`, {
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`
            },
            signal: controller.signal
          });

          if (!response.ok) return null;

          const settings = await response.json();
          return settings?.external || null;
        } catch (error) {
          return null;
        } finally {
          clearTimeout(timer);
        }
      })();

      this._oauthSettings = request;

      // Do not keep a failed or timed-out check forever; let a later click retry.
      request.then(external => {
        if (!external && this._oauthSettings === request) {
          this._oauthSettings = undefined;
        }
      });

      return request;
    },

    // Start loading the provider settings as soon as the login/register page
    // opens, so the first click does not have to wait for the request.
    prefetchOAuthSettings() {
      this._loadOAuthSettings();
    },

    async oauthProviderDisabled(provider) {
      const external = await this._loadOAuthSettings();

      // Only an explicit false means disabled. If the check failed or the
      // provider is missing, fall through to the normal OAuth flow.
      return Boolean(external) && external[provider] === false;
    },

    // Turn Supabase OAuth errors into readable messages.
    oauthErrorMessage(error, provider) {
      const label = window.CG.providerLabel(provider);
      const message = String(error?.message || '');

      if (!message) {
        return `${label} sign-in could not be started. Please try again.`;
      }

      if (/provider is not enabled/i.test(message)) {
        return `${label} sign-in is not enabled yet. Use email and password, or ask the administrator to enable ${label} in Supabase.`;
      }

      if (
        /redirect/i.test(message) &&
        /(not allowed|invalid|whitelist)/i.test(message)
      ) {
        return `${label} sign-in redirect URL is not allowed. Ask the administrator to add this site to the Supabase redirect URLs.`;
      }

      return message;
    },

    // Escape HTML values.
    escape(value) {
      return String(value ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[ch]));
    }
  };
})();

/* Idle sign-out for every page that loads common.js (15 minutes, same as /dashboard). */
(function () {
  const LIMIT = 15 * 60 * 1000;
  const PUBLIC = /login\.html|register\.html|business\.html/;
  if (PUBLIC.test(location.pathname)) return;
  let last = Date.now();
  const touch = () => { last = Date.now(); };
  ['click', 'keydown', 'mousemove', 'touchstart', 'scroll'].forEach(e => document.addEventListener(e, touch, { passive: true }));
  setInterval(async () => {
    if (Date.now() - last < LIMIT || !window.sb) return;
    const { data } = await window.sb.auth.getSession();
    if (!data.session) return;
    await window.sb.auth.signOut();
    sessionStorage.setItem('cg_timeout', '1');
    location.replace('login.html');
  }, 5000);
})();
