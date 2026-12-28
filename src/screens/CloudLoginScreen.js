// Accesso con account cloud (anche su un telefono nuovo) e recupero password via email
import { useMemo, useState } from 'react';
import { TouchableOpacity, StyleSheet, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { Text, TextInput } from '../components/Typo';
import PasswordField from '../components/PasswordField';
import StrengthMeter from '../components/StrengthMeter';
import { useApp } from '../context/AppContext';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius } from '../theme';

const COPY = {
  login: ['Accedi con il cloud', 'Usa l\'email e la password del tuo account FuelShare cloud: ritroverai veicoli, viaggi e rifornimenti anche su questo telefono.'],
  mfa: ['Verifica in due passaggi', 'Apri la tua app di autenticazione (Google Authenticator, Aegis, 2FAS…) e inserisci il codice a 6 cifre di FuelShare.'],
  forgot: ['Password dimenticata', 'Inserisci l\'email dell\'account: ti inviamo un codice per reimpostare la password.'],
  code: ['Controlla la posta', 'Abbiamo inviato un codice all\'email indicata (se l\'account esiste). Controlla anche lo spam. Il codice vale 1 ora.'],
  newpass: ['Nuova password', 'Scegli una nuova password: almeno 12 caratteri, meglio una frase lunga.'],
};

export default function CloudLoginScreen({ navigation, route }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { cloudLoginStart, cloudSecondFactor, finishCloudLogin, cloudRecoveryStart, cloudRecoveryVerify, cloudRecoveryFinish } = useApp();
  const [mode, setMode] = useState(route?.params?.start === 'forgot' ? 'forgot' : 'login');
  const [recovering, setRecovering] = useState(false);
  const [factorId, setFactorId] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { Alert.alert('Operazione non riuscita', e.message); } finally { setBusy(false); }
  };

  const onLogin = () => run(async () => {
    const r = await cloudLoginStart(email, password);
    if (r.needsMfa) { setFactorId(r.factorId); setCode(''); setMode('mfa'); return; }
    await finishCloudLogin(email, password);
  });
  const onMfa = () => run(async () => {
    await cloudSecondFactor(factorId, code);
    if (recovering) { setMode('newpass'); setPassword(''); return; }
    await finishCloudLogin(email, password);
  });
  const onForgot = () => run(async () => { await cloudRecoveryStart(email); setRecovering(true); setCode(''); setMode('code'); });
  const onCode = () => run(async () => {
    const r = await cloudRecoveryVerify(email, code);
    setCode('');
    if (r.needsMfa) { setFactorId(r.factorId); setMode('mfa'); } else setMode('newpass');
  });
  const onNewPass = () => run(() => cloudRecoveryFinish(email, password));

  const [title, sub] = COPY[mode];
  const emailInput = (
    <TextInput style={styles.input} placeholder="Email" placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false}
      keyboardType="email-address" autoComplete="email" textContentType="username" maxLength={254} value={email} onChangeText={setEmail} />
  );
  const codeInput = (
    <TextInput style={[styles.input, styles.codeInput]} placeholder={mode === 'mfa' ? '000000' : 'Codice'} placeholderTextColor={colors.textMuted}
      keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} />
  );
  const action = (label, onPress) => (
    <TouchableOpacity style={[styles.button, busy && { opacity: 0.6 }]} onPress={onPress} disabled={busy}>
      {busy ? <ActivityIndicator color="#121417" /> : <Text style={styles.buttonText}>{label}</Text>}
    </TouchableOpacity>
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.sub}>{sub}</Text>

      {mode === 'login' && (<>
        {emailInput}
        <PasswordField value={password} onChangeText={setPassword} placeholder="Password" />
        {action('Accedi', onLogin)}
        <TouchableOpacity onPress={() => setMode('forgot')}><Text style={styles.link}>Password dimenticata?</Text></TouchableOpacity>
      </>)}
      {mode === 'mfa' && (<>{codeInput}{action('Verifica', onMfa)}</>)}
      {mode === 'forgot' && (<>{emailInput}{action('Invia il codice', onForgot)}</>)}
      {mode === 'code' && (<>{codeInput}{action('Continua', onCode)}</>)}
      {mode === 'newpass' && (<>
        <PasswordField value={password} onChangeText={setPassword} placeholder="Nuova password" isNew />
        <StrengthMeter password={password} />
        {action('Imposta e accedi', onNewPass)}
      </>)}

      <TouchableOpacity onPress={() => navigation.goBack()}><Text style={styles.link}>Torna indietro</Text></TouchableOpacity>
    </ScrollView>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, paddingTop: 80, paddingBottom: spacing.xl },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', textAlign: 'center' },
  sub: { color: colors.textMuted, textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.lg, lineHeight: 20 },
  input: { backgroundColor: colors.inputBg, color: colors.text, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 14, marginBottom: spacing.md, borderWidth: 1, borderColor: colors.border, fontSize: 16 },
  codeInput: { textAlign: 'center', fontSize: 24, letterSpacing: 6, fontWeight: '700' },
  button: { backgroundColor: colors.accent, borderRadius: radius.md, paddingVertical: 15, alignItems: 'center', marginTop: spacing.sm },
  buttonText: { color: '#121417', fontWeight: '800', fontSize: 16 },
  link: { color: colors.accentText, textAlign: 'center', marginTop: spacing.lg, fontWeight: '700' },
});
