// Cambio email dell'account cloud. Flusso OWASP per chi si identifica con la password: la nuova email resta
// "in sospeso" finché non arrivano i codici inviati ALLA VECCHIA e ALLA NUOVA casella.
// Il client Supabase arriva come parametro, così il flusso si può provare senza rete.

// Un secondo invio annulla i codici precedenti: `done` ricorda quali sono già stati accettati dal server.
export const newProgress = () => ({ current: false, target: false });

export async function startEmailChange(auth, call, target) {
  let data;
  try {
    data = await call(() => auth.updateUser({ email: target }));
  } catch (e) {
    // Stessa risposta per email già registrata o rifiutata: non rivela chi ha un account
    if (['email_exists', 'user_already_exists', 'email_address_invalid', 'validation_failed', 'email_address_not_authorized'].includes(e.code)) {
      throw new Error('Non è possibile usare questo indirizzo email.');
    }
    throw e;
  }
  return { completed: sameEmail(data.user?.email, target) };
}

const sameEmail = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

// Restituisce true quando il server ha davvero cambiato l'email. Si può ripetere dopo un errore.
export async function confirmEmailChange(auth, call, { current, target, currentCode, targetCode, done }) {
  const changed = async () => sameEmail((await call(() => auth.getUser())).user?.email, target);
  const verify = (email, token) => call(() => auth.verifyOtp({ email, token, type: 'email_change' }));

  if (await changed()) return true; // la risposta precedente si era persa per strada
  if (!done.target) {
    if (!targetCode) throw new Error('Inserisci il codice arrivato alla nuova email.');
    try { await verify(target, targetCode); } catch (e) { throw withPlace(e, 'nuova email'); }
    done.target = true;
    if (await changed()) return true;
  }
  if (!done.current) {
    if (!currentCode) throw new Error('Inserisci anche il codice arrivato all\'email attuale.');
    try { await verify(current, currentCode); } catch (e) { throw withPlace(e, 'email attuale'); }
    done.current = true;
  }
  return changed();
}

function withPlace(e, place) {
  if (['otp_expired', 'invalid_otp'].includes(e.code)) return new Error(`Codice della ${place} non valido o scaduto.`);
  return e;
}
