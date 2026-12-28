// Cambio email. Account cloud: password -> codici alla vecchia e alla nuova casella. Account offline: solo password.
import { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { Text, TextInput } from './Typo';
import PasswordField from './PasswordField';
import { useApp } from '../context/AppContext';
import { newProgress } from '../cloud/emailChange';
import { spacing } from '../theme';

export default function EmailChangeCard({ styles, colors, onDone, navigation }) {
  const { user, startChangeEmail, confirmChangeEmail, resendChangeEmail, pendingChangeEmail } = useApp();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [target, setTarget] = useState(null);   // nuova email in attesa dei codici
  const [currentCode, setCurrentCode] = useState('');
  const [targetCode, setTargetCode] = useState('');
  const [busy, setBusy] = useState(false);
  const done = useRef(newProgress());

  // Se l'app è stata chiusa a metà, riprende dal cambio rimasto in sospeso
  useEffect(() => {
    let alive = true;
    if (user.cloud_linked) pendingChangeEmail().then((e) => { if (alive && e) setTarget(e); }).catch(() => {});
    return () => { alive = false; };
  }, [user.cloud_linked]);

  const reset = () => {
    done.current = newProgress();
    setTarget(null); setEmail(''); setPassword(''); setCurrentCode(''); setTargetCode('');
  };
  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { Alert.alert('Errore', e.message); } finally { setBusy(false); onDone(); }
  };
  const finish = (r) => {
    reset();
    if (r.needsMfa) {
      Alert.alert('Email aggiornata', 'Per riprendere la sincronizzazione inserisci il codice dell\'app di autenticazione.', [
        { text: 'Continua', onPress: () => navigation.navigate('Cloud') },
      ]);
    } else Alert.alert('Email aggiornata', r.verified ? 'Il nuovo indirizzo è verificato. Gli altri dispositivi dovranno accedere di nuovo.' : 'Da ora accedi con il nuovo indirizzo.');
  };

  const start = () => run(async () => {
    const r = await startChangeEmail(email, password);
    setPassword('');
    if (r.completed) finish(r);
    else { done.current = newProgress(); setCurrentCode(''); setTargetCode(''); setTarget(r.target); }
  });
  const confirm = () => run(async () => finish(await confirmChangeEmail({ target, currentCode, targetCode, done: done.current })));
  const resend = () => run(async () => {
    await resendChangeEmail();
    done.current = newProgress(); setCurrentCode(''); setTargetCode('');
    Alert.alert('Codici inviati', 'Usa solo quelli appena arrivati: i precedenti non valgono più.');
  });

  const button = (label, onPress) => (
    <TouchableOpacity style={[styles.btn, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy}>
      {busy ? <ActivityIndicator color="#121417" /> : <Text style={styles.btnText}>{label}</Text>}
    </TouchableOpacity>
  );
  const link = (label, onPress) => (
    <TouchableOpacity onPress={onPress} disabled={busy} style={{ paddingVertical: spacing.sm }}>
      <Text style={{ color: colors.accentText, fontWeight: '700', textAlign: 'center' }}>{label}</Text>
    </TouchableOpacity>
  );
  const codeField = (placeholder, value, set) => (
    <TextInput style={styles.input} placeholder={placeholder} accessibilityLabel={placeholder} placeholderTextColor={colors.textMuted}
      keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10}
      value={value} onChangeText={(t) => set(t.replace(/\D/g, ''))} />
  );

  if (target) {
    return (
      <View style={styles.card}>
        <Text style={[styles.hint, { marginBottom: spacing.sm }]}>
          Abbiamo inviato due codici: uno a {user.email} e uno a {target}. Servono entrambi (controlla anche lo spam). Fino ad allora l'email non cambia.
        </Text>
        {codeField('Codice email attuale', currentCode, setCurrentCode)}
        {codeField('Codice nuova email', targetCode, setTargetCode)}
        {button('Conferma nuova email', confirm)}
        {link('Invia di nuovo i codici', resend)}
        {link('Usa un altro indirizzo', reset)}
      </View>
    );
  }
  return (
    <View style={styles.card}>
      <Text style={[styles.hint, { marginBottom: spacing.sm }]}>
        {user.cloud_linked
          ? 'Per sicurezza confermi il cambio con due codici: uno arriva all\'email attuale, uno alla nuova.'
          : 'Account offline: l\'email serve solo per accedere su questo telefono e non viene verificata. Per verificarla collega il cloud.'}
      </Text>
      <TextInput style={styles.input} placeholder="Nuova email" placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" autoComplete="email" maxLength={254} value={email} onChangeText={setEmail} />
      <PasswordField style={styles.pwdField} value={password} onChangeText={setPassword} placeholder="Conferma con la tua password" />
      {button(user.cloud_linked ? 'Invia i codici' : 'Aggiorna email', start)}
    </View>
  );
}
