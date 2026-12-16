
(() => {
  const form = document.querySelector('#f');
  const msg = '#msg';
  const submit = form?.querySelector('[type="submit"]');
  const providerButtons = document.querySelectorAll('[data-provider]');

  const setMessage = (text, error = true) =>
    window.CG?.setMessage(msg, text, error);

  if (!window.sb) {
    setMessage(
      window.CG_CONFIG_ERROR ||
      'Supabase is not configured. Check supabase-config.js.'
    );

    if (submit) submit.disabled = true;
    return;
  }

  // Warm up the provider availability check so clicking a social button is fast.
  window.CG?.prefetchOAuthSettings?.();

  // Show an error returned by the OAuth provider after redirecting back.
  const oauthError = (() => {
    const hash = new URLSearchParams(location.hash.replace(/^#/, ''));
    const query = new URLSearchParams(location.search);
    const code = hash.get('error') || query.get('error');
    return code
      ? hash.get('error_description') || query.get('error_description') || code
      : '';
  })();

  if (oauthError) {
    setMessage(`Social sign-in was not completed: ${oauthError}`);
  }

  // Check the user's profile and business approval status.
  async function routeSession(session) {
    if (!session?.user) return;

    try {
      const profile = await window.CG.getProfile(session.user.id);

      if (!profile) {
        const provider = session.user.app_metadata?.provider;

        // A social sign-in that is not linked to a business yet:
        // continue to the registration form to finish the business details.
        if (provider && provider !== 'email') {
          window.location.replace('register.html');
          return;
        }

        setMessage(
          'Your account has no CyberGuard profile. Please contact the administrator.'
        );
        return;
      }

      if (!profile.is_active) {
        await window.sb.auth.signOut();
        setMessage(
          'Your CyberGuard account is inactive. Please contact the administrator.'
        );
        return;
      }

      // Super Admin does not need a business approval.
      if (profile.role === 'super_admin') {
        window.CG.redirectForRole(profile.role);
        return;
      }

      if (!profile.business_id) {
        setMessage(
          'Your account is not connected to a registered business.'
        );
        return;
      }

      // Check business approval directly from Supabase.
      const { data: business, error } = await window.sb
        .from('businesses')
        .select('id, name, status')
        .eq('id', profile.business_id)
        .maybeSingle();

      if (error) throw error;

      if (!business) {
        setMessage(
          'Your business record could not be found. Please contact the administrator.'
        );
        return;
      }

      if (business.status === 'pending') {
        setMessage(
          'Your business registration is still pending Super Admin approval. You can log in after it has been approved.'
        );
        return;
      }

      if (business.status === 'rejected') {
        setMessage(
          'Your business registration was rejected. Please contact the administrator.'
        );
        return;
      }

      if (business.status === 'suspended') {
        setMessage(
          'Your business account is suspended. Please contact the administrator.'
        );
        return;
      }

      if (!['approved', 'active'].includes(business.status)) {
        setMessage(
          'Your business does not currently have dashboard access.'
        );
        return;
      }

      // Approved businesses can proceed directly.
      window.CG.redirectForRole(profile.role);

    } catch (error) {
      setMessage(
        error.message || 'Unable to verify your account.'
      );
    }
  }

  // Ask for the authenticator code if MFA is on. Returns false if not passed.
  function askCode() {
    return new Promise(resolve => {
      const code = window.prompt('Enter the 6-digit code from your authenticator app:');
      resolve(code);
    });
  }

  async function mfaThenRoute(session) {
    const ok = await window.CG_MFA.ensure(window.sb, askCode);
    if (!ok) { setMessage('Verification failed. Please log in again.'); return; }
    routeSession(session);
  }

  // Check existing login session.
  window.sb.auth.getSession().then(({ data, error }) => {
    if (error) {
      setMessage(error.message);
    } else if (data.session) {
      mfaThenRoute(data.session);
    }
  });

  // Login form.
  form?.addEventListener('submit', async event => {
    event.preventDefault();
    setMessage('');

    const values = new FormData(form);
    const email = String(values.get('email') || '').trim();
    const password = String(values.get('password') || '');

    if (!email.includes('@')) {
      setMessage('Please enter a valid registered email address.');
      return;
    }

    if (!password) {
      setMessage('Please enter your password.');
      return;
    }

    if (submit) {
      submit.disabled = true;
      submit.dataset.originalText ||= submit.textContent;
      submit.textContent = 'Signing in...';
    }

    try {
      const { data, error } =
        await window.sb.auth.signInWithPassword({
          email,
          password
        });

      if (error) throw error;

      sessionStorage.setItem('cg_login', '1');

      await mfaThenRoute(data.session);

    } catch (error) {
      setMessage(error.message || 'Login failed. Please try again.');

    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent =
          submit.dataset.originalText || 'Login to your account';
      }
    }
  });

  // Password reset.
  document.querySelector('#forgot')?.addEventListener(
    'click',
    async () => {
      const email = document
        .querySelector('[name="email"]')
        ?.value.trim();

      if (!email || !email.includes('@')) {
        setMessage('Enter your registered email address first.');
        return;
      }

      try {
        const { error } =
          await window.sb.auth.resetPasswordForEmail(email, {
            redirectTo: new URL(
              'login.html',
              location.href
            ).href
          });

        if (error) throw error;

        setMessage(
          'If an account exists for that email, a password reset link has been sent.',
          false
        );

      } catch (error) {
        setMessage(error.message);
      }
    }
  );

  // Social login providers.
  providerButtons.forEach(button => {
    button.addEventListener('click', async () => {
      const provider = button.dataset.provider;
      const label = window.CG?.providerLabel?.(provider) || 'Social';

      providerButtons.forEach(item => { item.disabled = true; });
      setMessage(`Redirecting to ${label}...`, false);

      try {
        if (await window.CG?.oauthProviderDisabled?.(provider)) {
          throw new Error('Unsupported provider: provider is not enabled');
        }

        const { error } = await window.sb.auth.signInWithOAuth({
          provider,
          options: {
            redirectTo: new URL(
              'login.html',
              location.href
            ).href
          }
        });

        if (error) throw error;

      } catch (error) {
        providerButtons.forEach(item => { item.disabled = false; });
        setMessage(
          window.CG?.oauthErrorMessage?.(error, provider) ||
          error.message ||
          `${label} sign-in failed.`
        );
      }
    });
  });
})();
