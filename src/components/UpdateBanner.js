// Avviso di aggiornamento: su Wi-Fi scarica da solo, con i dati mobili chiede prima. L'installazione la conferma l'utente.
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Typo';
import { useTheme } from '../context/ThemeContext';
import {
  UPDATES_SUPPORTED, checkForUpdate, clearDownloads, downloadUpdate, installUpdate, isDownloaded, onWifi,
} from '../updates/updater';
import { radius, spacing } from '../theme';

const CHECK_EVERY_MS = 6 * 3600 * 1000;

export default function UpdateBanner() {
  const { colors } = useTheme();
  const [update, setUpdate] = useState(null);
  const [phase, setPhase] = useState('available'); // available | downloading | ready | error
  const [progress, setProgress] = useState(0);
  const [hidden, setHidden] = useState(false);
  const busy = useRef(false);
  const lastCheck = useRef(0);

  const download = async (u) => {
    if (busy.current) return;
    busy.current = true;
    setProgress(0);
    setPhase('downloading');
    try {
      let shown = 0;
      await downloadUpdate(u, (p) => { if (p - shown >= 0.01) { shown = p; setProgress(p); } });
      setPhase('ready');
    } catch (e) {
      setPhase('error');
    } finally {
      busy.current = false;
    }
  };

  useEffect(() => {
    if (!UPDATES_SUPPORTED) return undefined;
    const check = async () => {
      if (busy.current || Date.now() - lastCheck.current < CHECK_EVERY_MS) return;
      lastCheck.current = Date.now();
      try {
        const u = await checkForUpdate();
        if (!u) { clearDownloads(); setUpdate(null); return; }
        setUpdate(u);
        setHidden(false);
        if (isDownloaded(u)) setPhase('ready');
        else if (await onWifi()) await download(u);
        else setPhase('available');
      } catch (e) {
        lastCheck.current = 0; // offline: riprova al prossimo ritorno nell'app
      }
    };
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => sub.remove();
  }, []);

  if (!update || hidden) return null;

  const mb = Math.round(update.size / 1e6);
  const text = {
    available: `Aggiornamento ${update.version} disponibile (${mb} MB)`,
    downloading: `Scarico l'aggiornamento ${update.version}: ${Math.round(progress * 100)}%`,
    ready: `Aggiornamento ${update.version} pronto`,
    error: 'Download dell\'aggiornamento non riuscito',
  }[phase];
  const action = { available: 'Scarica', ready: 'Installa', error: 'Riprova' }[phase];

  const onPress = async () => {
    if (phase !== 'ready') { download(update); return; }
    if (!isDownloaded(update)) { download(update); return; } // Android può aver svuotato la cache
    try {
      await installUpdate(update);
    } catch (e) {
      Alert.alert('Errore', 'Non riesco ad aprire l\'installazione. Riprova.');
    }
  };

  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm, margin: spacing.sm, padding: spacing.sm + 4,
      backgroundColor: colors.card, borderColor: colors.accent, borderWidth: 1, borderRadius: radius.md,
    }}>
      <Ionicons name="arrow-down-circle-outline" size={22} color={colors.accentText} />
      <Text style={{ flex: 1, color: colors.text, fontSize: 14 }} accessibilityLiveRegion={phase === 'downloading' ? 'none' : 'polite'}>{text}</Text>
      {action && (
        <TouchableOpacity onPress={onPress} accessibilityRole="button" hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}>
          <Text style={{ color: colors.accentText, fontSize: 14, fontWeight: '700' }}>{action}</Text>
        </TouchableOpacity>
      )}
      <TouchableOpacity onPress={() => setHidden(true)} accessibilityRole="button" accessibilityLabel="Nascondi" hitSlop={{ top: 12, bottom: 12, left: 8, right: 12 }}>
        <Ionicons name="close" size={20} color={colors.textMuted} />
      </TouchableOpacity>
    </View>
  );
}
