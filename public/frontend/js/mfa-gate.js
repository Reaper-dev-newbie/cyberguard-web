/* Asks for the 6-digit authenticator code when the account has MFA turned on.
   Returns true when the session is fully verified (or MFA is off). */
window.CG_MFA = {
  async ensure(sbClient, promptFn) {
    const { data: aal, error } = await sbClient.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !aal || aal.nextLevel !== 'aal2' || aal.currentLevel === 'aal2') return true;

    const { data: factors } = await sbClient.auth.mfa.listFactors();
    const totp = factors?.totp?.find(f => f.status === 'verified');
    if (!totp) return true;

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = await promptFn();
      if (!code) { await sbClient.auth.signOut(); return false; }
      const { error: verr } = await sbClient.auth.mfa.challengeAndVerify({ factorId: totp.id, code: code.trim() });
      if (!verr) return true;
    }
    await sbClient.auth.signOut();
    return false;
  }
};
