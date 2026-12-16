
(() => {
  'use strict';

  const form = document.querySelector('#f');
  const submit = form?.querySelector('[type="submit"]');
  const passwordInput = form?.querySelector('[name="password"]');
  const revenueInput = form?.querySelector('[name="annual_revenue"]');
  const showPasswordButton = document.querySelector('.show-password');
  const ownerInput = form?.querySelector('[name="owner"]');
  const emailInput = form?.querySelector('[name="email"]');
  const providerButtons = document.querySelectorAll('[data-provider]');

  let oauthUser = null;

  const MAX_REVENUE = 3000000;
  const REGISTRATION_STORAGE_KEY = 'cg_reg';

  function setMessage(message, error = true) {
    if (window.CG?.setMessage) {
      window.CG.setMessage('#msg', message, error);
      return;
    }

    const element = document.querySelector('#msg');

    if (element) {
      element.textContent = message;
      element.style.display = message ? 'block' : 'none';
      element.style.color = error ? '#dc2626' : '#16a34a';
    }
  }

  function formatPeso(value) {
    return Number(value).toLocaleString('en-PH', {
      style: 'currency',
      currency: 'PHP',
      maximumFractionDigits: 2
    });
  }

  function savePendingRegistration(registration) {
    try {
      localStorage.setItem(
        REGISTRATION_STORAGE_KEY,
        JSON.stringify(registration)
      );
    } catch (error) {
      console.error('Could not save registration details:', error);
      throw new Error(
        'Could not save registration details in this browser. Please enable browser storage and try again.'
      );
    }
  }

  function clearPendingRegistration() {
    localStorage.removeItem(REGISTRATION_STORAGE_KEY);
  }

  async function submitBusinessRegistration(registration) {
    const { data, error } = await window.sb.rpc('register_business', {
      p_name: registration.business_name,
      p_type: registration.business_type || null,
      p_address: registration.business_address || null,
      p_email: registration.email,
      p_contact: registration.business_contact || null,
      p_owner_name: registration.full_name,
      p_annual_revenue: registration.annual_revenue
    });

    if (error) throw error;

    if (!data) {
      throw new Error('Business registration was not saved.');
    }

    clearPendingRegistration();

    return data;
  }

  function providerLabel(provider) {
    return window.CG?.providerLabel?.(provider) || 'Social';
  }

  function oauthErrorMessage(error, provider) {
    return (
      window.CG?.oauthErrorMessage?.(error, provider) ||
      error?.message ||
      `${providerLabel(provider)} sign-up failed. Please try again.`
    );
  }

  function setFieldHidden(id, hidden) {
    const element = document.getElementById(id);
    if (element) element.hidden = hidden;
  }

  // Social sign-in returned to this page for an account without a profile yet.
  // Hide the password field and ask only for the business details.
  function enterOAuthCompletion(user) {
    oauthUser = user;

    const metadata = user.user_metadata || {};
    const provider = user.app_metadata?.provider || 'social';
    const label = providerLabel(provider);
    const email = user.email || '';

    if (ownerInput && !ownerInput.value) {
      ownerInput.value = metadata.full_name || metadata.name || '';
    }

    if (emailInput) {
      emailInput.value = email;
      emailInput.setAttribute('readonly', '');
      emailInput.removeAttribute('onfocus');
    }

    if (passwordInput) {
      passwordInput.disabled = true;
      passwordInput.required = false;
    }

    setFieldHidden('passwordField', true);
    setFieldHidden('passwordHint', true);
    setFieldHidden('orDivider', true);
    setFieldHidden('socialSignup', true);

    const note = document.getElementById('oauthNote');

    if (note) {
      note.textContent =
        `Signed in with ${label} as ${email}. Complete your business details below to finish registration. `;

      const switchButton = document.createElement('button');
      switchButton.type = 'button';
      switchButton.textContent = 'Use a different account';
      switchButton.addEventListener('click', async () => {
        switchButton.disabled = true;

        try {
          await window.sb.auth.signOut();
        } finally {
          window.location.replace('register.html');
        }
      });

      note.appendChild(switchButton);
      note.hidden = false;
    }

    if (submit) {
      submit.dataset.originalText = 'Complete registration';
      submit.textContent = 'Complete registration';
    }
  }

  async function initSessionState() {
    try {
      const { data, error } = await window.sb.auth.getSession();

      if (error || !data?.session?.user) return;

      const user = data.session.user;
      const profile = await window.CG?.getProfile?.(user.id);

      if (profile) {
        // Already registered: let the login page check approval and route.
        window.location.replace('login.html');
        return;
      }

      enterOAuthCompletion(user);

    } catch (error) {
      console.error('CyberGuard session check error:', error);
    }
  }

  if (!form) return;

  if (!window.sb) {
    setMessage(
      window.CG_CONFIG_ERROR ||
      'Supabase is not configured. Check supabase-config.js.'
    );

    if (submit) submit.disabled = true;

    console.error('CyberGuard: Supabase client is not initialized.');
    return;
  }

  // Warm up the provider availability check so clicking a social button is fast.
  window.CG?.prefetchOAuthSettings?.();

  // Show or hide password.
  showPasswordButton?.addEventListener('click', () => {
    if (!passwordInput) return;

    const hidden = passwordInput.type === 'password';

    passwordInput.type = hidden ? 'text' : 'password';

    showPasswordButton.setAttribute(
      'aria-label',
      hidden ? 'Hide password' : 'Show password'
    );
  });

  // Immediate revenue validation.
  revenueInput?.addEventListener('input', () => {
    const value = Number(revenueInput.value);

    if (revenueInput.value !== '' && value > MAX_REVENUE) {
      revenueInput.setCustomValidity(
        'Annual revenue cannot exceed ₱3,000,000.'
      );
    } else {
      revenueInput.setCustomValidity('');
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setMessage('');

    if (submit?.disabled) return;

    const formData = new FormData(form);

    const owner = String(formData.get('owner') || '').trim();
    const business = String(formData.get('biz') || '').trim();
    const email = String(
      oauthUser?.email || formData.get('email') || ''
    )
      .trim()
      .toLowerCase();

    const password = String(formData.get('password') || '');

    const businessType = String(formData.get('type') || '').trim();
    const businessAddress = String(formData.get('address') || '').trim();
    const businessContact = String(formData.get('contact') || '').trim();

    const revenueText = String(
      formData.get('annual_revenue') || ''
    ).trim();

    const annualRevenue = Number(revenueText);

    // Required fields.
    if (!owner || !business || !email || !revenueText) {
      setMessage('Please complete all required fields.');
      return;
    }

    // Password validation (not needed when completing a social sign-in).
    if (!oauthUser && password.length < 10) {
      setMessage('Password must be at least 10 characters.');
      return;
    }

    // Email validation.
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailPattern.test(email)) {
      setMessage('Please enter a valid email address.');
      return;
    }

    // Revenue validation.
    if (!Number.isFinite(annualRevenue) || annualRevenue < 0) {
      setMessage('Please enter a valid annual business revenue.');
      return;
    }

    if (annualRevenue > MAX_REVENUE) {
      setMessage(
        'Registration is not allowed. Annual business revenue must not exceed ₱3,000,000.'
      );
      return;
    }

    if (!Number.isFinite(annualRevenue * 100) ||
        Math.round(annualRevenue * 100) !== annualRevenue * 100) {
      setMessage('Annual revenue can have up to two decimal places.');
      return;
    }

    if (!formData.get('terms')) {
      setMessage('Please accept the Terms of Service and Privacy Policy.');
      return;
    }

    const registration = {
      full_name: owner,
      business_name: business,
      business_type: businessType,
      business_address: businessAddress,
      business_contact: businessContact,
      email,
      annual_revenue: annualRevenue
    };

    if (submit) {
      submit.disabled = true;
      submit.dataset.originalText ||= submit.textContent;
      submit.textContent = oauthUser
        ? 'Submitting application...'
        : 'Creating account...';
    }

    try {
      if (oauthUser) {
        // Social sign-in: the auth account already exists, so save only
        // the business application (pending Super Admin approval).
        await submitBusinessRegistration(registration);

        setMessage(
          'Your business application was submitted successfully. Your business is now pending Super Admin approval.',
          false
        );

        setTimeout(() => {
          window.location.replace('customer-dashboard.html');
        }, 1500);

        return;
      }

      // Create the authentication account.
      const { data, error } = await window.sb.auth.signUp({
        email,
        password,
        options: {
          data: {
            cg_registration_type: 'business',
            full_name: owner,
            business_name: business,
            business_type: businessType,
            business_address: businessAddress,
            business_contact: businessContact,
            annual_revenue: annualRevenue
          },
          emailRedirectTo: new URL(
            'login.html',
            window.location.href
          ).href
        }
      });

      if (error) throw error;

      // Preserve registration data in case email confirmation
      // is required and Supabase does not return a session.
      savePendingRegistration(registration);

      if (data?.session) {
        // Authenticated: create the business immediately.
        try {
          await submitBusinessRegistration(registration);

          setMessage(
            'Your account and business application were submitted successfully. Your business is now pending Super Admin approval.',
            false
          );

          setTimeout(() => {
            window.location.replace('customer-dashboard.html');
          }, 1500);

        } catch (registrationError) {
          console.error('Business registration RPC error:', registrationError);

          setMessage(
            'Your authentication account was created, but the business application could not be saved. Please log in and complete the pending registration. Details: ' +
            registrationError.message,
            true
          );
        }

      } else {
        // Email confirmation required.
        setMessage(
          'Your account was created successfully. Please confirm your email, then log in. Your business details are saved in this browser and must be submitted after login. Annual revenue: ' +
          formatPeso(annualRevenue) +
          '.',
          false
        );

        form.reset();
      }

    } catch (error) {
      console.error('CyberGuard Registration Error:', error);

      let message = error.message || 'Registration failed. Please try again.';

      const code = String(error.code || '').toLowerCase();
      const original = String(error.message || '').toLowerCase();

      if (
        code === 'user_already_exists' ||
        original.includes('already registered') ||
        original.includes('already exists')
      ) {
        message = 'This email is already registered. Please log in instead.';
      }

      setMessage(message, true);

    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent =
          submit.dataset.originalText || 'Create account';
      }
    }
  });

  // Social sign-up: start the OAuth redirect with Supabase, then finish the
  // business details on this page when the provider redirects back.
  providerButtons.forEach(button => {
    button.addEventListener('click', async () => {
      if (oauthUser) return;

      const provider = button.dataset.provider;
      const label = providerLabel(provider);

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
              'register.html',
              window.location.href
            ).href
          }
        });

        if (error) throw error;

      } catch (error) {
        console.error('CyberGuard social sign-up error:', error);
        providerButtons.forEach(item => { item.disabled = false; });
        setMessage(oauthErrorMessage(error, provider), true);
      }
    });
  });

  initSessionState();

  console.log('CyberGuard registration initialized.');
})();
