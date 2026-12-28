# Sicurezza di FuelShare

Questo documento spiega **cosa fa l'app** rispetto a IAM, OWASP Authentication/Session Management Cheat Sheet e ASVS (cap. V2 Autenticazione, V3 Sessioni, V4 Controllo accessi, V6 Crittografia).
**Non è una certificazione di conformità**: una dichiarazione ASVS richiede un audit esterno. È un elenco onesto dei controlli e dei limiti. Le soglie vengono dalla nostra lettura degli standard: verifica i valori ufficiali.

## Controlli presenti

| Area | Cosa fa |
|---|---|
| Password | min. 12 caratteri (max 128), Unicode NFKC, niente regole di composizione forzate, blocco password comuni / contenenti email o nome, indicatore di robustezza. Incolla e gestori di password consentiti. |
| Archiviazione password | locale: scrypt (N=2^15, r=8, p=1) con salt casuale, parametri nell'hash e aggiornamento automatico. Cloud: gestito da Supabase Auth. |
| Anti brute-force | locale: blocco crescente dopo 5 errori (30 s fino a 15 min). Cloud: limiti di Supabase; `join_vehicle_by_code` accetta max 10 codici errati/ora per utente. |
| Messaggi d'errore | generici ("Email o password non corretti"), tempo di risposta equalizzato; registrazione e recupero non rivelano se l'email esiste. |
| Verifica email | codice a 6 cifre via email prima di creare l'account cloud. |
| Cambio email | cloud: password attuale + codici inviati alla vecchia **e** alla nuova casella (OWASP Authentication, cambio email senza MFA); con 2FA attiva il server richiede una sessione aal2. Fino alla conferma resta valida la vecchia email; poi le altre sessioni vengono chiuse. Si usano codici e non link: i filtri antispam aprono i link e li consumano. |
| Recupero | cloud: codice via email (scade in 1 ora) + 2° fattore se attivo; offline: codice di recupero da 100 bit, mostrato una volta, salvato solo come hash. Il recupero chiude le altre sessioni. |
| 2FA | TOTP (Google Authenticator, Aegis, 2FAS…). Con 2FA attiva il **server** rifiuta ogni lettura/scrittura da sessioni senza il codice (policy RLS `mfa_required`, livello aal2). Disattivare richiede un codice valido. |
| Sessioni | token locale casuale a 256 bit in Keystore (SecureStore), nel DB solo l'hash; scadenza per inattività (14 gg) e assoluta (90 gg). Sessione cloud cifrata AES-256 (chiave nel Keystore). Logout cancella entrambe; il cambio password chiude le altre sessioni. |
| Azioni sensibili | cambio password, eliminazione account e rigenerazione codice richiedono la password attuale. |
| Registro eventi | accessi riusciti/falliti, cambi password, collegamenti cloud (ultimi 50). |
| Controllo accessi (IAM) | Row Level Security su ogni tabella, nessun accesso anonimo; si vede solo ciò dei veicoli di cui si è membri attivi; non si può cambiare il proprietario, né autore/veicolo di un viaggio; gli altri membri possono solo eliminare (non modificare) viaggi altrui; i ruoli si cambiano solo via funzioni controllate. |
| Condivisione | codici da 8 caratteri casuali (~40 bit) con limite ai tentativi; i codici da 6 caratteri di versioni vecchie vengono rigenerati. |
| Aggiornamenti | solo release stabili di `gbr-lab/fuelshare` via HTTPS; Android rifiuta un APK firmato con una chiave diversa. L'installazione richiede sempre la conferma dell'utente. |
| Dati sul telefono | `allowBackup=false` (niente copia dei dati via backup Android), nessun log di segreti, nessun SDK di tracciamento. |
| Chiavi | solo la chiave pubblica (anon/publishable) è nell'app; la service_role non deve mai comparire nel repository. |
| Dipendenze | le segnalazioni di `npm audit` riguardano gli strumenti di sviluppo Expo (non finiscono nell'APK); **non** usare `npm audit fix --force`. |

## Limiti noti (non coperti)

- **CAPTCHA / protezione bot** assente: contro i registrazioni di massa valgono solo i limiti di Supabase.
- **Controllo password violate (HIBP)**: nel piano gratuito di Supabase non è disponibile; resta la lista locale di password comuni.
- **Email degli account offline non verificata**: senza server non si può inviare un codice. Si verifica collegando il cloud.
- **Cambio email senza accesso alla vecchia casella**: non è possibile dall'app, per scelta (salterebbe la conferma del proprietario). Serve l'intervento di chi gestisce il progetto.
- **Codici di condivisione**: chi li conosce entra nel veicolo con gli stessi permessi dei membri. Condividili solo con persone fidate; non c'è ancora la revoca di un singolo membro.
- **Eliminazione account cloud**: i viaggi e rifornimenti dell'utente vengono cancellati dal server; sui telefoni degli altri membri restano finché i dati locali non vengono rimossi (nessuna cancellazione a catena verso gli altri telefoni).
- **Nessun pinning del certificato** né rilevamento di root/jailbreak.
- Le soglie scrypt sono sotto la tabella OWASP (N=2^17); con la build nativa si potrà passare a una libreria più veloce.
- Il database locale SQLite **non è cifrato** (protetto dalla sandbox di Android e dal blocco schermo).
- Un dispositivo con blocco schermo debole o compromesso espone i dati locali.

## Segnalare un problema
Apri una issue su GitHub senza dati personali, oppure contatta il maintainer del repository.
