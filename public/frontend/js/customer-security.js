/* =========================================================
   CYBERGUARD PROFILE SECURITY CARDS
   Adds two functional cards to the Business Profile page:
     1. Two-step login (TOTP authenticator app)
     2. Invite an employee (owner / admin only)

   Waits for customer-dashboard.js to load the signed-in
   customer, then renders inside #page-profile.
========================================================= */
(() => {
  'use strict';

  const OWNER_ROLES = ['business_owner', 'business_admin'];
  const ACTIVE_BUSINESS_STATUSES = ['approved', 'active'];

  const MFA_ICON = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3 5 6v5c0 4.4 2.9 8.3 7 9.5 4.1-1.2 7-5.1 7-9.5V6l-7-3Z"/>
      <path d="m9.2 12.1 2 2 3.8-4.1"/>
    </svg>`;

  const INVITE_ICON = `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="3.2"/>
      <path d="M3.5 19.5c.4-3 2.7-4.8 5.5-4.8s5.1 1.8 5.5 4.8"/>
      <path d="M18 7v6M15 10h6"/>
    </svg>`;

  const $ = (selector, root = document) => root.querySelector(selector);

  function setMessage(el, text, kind) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'cg-sec-msg';
    if (text) {
      el.classList.add('show', kind || 'info');
    }
  }

  function clearMessage(el) {
    if (!el) return;
    el.textContent = '';
    el.className = 'cg-sec-msg';
  }

  function setLoading(button, loading, loadingLabel, idleLabel) {
    if (!button) return;

    if (loading) {
      if (!button.dataset.idleLabel) {
        button.dataset.idleLabel = button.textContent.trim();
      }
      if (loadingLabel) button.textContent = loadingLabel;
      button.disabled = true;
    } else {
      button.textContent = idleLabel || button.dataset.idleLabel || button.textContent;
      delete button.dataset.idleLabel;
      button.disabled = false;
    }
  }

  async function copyToClipboard(text) {
    if (!text) return false;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      /* Fall through to the legacy copy method. */
    }

    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function wireCopy(button, getText, onResult) {
    if (!button) return;

    button.addEventListener('click', async () => {
      const text = getText();
      const ok = await copyToClipboard(text);

      if (onResult) onResult(ok, text);
      if (!ok) return;

      if (!button.dataset.idleLabel) {
        button.dataset.idleLabel = button.textContent.trim();
      }

      button.textContent = 'Copied!';
      window.clearTimeout(Number(button.dataset.copyTimer || 0));
      button.dataset.copyTimer = String(window.setTimeout(() => {
        button.textContent = button.dataset.idleLabel || 'Copy';
      }, 1600));
    });
  }

  function describeMfaError(error) {
    const raw = String(error?.message || error || '').trim();

    if (!raw) return 'Something went wrong with two-step login. Please try again.';

    if (/(mfa|totp|factor).*(not enabled|disabled|not available|unsupported)|(not enabled|disabled).*(mfa|totp)/i.test(raw)) {
      return 'Authenticator-app login is not enabled on this Supabase project yet. Turn on TOTP in Supabase Dashboard → Authentication → Multi-Factor Auth, then try again.';
    }

    if (/invalid.*(code|totp|otp)|(code|totp|otp).*(invalid|incorrect)|verification failed/i.test(raw)) {
      return 'That code did not match. Check the current code in your authenticator app and try again.';
    }

    if (/expired/i.test(raw)) {
      return 'That code expired. Try again with the current code from your app.';
    }

    if (/too many|rate limit/i.test(raw)) {
      return 'Too many attempts. Wait a minute and try again.';
    }

    if (/factor.*(not found|does not exist|invalid)/i.test(raw)) {
      return 'Your setup session expired. Close this setup and click “Turn on” to restart.';
    }

    if (/network|failed to fetch|fetch failed|timeout/i.test(raw)) {
      return 'Network problem. Check your connection and try again.';
    }

    return raw;
  }

  function describeInviteError(error) {
    const raw = String(error?.message || error || '').trim();
    const lower = raw.toLowerCase();

    if (!raw) return 'Could not create an invite code. Please try again.';

    if (/not authorized|has_active_subscription|active subscription/.test(lower)) {
      return 'Your business needs an approved, active account before you can invite employees. Ask the Super Admin to approve your registration.';
    }

    if (/is_manager|permission|row-level security|policy|not allowed/.test(lower)) {
      return 'Only the business owner or a business admin can create invite codes.';
    }

    if (/could not find the function|does not exist|schema cache|pgrst202|create_employee_invite/.test(lower)) {
      return 'Employee invites are not set up on the server yet. Run cyberguard_employees.sql in the Supabase SQL Editor, then try again.';
    }

    if (/invalid.*email|email.*invalid/.test(lower)) {
      return 'Enter a valid employee email address, or leave the field blank.';
    }

    if (/network|failed to fetch|fetch failed|timeout/.test(lower)) {
      return 'Network problem. Check your connection and try again.';
    }

    return raw;
  }

  /* =====================================================
     TWO-STEP LOGIN CARD
  ===================================================== */

  function initMfaCard(card) {
    const sb = window.sb;
    const mfa = sb?.auth?.mfa;

    const actions = $('#cgMfaActions', card);
    const startBtn = $('#cgMfaStart', card);
    const setup = $('#cgMfaSetup', card);
    const qr = $('#cgMfaQr', card);
    const secretEl = $('#cgMfaSecret', card);
    const copyBtn = $('#cgMfaCopy', card);
    const form = $('#cgMfaForm', card);
    const codeInput = $('#cgMfaCode', card);
    const verifyBtn = $('#cgMfaVerify', card);
    const cancelBtn = $('#cgMfaCancel', card);
    const msg = $('#cgMfaMsg', card);

    let factorId = null;
    let currentSecret = '';
    let enabled = false;
    let enrolling = false;
    let verifying = false;
    let unavailable = false;

    if (!mfa || typeof mfa.enroll !== 'function') {
      setMessage(
        msg,
        'Two-step login is not available with this Supabase client. Update the Supabase script and reload the page.',
        'err'
      );
      if (startBtn) startBtn.disabled = true;
      return;
    }

    const verifiedFactors = data =>
      Array.isArray(data?.totp)
        ? data.totp.filter(f => f.status === 'verified')
        : [];

    const unverifiedTotpFactors = data => {
      const all = Array.isArray(data?.all) ? data.all : [];
      return all.filter(f =>
        (f.factor_type || f.factorType) === 'totp' &&
        f.status !== 'verified'
      );
    };

    function showOnState(announce) {
      enabled = true;
      factorId = null;
      currentSecret = '';
      codeInput.value = '';
      secretEl.textContent = '';
      qr.removeAttribute('src');
      setup.hidden = true;
      startBtn.hidden = true;
      actions.innerHTML =
        '<span class="cg-status-chip">Two-step login is on</span>';

      if (announce) {
        setMessage(
          msg,
          'Two-step login is on. You will enter a 6-digit code from your authenticator app each time you log in.',
          'ok'
        );
      }
    }

    function hideSetup() {
      factorId = null;
      currentSecret = '';
      codeInput.value = '';
      secretEl.textContent = '';
      qr.removeAttribute('src');
      setup.hidden = true;
    }

    async function refreshState() {
      setLoading(startBtn, true, 'Checking…');

      try {
        const { data: listed, error } = await mfa.listFactors();
        if (error) throw error;

        if (verifiedFactors(listed).length) {
          showOnState(false);
          setMessage(msg, 'Two-step login is on for this account.', 'ok');
          return;
        }

        setLoading(startBtn, false, null, 'Turn on');
      } catch (err) {
        const text = describeMfaError(err);

        if (/not enabled on this Supabase project/i.test(text)) {
          unavailable = true;
          startBtn.textContent = 'Unavailable';
          startBtn.disabled = true;
          setMessage(msg, text, 'info');
          return;
        }

        setLoading(startBtn, false, null, 'Turn on');
      }
    }

    startBtn.addEventListener('click', async () => {
      if (enrolling || enabled || unavailable) return;

      enrolling = true;
      clearMessage(msg);
      setLoading(startBtn, true, 'Preparing…');

      try {
        const { data: listed, error: listError } = await mfa.listFactors();
        if (listError) throw listError;

        if (verifiedFactors(listed).length) {
          showOnState(true);
          return;
        }

        // Remove leftover unverified attempts so a fresh QR code can be enrolled.
        for (const stale of unverifiedTotpFactors(listed)) {
          try {
            await mfa.unenroll({ factorId: stale.id });
          } catch (_) {
            /* Ignore stale factors that cannot be removed. */
          }
        }

        const { data: enrolled, error: enrollError } = await mfa.enroll({
          factorType: 'totp',
          friendlyName: 'CyberGuard',
          issuer: 'CyberGuard'
        });
        if (enrollError) throw enrollError;

        const totp = enrolled?.totp || {};
        if (!enrolled?.id || !totp.qr_code || !totp.secret) {
          throw new Error('The server did not return a valid authenticator setup.');
        }

        factorId = enrolled.id;
        currentSecret = totp.secret;
        qr.src = totp.qr_code;
        secretEl.textContent = totp.secret;
        codeInput.value = '';
        copyBtn.textContent = 'Copy key';
        delete copyBtn.dataset.idleLabel;
        startBtn.hidden = true;
        setup.hidden = false;
        codeInput.focus();
      } catch (err) {
        const text = describeMfaError(err);

        if (/not enabled on this Supabase project/i.test(text)) {
          unavailable = true;
          setMessage(msg, text, 'info');
        } else {
          setMessage(msg, text, 'err');
        }
      } finally {
        enrolling = false;

        if (enabled) {
          startBtn.hidden = true;
        } else if (unavailable) {
          startBtn.hidden = false;
          startBtn.textContent = 'Unavailable';
          startBtn.disabled = true;
          delete startBtn.dataset.idleLabel;
        } else {
          setLoading(startBtn, false, null, 'Turn on');
        }
      }
    });

    codeInput.addEventListener('input', () => {
      const digits = codeInput.value.replace(/\D/g, '').slice(0, 6);
      if (codeInput.value !== digits) codeInput.value = digits;
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (verifying || enabled) return;

      const code = codeInput.value.replace(/\D/g, '').slice(0, 6);
      codeInput.value = code;

      if (code.length !== 6) {
        setMessage(msg, 'Enter the 6-digit code shown in your authenticator app.', 'err');
        codeInput.focus();
        return;
      }

      if (!factorId) {
        setMessage(msg, 'Your setup session expired. Close this setup and click “Turn on” again.', 'err');
        return;
      }

      verifying = true;
      clearMessage(msg);
      codeInput.disabled = true;
      cancelBtn.disabled = true;
      setLoading(verifyBtn, true, 'Checking…');

      try {
        const { data: challenge, error: challengeError } = await mfa.challenge({ factorId });
        if (challengeError) throw challengeError;

        const { error: verifyError } = await mfa.verify({
          factorId,
          challengeId: challenge?.id,
          code
        });
        if (verifyError) throw verifyError;

        showOnState(true);
      } catch (err) {
        const text = describeMfaError(err);
        setMessage(msg, text, 'err');

        if (/setup session expired/i.test(text)) {
          const staleId = factorId;
          hideSetup();
          startBtn.hidden = false;
          startBtn.disabled = false;
          startBtn.textContent = 'Turn on';
          if (staleId) {
            try {
              await mfa.unenroll({ factorId: staleId });
            } catch (_) {
              /* Ignore cleanup errors. */
            }
          }
        } else {
          codeInput.value = '';
          codeInput.focus();
        }
      } finally {
        verifying = false;
        codeInput.disabled = false;
        cancelBtn.disabled = false;
        setLoading(verifyBtn, false, null, 'Confirm');
      }
    });

    cancelBtn.addEventListener('click', async () => {
      if (verifying) return;

      cancelBtn.disabled = true;
      const staleId = factorId;
      hideSetup();
      clearMessage(msg);
      startBtn.hidden = false;
      startBtn.disabled = false;
      startBtn.textContent = 'Turn on';

      if (staleId) {
        try {
          await mfa.unenroll({ factorId: staleId });
        } catch (_) {
          /* Nothing else to clean up. */
        }
      }

      cancelBtn.disabled = false;
    });

    wireCopy(copyBtn, () => currentSecret, ok => {
      if (!ok) {
        setMessage(
          msg,
          'Could not copy automatically. Select the setup key and copy it manually.',
          'err'
        );
      }
    });

    refreshState();
  }

  /* =====================================================
     EMPLOYEE INVITE CARD
  ===================================================== */

  function initInviteCard(card, customer) {
    const sb = window.sb;
    const form = $('#cgInviteForm', card);
    const emailInput = $('#cgInvEmail', card);
    const makeBtn = $('#cgInvMake', card);
    const note = $('#cgInviteNote', card);
    const result = $('#cgInviteResult', card);
    const codeEl = $('#cgInvCode', card);
    const hint = $('#cgInvHint', card);
    const copyBtn = $('#cgInvCopy', card);
    const msg = $('#cgInvMsg', card);

    const status = String(customer?.business?.status || '').toLowerCase();
    const inviteAllowed = ACTIVE_BUSINESS_STATUSES.includes(status);
    let busy = false;

    if (!inviteAllowed) {
      const reasons = {
        pending: 'Your business registration is still pending Super Admin approval. You can invite employees once your account is approved.',
        rejected: 'Your business registration was rejected, so employee invites are turned off. Contact the Super Admin for help.',
        suspended: 'Your business account is suspended, so employee invites are turned off. Contact the Super Admin for help.'
      };

      note.textContent = reasons[status] ||
        'Employee invites are available once your business account is approved and active.';
      note.hidden = false;
      emailInput.disabled = true;
      makeBtn.disabled = true;
      makeBtn.title = 'Available after your business is approved';
    }

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;

      if (!inviteAllowed) {
        setMessage(
          msg,
          'Your business must be approved and active before you can invite employees.',
          'err'
        );
        return;
      }

      const email = emailInput.value.trim().toLowerCase();

      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setMessage(
          msg,
          'Enter a valid employee email address, or leave the field blank to create a general invite code.',
          'err'
        );
        emailInput.focus();
        return;
      }

      busy = true;
      clearMessage(msg);
      emailInput.disabled = true;
      setLoading(makeBtn, true, 'Creating…');

      try {
        const { data, error } = await sb.rpc('create_employee_invite', {
          p_email: email || null
        });
        if (error) throw error;

        const code = String(data ?? '').trim();
        if (!code) throw new Error('The server did not return an invite code.');

        codeEl.textContent = code;
        hint.textContent = email
          ? `Share this code with ${email}. It works once and expires in 7 days.`
          : 'Share this code with your employee. It works once and expires in 7 days.';
        result.hidden = false;
        copyBtn.textContent = 'Copy code';
        delete copyBtn.dataset.idleLabel;
        emailInput.value = '';
        setMessage(
          msg,
          'Invite code created. Copy it now — it will not be shown again after you reload the page.',
          'ok'
        );
      } catch (err) {
        setMessage(msg, describeInviteError(err), 'err');
      } finally {
        busy = false;
        emailInput.disabled = false;
        setLoading(makeBtn, false, null, 'Create invite code');
      }
    });

    wireCopy(copyBtn, () => codeEl.textContent.trim(), ok => {
      if (!ok) {
        setMessage(
          msg,
          'Could not copy automatically. Select the invite code and copy it manually.',
          'err'
        );
      }
    });
  }

  /* =====================================================
     RENDER + BOOT
  ===================================================== */

  function renderSecurity(page, customer) {
    if (!page || !customer || !window.sb) return;
    if (document.getElementById('profileSecurityGrid')) return;

    const role = String(customer?.profile?.role || '').toLowerCase();
    const canInvite = OWNER_ROLES.includes(role);

    const grid = document.createElement('div');
    grid.className = 'profile-security-grid';
    grid.id = 'profileSecurityGrid';

    grid.innerHTML = `
      <div class="panel cg-security-card" id="cgMfaCard">
        <div class="cg-sec-head">
          <div class="cg-sec-icon blue">${MFA_ICON}</div>
          <div class="cg-sec-heading">
            <h3>Two-step login (authenticator app)</h3>
            <p>Extra protection for your CyberGuard account.</p>
          </div>
        </div>
        <p class="cg-sec-text">Use Google Authenticator, Microsoft Authenticator, or a similar app. Once it is on, you will enter a 6-digit code from the app each time you log in.</p>
        <div class="cg-inline-actions" id="cgMfaActions">
          <button type="button" class="cg-btn cg-btn-primary" id="cgMfaStart">Turn on</button>
        </div>
        <div class="cg-mfa-setup" id="cgMfaSetup" hidden>
          <div class="cg-mfa-qr-wrap">
            <img id="cgMfaQr" alt="QR code to add CyberGuard to your authenticator app" width="150" height="150">
          </div>
          <div class="cg-mfa-details">
            <p class="cg-sec-text">Scan this QR code with your authenticator app, then enter the 6-digit code it shows.</p>
            <div class="cg-secret-row">
              <code id="cgMfaSecret" aria-label="Manual setup key"></code>
              <button type="button" class="cg-btn cg-btn-ghost cg-btn-sm" id="cgMfaCopy">Copy key</button>
            </div>
            <form class="cg-inline-form" id="cgMfaForm" novalidate>
              <label class="cg-sr-only" for="cgMfaCode">6-digit code from authenticator app</label>
              <input class="cg-input" id="cgMfaCode" name="code" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code">
              <button type="submit" class="cg-btn cg-btn-primary" id="cgMfaVerify">Confirm</button>
            </form>
            <div class="cg-inline-actions cg-mfa-cancel-row">
              <button type="button" class="cg-link-btn" id="cgMfaCancel">Cancel setup</button>
            </div>
          </div>
        </div>
        <div class="cg-sec-msg" id="cgMfaMsg" role="status" aria-live="polite"></div>
      </div>

      ${canInvite ? `
      <div class="panel cg-security-card" id="cgInviteCard">
        <div class="cg-sec-head">
          <div class="cg-sec-icon green">${INVITE_ICON}</div>
          <div class="cg-sec-heading">
            <h3>Invite an employee</h3>
            <p>Add a teammate to your business workspace.</p>
          </div>
        </div>
        <p class="cg-sec-text">Create a one-time invite code. Your employee enters it on the <a href="join.html" target="_blank" rel="noopener">join page</a> to create their account. Codes expire after 7 days and work once.</p>
        <div class="cg-invite-note" id="cgInviteNote" hidden></div>
        <form class="cg-invite-form" id="cgInviteForm" novalidate>
          <label class="cg-field-label" for="cgInvEmail">Employee email <span>(optional — locks the code to one email)</span></label>
          <input class="cg-input" id="cgInvEmail" name="email" type="email" autocomplete="off" maxlength="254" placeholder="employee@business.com">
          <div class="cg-inline-actions">
            <button type="submit" class="cg-btn cg-btn-primary" id="cgInvMake">Create invite code</button>
          </div>
        </form>
        <div class="cg-invite-result" id="cgInviteResult" hidden>
          <small>Invite code</small>
          <div class="cg-invite-code-row">
            <code id="cgInvCode"></code>
            <button type="button" class="cg-btn cg-btn-ghost cg-btn-sm" id="cgInvCopy">Copy code</button>
            <a class="cg-btn cg-btn-ghost cg-btn-sm" href="join.html" target="_blank" rel="noopener">Open join page ↗</a>
          </div>
          <p class="cg-sec-hint" id="cgInvHint">Share this code with your employee. It works once and expires in 7 days.</p>
        </div>
        <div class="cg-sec-msg" id="cgInvMsg" role="status" aria-live="polite"></div>
      </div>` : ''}
    `;

    page.appendChild(grid);

    initMfaCard($('#cgMfaCard', grid));

    if (canInvite) {
      initInviteCard($('#cgInviteCard', grid), customer);
    }
  }

  let booted = false;

  function boot() {
    if (booted) return;

    const page = document.getElementById('page-profile');
    const customer = window.CG_CUSTOMER;

    if (!page || !customer || !window.sb) return;

    renderSecurity(page, customer);
    booted = true;
  }

  function start() {
    if (window.CG_CUSTOMER) {
      boot();
      if (booted) return;
    }

    document.addEventListener('cg:customer-ready', boot);

    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      boot();

      if (booted || attempts >= 60) {
        window.clearInterval(timer);
      }
    }, 500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
