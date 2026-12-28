# Guida: attivare il cloud di FuelShare (100% gratuito, ~15 minuti)

Il cloud serve per: email di conferma e recupero password, sincronizzazione tra telefoni, condivisione dei veicoli tra telefoni diversi, 2FA.
Usa **Supabase** (piano Free, nessuna carta di credito) + **Gmail** come mittente delle email (gratis).
Senza questi passaggi l'app funziona comunque, solo offline (come prima).

> I limiti e i prezzi cambiano: controlla https://supabase.com/pricing prima di invitare molte persone.
> Al momento del Free: 500 MB di database, 50.000 utenti attivi al mese, 2 progetti, e i progetti **inattivi per 7 giorni vengono messi in pausa** (si riattivano con un clic dal pannello; finché sono in pausa l'app resta usabile offline).

## 1. Crea il progetto
1. Vai su https://supabase.com → **Start your project** → accedi con GitHub.
2. **New project**: nome `fuelshare`, regione **Central EU (Frankfurt)**, piano **Free**. Genera e **salva nel password manager** la "Database password" (non serve nell'app).
3. Attendi 1–2 minuti che il progetto sia pronto.

## 2. Crea le tabelle e le regole di sicurezza
1. Menu a sinistra → **SQL Editor** → **New query**.
2. Apri `supabase/schema.sql` di questo repository, copia TUTTO, incolla ed esegui (**Run**). Deve finire con "Success".
3. Puoi rieseguirlo in futuro senza danni.
4. Controllo: **Table Editor** → ogni tabella deve mostrare "RLS enabled".

## 3. Impostazioni di autenticazione (Authentication)
1. **Sign In / Providers** → **Email**: *Enable* ✔, **Confirm email** ✔ (obbligatorio: così l'email viene verificata).
2. Stessa pagina → **Minimum password length: 12** (come l'app). *"Prevent use of leaked passwords"* è disponibile solo nei piani a pagamento: se lo vedi bloccato, ignoralo.
   **Secure email change** ✔ (obbligatorio: il cambio email va confermato da entrambe le caselle).
3. **Multi-Factor** → **TOTP** deve essere *Enabled* (di solito lo è già).
4. **Rate Limits**: lascia i valori predefiniti (limitano tentativi ed email).
5. **Attack Protection**: il CAPTCHA (Cloudflare Turnstile, gratuito) NON è ancora supportato dall'app: lascialo disattivato.

## 4. Email di conferma e recupero (SMTP gratuito con Gmail)
Senza questo passaggio Supabase invia email solo ai membri del tuo team e con limiti bassissimi: gli utenti non riceverebbero i codici.

1. Crea (o usa) un account Gmail dedicato, es. `fuelshare.app@gmail.com`.
2. Attiva la **verifica in due passaggi** sull'account Google e crea una **Password per le app**: https://myaccount.google.com/apppasswords → nome "FuelShare" → copia le 16 lettere.
3. Supabase → **Authentication** → **Emails** → **SMTP Settings** → *Enable custom SMTP*:
   - Sender email: l'indirizzo Gmail · Sender name: `FuelShare`
   - Host: `smtp.gmail.com` · Port: `465` · Username: l'indirizzo Gmail · Password: la password per le app
4. Limite pratico di Gmail: circa 500 email al giorno, più che sufficienti per un gruppo di amici. Il mittente sarà il tuo indirizzo Gmail.
   *(Alternativa: Brevo, 300 email/giorno gratis; per una buona consegna richiede di autenticare un dominio tuo.)*
5. **Authentication** → **Emails** → **Templates**: incolla i testi di `supabase/email-templates/`:
   - **Confirm sign up** ← `confirm-signup.html` (oggetto: *FuelShare — il tuo codice di conferma*)
   - **Reset password** ← `reset-password.html` (oggetto: *FuelShare — codice per reimpostare la password*)
   - Nel pannello "Security notifications" attiva l'avviso **Password changed** (`password-changed.html`) e **Email address changed** (`email-changed.html`).
   - **Change email address** ← `change-email.html` (oggetto: *FuelShare — conferma il cambio email*). Senza questo passaggio l'email contiene un link e non il codice: il cambio email dall'app non funziona.
   Il punto chiave è `{{ .Token }}`: l'app usa il **codice a 6 cifre**, non il link.

## 5. Collega l'app
1. **Project Settings** → **API Keys** (o **Data API**):
   - **Project URL**, es. `https://abcdxyz.supabase.co`
   - chiave **anon** / **publishable** (inizia con `sb_publishable_…` o `eyJ…`)
2. Incollali in `src/config.js` (`SUPABASE_URL` e `SUPABASE_KEY`). Queste due sono pubbliche per progetto e si possono committare: la protezione dei dati sta nelle regole RLS.
3. ⚠️ **Non usare MAI** la chiave **service_role** / **secret** nell'app né su GitHub: dà accesso totale al database.

## 6. Prova
1. `npx expo start -c` → Registrati con cloud attivo → arriva il codice via email → inseriscilo.
2. Profilo → **Cloud e sicurezza** → attiva la verifica in due passaggi con Google Authenticator (o Aegis, 2FAS…).
3. Su un secondo telefono: **Accedi con il cloud** → riconosci i tuoi dati.
4. Condividi un veicolo: il codice funziona dall'altro telefono dopo la sincronizzazione.

## Manutenzione
- Se non usi il progetto per 7 giorni va in pausa: dal pannello Supabase premi **Restore** (oppure fai aprire l'app a qualcuno ogni tanto).
- I viaggi/rifornimenti eliminati restano 90 giorni come "cancellati" sul server e poi vengono rimossi automaticamente.
- La pulizia parte ogni notte alle 03:17 UTC con `pg_cron` (job `fuelshare-purge`). Rimuove anche le registrazioni mai confermate dopo 7 giorni e i veicoli rimasti senza proprietario e senza membri.
- Backup: il DB vive anche sui telefoni (offline-first); per un tuo export, **Database → Backups** (o `pg_dump`) dal pannello.

## Rischi residui (da conoscere)
- Nessun CAPTCHA: contro abusi (registrazioni di massa) valgono solo i limiti predefiniti di Supabase.
- Chi perde l'accesso alla vecchia casella non può cambiare email dall'app.
- Privacy: compila `PRIVACY_CONTROLLER` in `src/config.js` prima di distribuire l'app; l'informativa è in `src/screens/PrivacyScreen.js`.
- Chi ha la tua email **e** il tuo telefono sbloccato resta un rischio fuori dalla portata dell'app: usa il blocco schermo.
