FuelShare è un'app mobile Expo / React Native (JavaScript, non TypeScript), offline-first con database SQLite locale e cloud opzionale (Supabase). Dare priorità a pattern mobile-first, prestazioni e compatibilità Android (target principale).

## Expo cambia spesso — non fidarti della memoria

Expo introduce breaking change a ogni SDK. Prima di scrivere codice che tocca API Expo, EAS o React Native:

1. Leggi la versione major di `expo` in `package.json` (attualmente SDK 58).
2. Consulta la documentazione versionata: `https://docs.expo.dev/versions/v58.0.0/`
3. Per il resto usa l'indice https://docs.expo.dev/llms.txt e segui i link alla pagina specifica.

## Comandi

Il progetto usa **npm** (`package-lock.json`), non bun.

```bash
npm install
npx expo install <package>  # SEMPRE al posto di npm add: sceglie la versione compatibile con l'SDK
npx expo start -c           # dev server (-c svuota la cache)
npx expo-doctor             # diagnosi di dipendenze e configurazione
npx expo install --fix      # allinea le versioni incompatibili
```

Non esistono script di lint né di typecheck (nessun TypeScript/ESLint configurato). Prima di dichiarare finito un lavoro: `npx expo-doctor` e verifica che `npx expo start -c` parta senza errori.

## Architettura

- `index.js` → `App.js`: provider (`SafeAreaProvider` → `ThemeProvider` → `AppProvider`) e navigazione.
- **Navigazione: React Navigation** (`@react-navigation/native` + `native-stack`), NON Expo Router. Non esiste `src/app/`.
  - `AuthStack`: Login / Register / ForgotPassword / CloudLogin (utente non autenticato).
  - `MainStack`: `Tabs` + schermate modali (Settings, Cloud, AddVehicle, AddTrip, AddRefuel, SelectiveClear).
  - `Tabs` è una `PagerView` personalizzata con barra in basso (`TABS` in `App.js`): Overview, FillUp (storico + pulsanti di registrazione), Garage, Service (export/import/pulizia dati).
- `src/context/AppContext.js`: stato globale (utente, veicoli, viaggi, rifornimenti) e azioni; unico punto che parla con il database.
- `src/db/database.js`: schema SQLite (`expo-sqlite`, API sincrone), migrazioni, query.
- `src/utils/calc.js`: saldi in litri, compensazioni, statistiche mensili.
- `src/utils/security.js`: hash password (scrypt), sessioni, codice di recupero, validazioni.
- `src/utils/exporters.js`: export CSV/PDF e import CSV.
- `src/updates/`: controllo e download degli aggiornamenti da GitHub Releases (`release.js` logica pura, `updater.js` parte nativa); interfaccia in `src/components/UpdateBanner.js`.
- `src/config.js`: URL e chiave PUBBLICA (anon/publishable) di Supabase. Mai la service_role.
- `src/cloud/supabase.js`: client (sessione cifrata); `cloud.js`: auth cloud (OTP email, TOTP, recupero); `sync.js`: push/pull SQLite ⇄ Supabase.
- `supabase/schema.sql`: tabelle, RLS, funzioni (da eseguire nel SQL Editor); `supabase/GUIDA-SETUP.md`: setup gratuito; `SECURITY.md`: controlli e limiti.

## Modello dati (importante)

SQLite sul telefono è la fonte primaria: l'app funziona offline. Se l'utente collega un account cloud (`users.cloud_id`), `sync.js` sincronizza con Supabase:

- ogni veicolo/viaggio/rifornimento ha `uuid` (id globale) e `dirty` (da inviare); le cancellazioni passano da `sync_tombstones` e sul server sono "morbide" (`deleted = true`);
- il pull usa un cursore per tabella basato su `updated_at` deciso dal server; in conflitto vince la modifica locale non ancora inviata;
- chi condivide un veicolo ma non ha mai usato questo telefono è un utente "segnaposto" (`<cloudId>@cloud.invalid`, `password_hash = '!'`, nessun login possibile);
- la sicurezza dei dati cloud sta nelle policy RLS di `supabase/schema.sql`: ogni modifica a tabelle o regole va fatta lì e nel codice insieme.
- senza cloud (`CLOUD_CONFIGURED` false in `src/config.js`) tutto resta locale.

## Build con EAS

Le release si producono in locale con `./build-release.sh` (`eas build --local`), vedi `RELEASE_CHECKLIST.md`. Esegui l'EAS CLI come `npx eas-cli@latest <comando>` oppure con `eas` se installato globalmente.
Docs: https://docs.expo.dev/eas/index.md

## Regole

- Le cartelle `ios/` e `android/` non esistono: sono generate (Continuous Native Generation). Non crearle né modificarle a mano; configura il comportamento nativo in `app.json` e nei config plugin.
- Expo Go include solo i moduli nativi inclusi nell'SDK. Dopo aver aggiunto una libreria con codice nativo serve una development build: `npx expo run:android` in locale, oppure `eas build --profile development`.
- Preferisci i moduli Expo consigliati alle librerie di terze parti. Docs: https://docs.expo.dev/versions/v58.0.0/
- Non committare mai keystore, `credentials.json` o file `.env` (già in `.gitignore`).
