// Profilo > Cloud: collegamento, stato della sincronizzazione e verifica in due passaggi (TOTP)
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../components/Typo';
import PasswordField from '../components/PasswordField';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { cloudTotpStatus, cloudTotpEnroll, cloudTotpConfirm, cloudTotpDisable } from '../cloud/cloud';
import { spacing, radius } from '../theme';

const STATUS = {
  idle: ['cloud-outline', 'In attesa'], syncing: ['sync-outline', 'Sincronizzazione…'], ok: ['cloud-done-outline', 'Sincronizzato'],
  warn: ['alert-circle-outline', 'Sincronizzato, alcune righe non accettate'], offline: ['cloud-offline-outline', 'Offline: i dati si invieranno appena torna la rete'],
  needs_login: ['lock-closed-outline', 'Sessione cloud scaduta: riconnettiti'], needs_mfa: ['shield-outline', 'Serve il codice dell\'app di autenticazione'],
  error: ['alert-circle-outline', 'Errore di sincronizzazione'],
};

export default function CloudScreen() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { user, sync, syncNow, cloudLinkStart, cloudLinkFinish, cloudSecondFactor, cloudReconnect, cloudUnlink } = useApp();
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState('');
  const [step, setStep] = useState('start');    // start | code | mfa
  const [factorId, setFactorId] = useState(null);
  const [code, setCode] = useState('');
  const [totp, setTotp] = useState(null);       // { enabled, factorId }
  const [enroll, setEnroll] = useState(null);   // { factorId, secret, uri }

  const run = async (fn, okMsg) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (okMsg) Alert.alert('Fatto', okMsg); } catch (e) { Alert.alert('Errore', e.message); } finally { setBusy(false); }
  };

  const loadTotp = useCallback(async () => {
    try { setTotp(await cloudTotpStatus()); } catch (e) { setTotp(null); }
  }, []);
  useEffect(() => { if (user.cloud_linked && sync.status !== 'needs_login') loadTotp(); }, [user.cloud_linked, sync.status, loadTotp]);

  // ---- non collegato ----
  const start = (m) => run(async () => {
    const r = await cloudLinkStart(password, m);
    if (r.needsMfa) { setFactorId(r.factorId); setCode(''); setStep('mfa'); }
    else if (r.confirmed) { await cloudLinkFinish(null); setPassword(''); }
    else { setCode(''); setStep('code'); }
  });
  const confirmCode = () => run(async () => { await cloudLinkFinish(code); setPassword(''); setStep('start'); setCode(''); });
  const confirmMfa = () => run(async () => {
    await cloudSecondFactor(factorId, code);
    await cloudLinkFinish(null);
    setPassword(''); setStep('start'); setCode('');
  });

  // ---- 2FA ----
  const beginEnroll = () => run(async () => { setEnroll(await cloudTotpEnroll()); setCode(''); });
  const confirmEnroll = () => run(async () => { await cloudTotpConfirm(enroll.factorId, code); setEnroll(null); setCode(''); await loadTotp(); }, 'Verifica in due passaggi attivata. Ti verrà chiesto il codice a ogni nuovo accesso.');
  const disableTotp = () => run(async () => { await cloudTotpDisable(totp.factorId, code); setCode(''); await loadTotp(); }, 'Verifica in due passaggi disattivata.');

  const [icon, label] = STATUS[sync.status] || STATUS.idle;
  const codeInput = (
    <TextInput style={[styles.input, styles.codeInput]} placeholder="000000" placeholderTextColor={colors.textMuted} keyboardType="number-pad"
      autoComplete="one-time-code" maxLength={10} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} />
  );
  const btn = (text, onPress, extra) => (
    <TouchableOpacity style={[styles.btn, extra, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy}>
      {busy ? <ActivityIndicator color="#121417" /> : <Text style={[styles.btnText, extra?.color && { color: extra.color }]}>{text}</Text>}
    </TouchableOpacity>
  );

  if (!user.cloud_linked) {
    return (
      <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.card}>
          <Text style={styles.h}>Collega il cloud (gratuito)</Text>
          <Text style={styles.hint}>
            Con il cloud i tuoi dati sono al sicuro anche se perdi il telefono, funzionano su più telefoni e puoi condividere i veicoli con
            amici e familiari. L'app resta utilizzabile offline: i dati si sincronizzano quando c'è internet. Email usata: {user.email}
          </Text>
          {step === 'start' && (<>
            <PasswordField style={styles.pwd} value={password} onChangeText={setPassword} placeholder="Conferma con la tua password" />
            {btn('Crea account cloud', () => start('new'))}
            {btn('Ho già un account cloud con questa email', () => start('existing'), { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, color: colors.text })}
          </>)}
          {step === 'code' && (<>
            <Text style={styles.hint}>Ti abbiamo inviato un codice via email. Inseriscilo qui sotto (controlla anche lo spam).</Text>
            {codeInput}
            {btn('Conferma e collega', confirmCode)}
            <TouchableOpacity onPress={() => setStep('start')}><Text style={styles.link}>Indietro</Text></TouchableOpacity>
          </>)}
          {step === 'mfa' && (<>
            <Text style={styles.hint}>Inserisci il codice dell'app di autenticazione.</Text>
            {codeInput}
            {btn('Verifica', confirmMfa)}
          </>)}
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <View style={styles.row}>
          {sync.status === 'syncing' ? <ActivityIndicator color={colors.accent} /> : <Ionicons name={icon} size={26} color={sync.status === 'ok' ? colors.green : colors.accentText} />}
          <View style={{ flex: 1 }}>
            <Text style={styles.h}>{label}</Text>
            <Text style={styles.hint}>
              {sync.at ? `Ultimo aggiornamento: ${new Date(sync.at).toLocaleString('it-IT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Non ancora sincronizzato'}
              {sync.pending ? ` · ${sync.pending} da inviare` : ''}
            </Text>
          </View>
        </View>
        {btn('Sincronizza ora', () => run(async () => { await syncNow(); }))}
      </View>

      {sync.status === 'needs_login' && (
        <View style={styles.card}>
          <Text style={styles.h}>Riconnetti il cloud</Text>
          <Text style={styles.hint}>Hai cambiato email su un altro telefono? Esci dall'account e usa "Accedi con il cloud" con il nuovo indirizzo.</Text>
          <PasswordField style={styles.pwd} value={password} onChangeText={setPassword} placeholder="La tua password" />
          {btn('Riconnetti', () => run(async () => {
            const r = await cloudReconnect(password);
            setPassword('');
            if (r.needsMfa) { setFactorId(r.factorId); setCode(''); setStep('mfa'); } else syncNow();
          }))}
        </View>
      )}

      {(sync.status === 'needs_mfa' || step === 'mfa') && (
        <View style={styles.card}>
          <Text style={styles.h}>Codice in due passaggi</Text>
          {codeInput}
          {btn('Verifica', () => run(async () => {
            let id = factorId;
            if (!id) id = (await cloudTotpStatus()).factorId;
            await cloudSecondFactor(id, code); setCode(''); setStep('start'); syncNow();
          }))}
        </View>
      )}

      <Text style={styles.section}>Sicurezza dell'account</Text>
      <View style={styles.card}>
        <Text style={styles.h}>Verifica in due passaggi</Text>
        {totp === null && <Text style={styles.hint}>Non disponibile ora (serve connessione).</Text>}
        {totp && !totp.enabled && !enroll && (<>
          <Text style={styles.hint}>
            Aggiunge un codice a 6 cifre generato da un'app (Google Authenticator, Aegis, 2FAS…) a ogni nuovo accesso: anche se qualcuno scopre la tua
            password non può entrare. Consigliata.
          </Text>
          {btn('Attiva', beginEnroll)}
        </>)}
        {enroll && (<>
          <Text style={styles.hint}>1. Tocca il pulsante per aprire la tua app di autenticazione e aggiungere FuelShare.</Text>
          {btn('Apri l\'app di autenticazione', () => Linking.openURL(enroll.uri).catch(() => Alert.alert('App non trovata', 'Installa un\'app di autenticazione oppure inserisci la chiave a mano.')))}
          <Text style={styles.hint}>Oppure inserisci questa chiave a mano nell'app:</Text>
          <Text selectable style={styles.secret}>{enroll.secret}</Text>
          <Text style={styles.hint}>2. Scrivi qui il codice a 6 cifre che mostra l'app.</Text>
          {codeInput}
          {btn('Conferma e attiva', confirmEnroll)}
          <TouchableOpacity onPress={() => setEnroll(null)}><Text style={styles.link}>Annulla</Text></TouchableOpacity>
        </>)}
        {totp?.enabled && (<>
          <View style={styles.row}><Ionicons name="shield-checkmark" size={20} color={colors.green} /><Text style={styles.hint}>Attiva. Per disattivarla inserisci un codice valido.</Text></View>
          {codeInput}
          {btn('Disattiva', disableTotp, { backgroundColor: colors.red, color: '#FFFFFF' })}
        </>)}
      </View>

      <Text style={styles.section}>Collegamento</Text>
      <View style={styles.card}>
        <Text style={styles.hint}>
          Scollegando, i dati restano su questo telefono ma non si sincronizzano più. L'account cloud e i suoi dati restano disponibili:
          puoi ricollegarlo in qualsiasi momento. Per eliminarlo definitivamente usa "Elimina account" nel profilo.
        </Text>
        {btn('Scollega da questo telefono', () => Alert.alert('Scollega il cloud', 'Vuoi scollegare questo telefono dal cloud?', [
          { text: 'Annulla', style: 'cancel' },
          { text: 'Scollega', style: 'destructive', onPress: () => run(cloudUnlink) },
        ]), { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, color: colors.text })}
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  card: { backgroundColor: colors.card, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colors.border, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  h: { color: colors.text, fontSize: 16, fontWeight: '800' },
  hint: { color: colors.textMuted, fontSize: 13, marginTop: spacing.xs, lineHeight: 19 },
  section: { color: colors.textMuted, fontSize: 12, fontWeight: '700', marginTop: spacing.md, marginBottom: spacing.sm, textTransform: 'uppercase', letterSpacing: 1 },
  pwd: { borderRadius: radius.sm, marginTop: spacing.sm },
  input: { backgroundColor: colors.inputBg, color: colors.text, borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: 12, marginTop: spacing.sm, borderWidth: 1, borderColor: colors.border, fontSize: 15 },
  codeInput: { textAlign: 'center', fontSize: 22, letterSpacing: 6, fontWeight: '700' },
  secret: { color: colors.accentText, fontSize: 16, fontWeight: '700', letterSpacing: 1, marginVertical: spacing.sm, textAlign: 'center' },
  btn: { borderRadius: radius.md, paddingVertical: 13, alignItems: 'center', backgroundColor: colors.accent, marginTop: spacing.sm },
  btnText: { color: '#121417', fontWeight: '800', fontSize: 15 },
  link: { color: colors.accentText, textAlign: 'center', marginTop: spacing.md, fontWeight: '700' },
});
