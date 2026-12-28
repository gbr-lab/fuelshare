// Aggiornamenti da GitHub Releases: controllo, download dell'APK e apertura dell'installer di Android.
// L'autenticità la garantisce Android: rifiuta un APK firmato con una chiave diversa da quella dell'app installata.
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Network from 'expo-network';
import { Directory, File, Paths } from 'expo-file-system';
import { REPO, pickUpdate } from './release';

const PACKAGE = 'com.github.gbrlab.fuelshare';
const FLAG_GRANT_READ_URI_PERMISSION = 1;

// In Expo Go l'app installata è un'altra: niente aggiornamenti
export const UPDATES_SUPPORTED = Platform.OS === 'android' && Application.applicationId === PACKAGE;

const folder = () => new Directory(Paths.cache, 'updates');
const apkFile = (update) => new File(folder(), `fuelshare-${update.version}.apk`);
const isComplete = (file, update) => file.exists && file.size === update.size;

// "releases/latest" esclude già bozze e pre-release
export async function checkForUpdate() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }, signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return pickUpdate(await res.json(), Application.nativeApplicationVersion);
  } finally {
    clearTimeout(timer);
  }
}

export const isDownloaded = (update) => isComplete(apkFile(update), update);

export async function onWifi() {
  return (await Network.getNetworkStateAsync()).type === Network.NetworkStateType.WIFI;
}

export async function downloadUpdate(update, onProgress) {
  const dir = folder();
  if (dir.exists) dir.delete(); // versioni vecchie e download interrotti
  dir.create({ intermediates: true });
  const file = apkFile(update);
  await File.downloadFileAsync(update.url, file, {
    idempotent: true,
    onProgress: ({ bytesWritten }) => onProgress(Math.min(1, bytesWritten / update.size)),
  });
  if (!isDownloaded(update)) throw new Error('Download incompleto.');
}

export function clearDownloads() {
  const dir = folder();
  if (dir.exists) dir.delete();
}

// Android mostra la sua conferma (e, la prima volta, chiede di autorizzare FuelShare a installare app)
export async function installUpdate(update) {
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: apkFile(update).contentUri,
    type: 'application/vnd.android.package-archive',
    flags: FLAG_GRANT_READ_URI_PERMISSION,
  });
}
