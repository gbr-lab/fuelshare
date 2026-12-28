// Client Supabase. La sessione cloud è salvata CIFRATA: la chiave AES-256 sta in SecureStore
// (Keystore di Android), il testo cifrato in AsyncStorage (SecureStore ha un limite di 2 KB).
import 'react-native-url-polyfill/auto';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import aesjs from 'aes-js';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_KEY, CLOUD_CONFIGURED } from '../config';

// supabase-js usa crypto.getRandomValues: su React Native va fornito
try {
  if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') {
    globalThis.crypto = { ...(globalThis.crypto || {}), getRandomValues: (a) => Crypto.getRandomValues(a) };
  }
} catch (e) { /* ambiente senza globalThis.crypto scrivibile */ }

class LargeSecureStore {
  async getItem(key) {
    const enc = await AsyncStorage.getItem(key);
    if (!enc) return null;
    const keyHex = await SecureStore.getItemAsync(key);
    if (!keyHex) return null;
    const cipher = new aesjs.ModeOfOperation.ctr(aesjs.utils.hex.toBytes(keyHex), new aesjs.Counter(1));
    return aesjs.utils.utf8.fromBytes(cipher.decrypt(aesjs.utils.hex.toBytes(enc)));
  }
  async setItem(key, value) {
    const aesKey = Crypto.getRandomBytes(32); // chiave nuova a ogni salvataggio
    const cipher = new aesjs.ModeOfOperation.ctr(aesKey, new aesjs.Counter(1));
    const enc = cipher.encrypt(aesjs.utils.utf8.toBytes(value));
    await SecureStore.setItemAsync(key, aesjs.utils.hex.fromBytes(aesKey));
    await AsyncStorage.setItem(key, aesjs.utils.hex.fromBytes(enc));
  }
  async removeItem(key) {
    await AsyncStorage.removeItem(key);
    await SecureStore.deleteItemAsync(key);
  }
}

export const supabase = CLOUD_CONFIGURED
  ? createClient(SUPABASE_URL.replace(/\/$/, ''), SUPABASE_KEY, {
      auth: {
        storage: new LargeSecureStore(),
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// Rinnova il token solo quando l'app è in primo piano (risparmia batteria e richieste)
if (supabase) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
