// Account cloud (Supabase Auth): registrazione con codice via email, accesso, 2FA TOTP, recupero password.
// Tutti i messaggi d'errore sono generici in italiano: non rivelano se un'email esiste (OWASP Authentication).
import { supabase } from './supabase';
import { startEmailChange, confirmEmailChange } from './emailChange';

function friendly(error) {
  const code = error?.code || '';
  const msg = String(error?.message || '');
  if (/fetch|network|timeout|Failed to/i.test(msg) && !code) return 'Nessuna connessione a internet.';
  switch (code) {
    case 'invalid_credentials': return 'Email o password non corretti.';
    case 'email_not_confirmed': return 'Email non ancora confermata: inserisci il codice che ti abbiamo inviato.';
    case 'otp_expired': case 'invalid_otp': case 'bad_code_verifier': return 'Codice non valido o scaduto.';
    case 'mfa_verification_failed': case 'mfa_challenge_expired': return 'Codice dell\'app di autenticazione non corretto.';
    case 'weak_password': return 'Password troppo debole o già comparsa in violazioni di dati: scegline un\'altra.';
    case 'same_password': return 'La nuova password deve essere diversa dalla attuale.';
    case 'over_email_send_rate_limit': return 'Troppe email inviate: riprova tra qualche minuto.';
    case 'over_request_rate_limit': case 'over_sms_send_rate_limit': return 'Troppi tentativi: riprova tra qualche minuto.';
    case 'user_banned': return 'Account non disponibile.';
    case 'insufficient_aal': return 'Serve il codice dell\'app di autenticazione: esegui di nuovo l\'accesso.';
    default: break;
  }
  if (/too_many_attempts/.test(msg)) return 'Troppi tentativi: riprova più tardi.';
  if (/invalid_code/.test(msg)) return 'Codice non valido.';
  if (error?.status === 429) return 'Troppi tentativi: riprova tra qualche minuto.';
  return 'Operazione non riuscita. Riprova.';
}

// Esegue una chiamata Supabase e trasforma gli errori in Error con messaggio leggibile
async function call(fn) {
  let res;
  try { res = await fn(); } catch (e) { throw new Error(friendly(e)); }
  if (res?.error) { const err = new Error(friendly(res.error)); err.code = res.error.code; throw err; }
  return res.data;
}

// Dopo un accesso: serve il secondo fattore?
async function mfaState() {
  const aal = await call(() => supabase.auth.mfa.getAuthenticatorAssuranceLevel());
  if (aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') {
    const f = await call(() => supabase.auth.mfa.listFactors());
    const factor = (f.totp || [])[0];
    if (factor) return { needsMfa: true, factorId: factor.id };
  }
  return { needsMfa: false };
}

export async function cloudSession() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session || null;
}

export async function cloudSignOut() {
  if (!supabase) return;
  try { await supabase.auth.signOut({ scope: 'local' }); } catch (e) { /* offline: la sessione locale viene comunque tolta */ }
}

// ---- Registrazione ----
export async function cloudSignUp(email, password, name) {
  const data = await call(() => supabase.auth.signUp({ email, password, options: { data: { name } } }));
  return { confirmed: !!data.session }; // se "Confirm email" è disattivato nel pannello, entra subito
}
export async function cloudConfirmSignup(email, code) {
  const data = await call(() => supabase.auth.verifyOtp({ email, token: String(code).trim(), type: 'email' }));
  return data.session?.user || null;
}
export async function cloudResendSignup(email) {
  await call(() => supabase.auth.resend({ type: 'signup', email }));
}

// ---- Accesso ----
export async function cloudSignIn(email, password) {
  await call(() => supabase.auth.signInWithPassword({ email, password }));
  return mfaState();
}
export async function cloudVerifyMfa(factorId, code) {
  await call(() => supabase.auth.mfa.challengeAndVerify({ factorId, code: String(code).replace(/\s/g, '') }));
}

// ---- Recupero password (codice via email) ----
export async function cloudSendRecovery(email) {
  // risposta sempre uguale, anche se l'email non esiste
  try { await supabase.auth.resetPasswordForEmail(email); } catch (e) { /* ignorato di proposito */ }
}
export async function cloudRecoverVerify(email, code) {
  await call(() => supabase.auth.verifyOtp({ email, token: String(code).trim(), type: 'recovery' }));
  return mfaState();
}
export async function cloudUpdatePassword(newPassword) {
  await call(() => supabase.auth.updateUser({ password: newPassword }));
  try { await supabase.auth.signOut({ scope: 'others' }); } catch (e) { /* offline */ }
}

// ---- Cambio email (codici alla vecchia e alla nuova casella) ----
export const cloudEmailChangeStart = (target) => startEmailChange(supabase.auth, call, target);
export async function cloudEmailChangeConfirm(params) {
  if (!(await confirmEmailChange(supabase.auth, call, params))) throw new Error('Cambio email non completato: richiedi nuovi codici.');
  try { await supabase.auth.signOut({ scope: 'others' }); } catch (e) { /* offline */ }
  return mfaState().catch(() => ({ needsMfa: false })); // la sessione nuova può richiedere di nuovo il 2° fattore
}
export async function cloudEmailChangeResend(currentEmail) {
  await call(() => supabase.auth.resend({ type: 'email_change', email: currentEmail }));
}
export async function cloudPendingEmail() {
  const { user } = await call(() => supabase.auth.getUser());
  return user?.new_email || null;
}

// ---- 2FA con app di autenticazione (TOTP: Google Authenticator, Aegis, 2FAS…) ----
export async function cloudTotpStatus() {
  const f = await call(() => supabase.auth.mfa.listFactors());
  const factor = (f.totp || [])[0];
  return { enabled: !!factor, factorId: factor?.id || null };
}
export async function cloudTotpEnroll() {
  const all = await call(() => supabase.auth.mfa.listFactors());
  for (const f of all.all || []) { // toglie i tentativi lasciati a metà
    if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  const d = await call(() => supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `FuelShare-${Date.now()}` }));
  return { factorId: d.id, secret: d.totp.secret, uri: d.totp.uri };
}
export async function cloudTotpConfirm(factorId, code) {
  await cloudVerifyMfa(factorId, code);
}
export async function cloudTotpDisable(factorId, code) {
  await cloudVerifyMfa(factorId, code); // per disattivare serve prima dimostrare di avere il codice
  await call(() => supabase.auth.mfa.unenroll({ factorId }));
}

// ---- Condivisione ed eliminazione ----
export async function cloudJoinByCode(code) {
  const id = await call(() => supabase.rpc('join_vehicle_by_code', { p_code: code }));
  return id;
}
export async function cloudDeleteAccount() {
  await call(() => supabase.rpc('delete_my_account'));
  await cloudSignOut();
}
