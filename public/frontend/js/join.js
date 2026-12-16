(() => {
  const cfg = window.CYBERGUARD_SUPABASE;
  const sb = window.supabase.createClient(cfg.url, cfg.anonKey);
  const form = document.getElementById('f');
  const msg = document.getElementById('msg');
  const say = (t, ok = false) => { msg.textContent = t; msg.className = ok ? 'ok' : 'err'; };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    const btn = form.querySelector('button');
    btn.disabled = true; say('');
    const { error } = await sb.auth.signUp({
      email: v.email.trim().toLowerCase(),
      password: v.password,
      options: { data: { cg_registration_type: 'employee', full_name: v.name.trim(),
        invite_code: v.code.trim().toUpperCase() } }
    });
    btn.disabled = false;
    if (error) return say(error.message.includes('invite') ? error.message : 'Could not create account: ' + error.message);
    form.reset();
    say('Account created. Check your email if confirmation is required, then log in.', true);
  });
})();
