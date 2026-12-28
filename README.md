# FuelShare

Condividi i costi di carburante e manutenzione quando viaggi in gruppo con un veicolo condiviso. Funziona offline; il cloud gratuito (Supabase) è opzionale e serve per email di conferma, recupero password, 2FA, backup e condivisione tra telefoni. Nessun tracciamento.

## Funzionalità

- **Garage multi-veicolo**: gestisci più veicoli e passa dall'uno all'altro.
- **Veicoli condivisi**: codice o link `fuelshare://join/CODICE` per condividere un veicolo, anche tra telefoni diversi (con il cloud attivo).
- **Account cloud (opzionale)**: registrazione con codice via email, recupero password via email, verifica in due passaggi (Google Authenticator & co.), sincronizzazione tra telefoni.
- **Viaggi con contachilometri**: registrazione km iniziali/finali, con suggerimenti automatici basati sull'ultimo valore noto.
- **Rifornimenti**: quantità, prezzo, km — con calcolo del consumo.
- **Bilanci del gruppo**: chi ha pagato, chi ha guidato, quota km di ciascuno, compensazioni per pareggiare i conti.
- **Panoramica mensile**: grafico spese e saldi del mese.
- **Manutenzione**: registro interventi per veicolo.
- **Export CSV**: viaggi, rifornimenti e bilanci esportabili e condivisibili.
- **Sicurezza locale**: password con hash lento e salt, blocco anti-tentativi, sessioni con scadenza, codice di recupero password (mostrato una sola volta, conservalo!).
- **Offline first**: i dati vivono nel database SQLite sul tuo telefono e si sincronizzano col cloud quando c'è internet.

## Privacy

Senza cloud, i tuoi dati restano nel telefono e l'unico modo per farli uscire è l'export CSV che avvii tu. L'app contatta GitHub per cercare gli aggiornamenti: GitHub vede l'indirizzo IP, non i dati. Con un account cloud, email, nome, veicoli, viaggi e rifornimenti vengono salvati nel progetto Supabase di chi gestisce l'app, protetti da regole di accesso per veicolo (vedi [SECURITY.md](SECURITY.md)). Nessuna analitica, nessuna pubblicità, nessun SDK di tracciamento.

## Installazione (utenti)

### Aggiornamenti dall'app

Dalla 1.1.0 l'app controlla da sola l'ultima release stabile. Su Wi-Fi la scarica subito, con i dati mobili chiede prima. Poi basta toccare **Installa** e confermare; la prima volta Android chiede di autorizzare FuelShare a installare app. Chi ha la 1.0.0 deve installare la 1.1.0 a mano.

### Con Obtainium (consigliato — aggiornamenti automatici)

1. Installa [Obtainium](https://github.com/ImranR98/Obtainium) sul telefono.
2. Aggiungi questo repository: `https://github.com/gbr-lab/fuelshare`.
3. Installa e ricevi gli aggiornamenti automaticamente ad ogni release.

### Download manuale

Scarica l'APK dall'ultima [Release](../../releases/latest) e aprilo sul telefono (Android richiede di autorizzare l'installazione da "origini sconosciute" la prima volta).

> ⚠️ Minimo richiesto: Android 8.0 (API 26) — *da verificare con la prima build*.

## Configurare il cloud

Segui [supabase/GUIDA-SETUP.md](supabase/GUIDA-SETUP.md) (gratuito, ~15 minuti), poi compila `src/config.js`. Se non lo fai, l'app funziona solo offline.

## Sviluppo

```bash
git clone https://github.com/gbr-lab/fuelshare.git
cd fuelshare
npm install
npx expo start -c
```

### Build dell'APK in locale (Linux/Fedora)

Prerequisiti una tantum: JDK 17 e Android SDK (cmdline-tools, platform-tools, piattaforma Android, build-tools) — vedi la [documentazione EAS sui local builds](https://docs.expo.dev/build-reference/local-builds/).

```bash
npm install -g eas-cli
eas login                    # account Expo gratuito
./build-release.sh           # produce fuelshare-X.Y.Z.apk nella root del progetto
adb install fuelshare-X.Y.Z.apk
```

## Rilasci

Ogni release segue la checklist in [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

## Roadmap

- [x] Grafico statistiche consumo (barre mensili in Overview)
- [~] Backup/ripristino: l'import CSV ricostruisce solo viaggi e rifornimenti (senza utente originale, veicoli e saldi). Il backup completo è ancora da fare
- [x] Fase 4 — cloud (Supabase): email di conferma e recupero, 2FA TOTP, sincronizzazione e condivisione veicoli tra telefoni *(l'app resta usabile offline)*
- [ ] CAPTCHA, revoca di un singolo membro
- [ ] Pubblicazione Play Store

## Licenza

Vedere [LICENSE](LICENSE).
