import { useMemo, useState } from 'react';
import { TouchableOpacity, StyleSheet, KeyboardAvoidingView, Platform, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, TextInput } from '../components/Typo';
import PasswordField from '../components/PasswordField';
import StrengthMeter from '../components/StrengthMeter';
import { useApp } from '../context/AppContext';
import { spacing, radius } from '../theme';
import { useTheme } from '../context/ThemeContext';

export default function RegisterScreen({ navigation }) {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const { register, registerCloudStart, registerCloudFinish, registerCloudResend, cloudAvailable } = useApp();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [cloud, setCloud] = useState(true);
  const [awaitCode, setAwaitCode] = useState(false);
  const [code, setCode] = useState('');

  const onRegister = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (cloudAvailable && cloud) {
        if (!awaitCode) {
          const r = await registerCloudStart(name, email, password);
          if (r.confirmed) await registerCloudFinish(name, email, password, null);
          else setAwaitCode(true);
        } else {
          await registerCloudFinish(name, email, password, code);
        }
      } else {
        await register(name, email, password);
      }
    } catch (e) {
      Alert.alert('Registrazione non riuscita', e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Text style={styles.title}>{awaitCode ? 'Conferma la tua email' : 'Crea il tuo profilo'}</Text>
      <Text style={styles.subtitle}>
        {awaitCode ? `Abbiamo inviato un codice a ${email.trim()}. Inseriscilo qui sotto (controlla anche lo spam).`
          : cloud && cloudAvailable ? 'Account cloud: backup, più telefoni e veicoli condivisi.' : 'I dati restano sul tuo telefono (offline).'}
      </Text>

      {awaitCode ? (
        <TextInput style={[styles.input, styles.codeInput]} placeholder="Codice" placeholderTextColor={colors.textMuted} keyboardType="number-pad"
          autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={10} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} />
      ) : (<>
        <TextInput style={styles.input} placeholder="Nome" placeholderTextColor={colors.textMuted} maxLength={60} autoComplete="name" textContentType="name" value={name} onChangeText={setName} />
        <TextInput style={styles.input} placeholder="Email" placeholderTextColor={colors.textMuted} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" maxLength={254} value={email} onChangeText={setEmail} />
        <PasswordField value={password} onChangeText={setPassword} placeholder="Password" isNew />
        <StrengthMeter password={password} />
        {cloudAvailable && (
          <TouchableOpacity style={styles.check} onPress={() => setCloud((v) => !v)} activeOpacity={0.8}>
            <Ionicons name={cloud ? 'checkbox' : 'square-outline'} size={22} color={cloud ? colors.green : colors.textMuted} />
            <Text style={styles.checkText}>Crea account cloud (email di conferma, recupero via email, più telefoni). Se disattivi, i dati restano solo su questo telefono.</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={() => navigation.navigate('Privacy')} style={{ paddingVertical: spacing.sm }}>
          <Text style={styles.checkText}>Come trattiamo i tuoi dati: <Text style={styles.linkBold}>informativa sulla privacy</Text></Text>
        </TouchableOpacity>
      </>)}

      <TouchableOpacity style={[styles.button, busy && { opacity: 0.6 }]} onPress={onRegister} disabled={busy}>
        {busy ? <ActivityIndicator color="#121417" /> : <Text style={styles.buttonText}>{awaitCode ? 'Conferma' : cloud && cloudAvailable ? 'Continua' : 'Registrati'}</Text>}
      </TouchableOpacity>

      {awaitCode && (<>
        <TouchableOpacity onPress={async () => {
          try { await registerCloudResend(email); Alert.alert('Codice inviato', 'Controlla la posta (e lo spam).'); } catch (e) { Alert.alert('Errore', e.message); }
        }}>
          <Text style={styles.link}>Reinvia il codice</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => { setAwaitCode(false); setCode(''); }}>
          <Text style={styles.link}>Correggi i dati</Text>
        </TouchableOpacity>
      </>)}

      <TouchableOpacity onPress={() => navigation.goBack()}>
        <Text style={styles.link}>Hai già un account? <Text style={styles.linkBold}>Accedi</Text></Text>
      </TouchableOpacity>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', padding: spacing.lg },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', textAlign: 'center' },
  subtitle: { color: colors.textMuted, textAlign: 'center', marginTop: spacing.xs, marginBottom: spacing.xl },
  input: {
    backgroundColor: colors.inputBg, color: colors.text, borderRadius: radius.md,
    paddingHorizontal: spacing.md, paddingVertical: 14, marginBottom: spacing.md,
    borderWidth: 1, borderColor: colors.border, fontSize: 16,
  },
  button: {
    backgroundColor: colors.green, borderRadius: radius.md, paddingVertical: 15,
    alignItems: 'center', marginTop: spacing.sm,
  },
  buttonText: { color: '#121417', fontWeight: '800', fontSize: 16 },
  codeInput: { textAlign: 'center', fontSize: 24, letterSpacing: 6, fontWeight: '700' },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, marginBottom: spacing.sm },
  checkText: { flex: 1, color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  link: { color: colors.textMuted, textAlign: 'center', marginTop: spacing.lg },
  linkBold: { color: colors.green, fontWeight: '700' },
});
