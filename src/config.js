// Configurazione del cloud (Supabase). Compila questi DUE valori seguendo supabase/GUIDA-SETUP.md.
// Li trovi in Supabase > Project Settings > API Keys.
// La chiave "anon" / "publishable" è PUBBLICA per progetto: si può committare su GitHub perché la
// sicurezza dei dati è garantita dalle regole RLS del database (supabase/schema.sql).
// ⚠️ NON incollare MAI qui la chiave "service_role" / "secret": darebbe accesso totale al database.
export const SUPABASE_URL = 'https://pmvhymuqmqjnwekehhlt.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_FtpGXjXH-wfBMLSuEf_Wmw_UMQM0PUS';

export const CLOUD_CONFIGURED =
  /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(SUPABASE_URL) && SUPABASE_KEY.length > 20 && !SUPABASE_KEY.startsWith('INCOLLA');

// Titolare del trattamento, mostrato nell'informativa privacy (obbligatorio per l'art. 13 GDPR): compila
// nome e email di contatto PRIMA di distribuire l'app con il cloud attivo.
export const PRIVACY_CONTROLLER = { name: 'fuelshare', email: 'fuelshare.contact@gmail.com' };
