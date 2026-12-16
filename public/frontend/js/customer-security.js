/* Adds two cards to the Profile page: turn on MFA, and invite employees. */
(async () => {
  const wait = () => new Promise(r => setTimeout(r, 400));
  let session = null;
  for (let i = 0; i < 40 && !session; i++) {
    session = (await window.sb.auth.getSession()).data.session;
    if (!session) await wait();
  }
  if (!session) return;
  const profile = await window.CG.getProfile(session.user.id);
  const page = document.getElementById('page-profile');
  if (!page || !profile) return;

  const card = (title, body) => {
    const el = document.createElement('div');
    el.className = 'cg-security-card';
    el.style.cssText = 'background:#fff;border:1px solid #e7edf5;border-radius:12px;padding:20px;margin:16px 0;box-shadow:0 12px 35px rgba(20,39,71,.06)';
    el.innerHTML = `<h3 style="margin:0 0 10px;font-size:16px">${title}</h3>${body}<div class="cg-sec-msg" style="margin-top:10px;font-size:13px"></div>`;
    page.appendChild(el);
    return el;
  };
  const say = (el, t, ok = false) => { const m = el.querySelector('.cg-sec-msg'); m.textContent = t; m.style.color = ok ? '#16a477' : '#b42335'; };

  // 1) MFA (authenticator app)
  const mfa = card('Two-step login (authenticator app)',
    `<p style="font-size:13px;color:#718096">Use Google Authenticator or a similar app. You will enter a 6-digit code after your password.</p>
     <button type="button" class="btn" id="cgMfaStart">Turn on</button>
     <div id="cgMfaSetup" style="display:none;margin-top:12px">
       <img id="cgMfaQr" alt="QR code" style="width:180px;height:180px">
       <p style="font-size:12px;color:#718096">Or enter this key: <b id="cgMfaSecret"></b></p>
       <input id="cgMfaCode" inputmode="numeric" maxlength="6" placeholder="6-digit code" style="padding:10px;border:1px solid #dbe4f0;border-radius:9px">
       <button type="button" class="btn" id="cgMfaVerify">Confirm</button>
     </div>`);
  const { data: factors } = await window.sb.auth.mfa.listFactors();
  if (factors?.totp?.some(f => f.status === 'verified')) {
    mfa.querySelector('#cgMfaStart').textContent = 'Already on';
    mfa.querySelector('#cgMfaStart').disabled = true;
  }
  let factorId = null;
  mfa.querySelector('#cgMfaStart').onclick = async () => {
    for (const f of factors?.totp || []) if (f.status !== 'verified') await window.sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await window.sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'CyberGuard' });
    if (error) return say(mfa, error.message);
    factorId = data.id;
    mfa.querySelector('#cgMfaQr').src = data.totp.qr_code;
    mfa.querySelector('#cgMfaSecret').textContent = data.totp.secret;
    mfa.querySelector('#cgMfaSetup').style.display = 'block';
  };
  mfa.querySelector('#cgMfaVerify').onclick = async () => {
    const code = mfa.querySelector('#cgMfaCode').value.trim();
    const { data, error } = await window.sb.auth.mfa.challenge({ factorId });
    if (error) return say(mfa, error.message);
    const { error: verr } = await window.sb.auth.mfa.verify({ factorId, challengeId: data.id, code });
    if (verr) return say(mfa, 'Wrong code. Try again.');
    say(mfa, 'Two-step login is on.', true);
    mfa.querySelector('#cgMfaSetup').style.display = 'none';
  };

  // 2) Employee invites (owners and admins only)
  if (!['business_owner', 'business_admin'].includes(profile.role)) return;
  const inv = card('Invite an employee',
    `<p style="font-size:13px;color:#718096">Create a one-time code. The employee enters it on the join page. The code expires in 7 days.</p>
     <input id="cgInvEmail" type="email" placeholder="Employee email (optional)" style="padding:10px;border:1px solid #dbe4f0;border-radius:9px;width:100%;box-sizing:border-box">
     <button type="button" class="btn" id="cgInvMake" style="margin-top:10px">Create invite code</button>
     <p style="font-size:13px;margin-top:10px">Join page: <a href="join.html">join.html</a></p>
     <div id="cgInvCode" style="font-size:20px;font-weight:700;letter-spacing:2px;margin-top:8px"></div>`);
  inv.querySelector('#cgInvMake').onclick = async () => {
    const email = inv.querySelector('#cgInvEmail').value.trim() || null;
    const { data, error } = await window.sb.rpc('create_employee_invite', { p_email: email });
    if (error) return say(inv, error.message);
    inv.querySelector('#cgInvCode').textContent = data;
    say(inv, 'Share this code once. It will not be shown again.', true);
  };
})();
