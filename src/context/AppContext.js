// Contesto globale: sessione, veicoli (privati + condivisi), dati, azioni
import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  hashPassword, verifyPassword, needsRehash, dummyVerify, newSessionToken, sha256Hex,
  validateEmail, validateName, validatePassword, normalizeEmail, lockDurationMs,
  generateRecoveryCode, hashRecoveryCode, verifyRecoveryCode,
  SESSION_IDLE_MS, SESSION_ABSOLUTE_MS,
} from '../utils/security';
import {
  initDatabase, createUser, getUserByEmail, getUserById, publicUser,
  updateUserEmail, updateUserPassword, upgradePasswordHash,
  registerFailedAttempt, resetFailedAttempts,
  createSession, getSessionByHash, touchSession, deleteSession, deleteSessionsForUser,
  logAuthEvent, getAuthEvents, getVehicleMembers, setRecoveryHash,
  getVehiclesForUser, createVehicle, shareVehicle, joinVehicleByCode, removeVehicle,
  cleanupDeletedSharedVehicles,
  getTripsByVehicle, createTrip, getRefuelsByVehicle, createRefuel,
  deleteTripsByIds, deleteRefuelsByIds, clearAllUserData, deleteUserAccount, getModels,
  getUserByCloudId, linkCloudId, unlinkCloudId, promoteCloudUser,
} from '../db/database';
import { CLOUD_CONFIGURED } from '../config';
import {
  cloudSession, cloudSignOut, cloudSignUp, cloudConfirmSignup, cloudResendSignup, cloudSignIn, cloudVerifyMfa,
  cloudSendRecovery, cloudRecoverVerify, cloudUpdatePassword, cloudJoinByCode, cloudDeleteAccount,
  cloudEmailChangeStart, cloudEmailChangeConfirm, cloudEmailChangeResend, cloudPendingEmail,
} from '../cloud/cloud';
import { syncAll, lastSyncAt, pendingChanges } from '../cloud/sync';

const AppContext = createContext(null);
const SESSION_KEY = 'fs_session_token';

export function AppProvider({ children }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [activeVehicleId, setActiveVehicleIdState] = useState(null);
  const [trips, setTrips] = useState([]);
  const [refuels, setRefuels] = useState([]);
  const [models, setModels] = useState([]);
  const [members, setMembers] = useState([]);
  const [pendingRecoveryCode, setPendingRecoveryCode] = useState(null);
  const [sync, setSync] = useState({ status: 'idle', at: null, error: null, pending: 0 });
  const sessionHash = useRef(null);
  const syncTimer = useRef(null);
  const latest = useRef({});

  useEffect(() => {
    initDatabase();
    setModels(getModels());
    (async () => {
      try {
        // Sessioni vecchie (solo id utente in chiaro): non più accettate, si rifà il login
        await AsyncStorage.removeItem('session_user_id');
        const lastV = await AsyncStorage.getItem('last_vehicle_id');
        const token = await SecureStore.getItemAsync(SESSION_KEY);
        if (token) {
          const h = await sha256Hex(token);
          const sess = getSessionByHash(h);
          const now = Date.now();
          if (sess && now < sess.expires_at && now - sess.last_used_at < SESSION_IDLE_MS) {
            const u = getUserById(sess.user_id);
            if (u) { sessionHash.current = h; touchSession(h); setUser(publicUser(u)); }
          } else {
            if (sess) deleteSession(h);
            await SecureStore.deleteItemAsync(SESSION_KEY);
          }
        }
        if (lastV) setActiveVehicleIdState(Number(lastV));
      } catch (e) {
        // se SecureStore o DB falliscono: nessuna sessione, si riparte dal login
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const setActiveVehicleId = async (id) => {
    setActiveVehicleIdState(id);
    await AsyncStorage.setItem('last_vehicle_id', String(id));
  };

  // ---------- AUTH ----------
  const WRONG = 'Email o password non corretti.'; // messaggio unico: non rivela se l'email esiste

  const startSession = async (userId) => {
    const token = newSessionToken();
    const h = await sha256Hex(token);
    createSession(userId, h, SESSION_ABSOLUTE_MS);
    await SecureStore.setItemAsync(SESSION_KEY, token);
    sessionHash.current = h;
  };

  // Controlla la password di una riga utente con blocco temporaneo dopo troppi errori.
  // Usata sia dal login sia per riconfermare l'identità nelle azioni sensibili.
  const checkPassword = async (row, password, wrongMsg) => {
    if (row && row.locked_until > Date.now()) {
      const secs = Math.ceil((row.locked_until - Date.now()) / 1000);
      throw new Error(`Troppi tentativi. Riprova tra ${secs} secondi.`);
    }
    const ok = row ? await verifyPassword(String(password || ''), row.password_hash)
                   : (await dummyVerify(String(password || '')), false);
    if (!ok) {
      if (row) { registerFailedAttempt(row.id, lockDurationMs); logAuthEvent(row.id, 'login_fail'); }
      throw new Error(wrongMsg);
    }
    resetFailedAttempts(row.id);
    // aggiorna hash vecchi (SHA-256 delle fasi precedenti o parametri più deboli)
    if (needsRehash(row.password_hash)) upgradePasswordHash(row.id, await hashPassword(String(password)));
  };

  const login = async (email, password) => {
    const row = getUserByEmail(email);
    await checkPassword(row, password, WRONG);
    await startSession(row.id);
    logAuthEvent(row.id, 'login_ok');
    // Account collegato al cloud: ripristina la sessione cloud se manca (max 4 secondi, mai bloccante)
    if (CLOUD_CONFIGURED) {
      await Promise.race([
        ensureCloudSession(row, password).catch(() => {}),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    }
    setUser(publicUser(getUserById(row.id)));
  };

  // La sessione cloud deve appartenere all'utente che ha appena fatto login (un telefono, più profili)
  const ensureCloudSession = async (row, password) => {
    const s = await cloudSession();
    if (s && row.cloud_id && s.user.id === row.cloud_id) return;
    if (s) await cloudSignOut();
    if (row.cloud_id) await cloudSignIn(row.email, password); // se serve il 2° fattore, lo chiede la schermata Cloud
  };

  const register = async (name, email, password) => {
    const err = validateName(name) || validateEmail(email) || validatePassword(password, { email, name });
    if (err) throw new Error(err);
    if (getUserByEmail(email)) throw new Error('Impossibile registrare questa email. Prova ad accedere.');
    const row = createUser(name.trim(), normalizeEmail(email), await hashPassword(password));
    const code = generateRecoveryCode();
    setRecoveryHash(row.id, await hashRecoveryCode(code));
    await startSession(row.id);
    logAuthEvent(row.id, 'register');
    setPendingRecoveryCode(code); // l'app mostra il codice prima di entrare
    setUser(publicUser(getUserById(row.id)));
  };

  const logout = async () => {
    if (sessionHash.current) deleteSession(sessionHash.current);
    sessionHash.current = null;
    try { await SecureStore.deleteItemAsync(SESSION_KEY); } catch (e) {}
    if (user) logAuthEvent(user.id, 'logout');
    clearTimeout(syncTimer.current);
    await cloudSignOut();
    resetState();
    await AsyncStorage.removeItem('last_vehicle_id');
  };

  const resetState = () => {
    setUser(null); setPendingRecoveryCode(null); setVehicles([]); setActiveVehicleIdState(null);
    setTrips([]); setRefuels([]); setMembers([]); setSync({ status: 'idle', at: null, error: null, pending: 0 });
  };

  // Azioni sensibili: richiedono SEMPRE la password attuale (ri-autenticazione)
  const startChangeEmail = async (newEmail, password) => {
    const row = getUserById(user.id);
    const err = validateEmail(newEmail);
    if (err) throw new Error(err);
    const target = normalizeEmail(newEmail);
    if (target === row.email) throw new Error('È già la tua email attuale.');
    await checkPassword(row, password, 'Password errata.');
    if (getUserByEmail(target)) throw new Error('Non è possibile usare questo indirizzo email.');
    if (!row.cloud_id) { applyNewEmail(row.id, target); return { completed: true, verified: false }; }
    await requireCloudSession(row);
    const { completed } = await cloudEmailChangeStart(target);
    logAuthEvent(row.id, 'email_change_requested');
    if (completed) applyNewEmail(row.id, target); // solo se nel pannello la conferma email è disattivata
    return { completed, verified: false, target };
  };
  const confirmChangeEmail = async ({ target, currentCode, targetCode, done }) => {
    const row = getUserById(user.id);
    await requireCloudSession(row);
    const { needsMfa } = await cloudEmailChangeConfirm({ current: row.email, target, currentCode, targetCode, done });
    applyNewEmail(row.id, target);
    return { needsMfa, verified: true };
  };
  const resendChangeEmail = async () => {
    const row = getUserById(user.id);
    await requireCloudSession(row);
    await cloudEmailChangeResend(row.email);
  };
  const pendingChangeEmail = async () => {
    const row = getUserById(user.id);
    const s = await cloudSession();
    return s && s.user.id === row.cloud_id ? cloudPendingEmail() : null;
  };
  const requireCloudSession = async (row) => {
    const s = await cloudSession();
    if (!s || s.user.id !== row.cloud_id) throw new Error('Riconnettiti al cloud (Profilo > Cloud) prima di cambiare l\'email.');
  };
  const applyNewEmail = (userId, email) => {
    const updated = updateUserEmail(userId, email);
    deleteSessionsForUser(userId, sessionHash.current); // chiude tutte le altre sessioni
    logAuthEvent(userId, 'email_changed');
    setUser(publicUser(updated));
  };

  const changePassword = async (oldPassword, newPassword) => {
    const row = getUserById(user.id);
    await checkPassword(row, oldPassword, 'Password attuale errata.');
    if (oldPassword === newPassword) throw new Error('La nuova password deve essere diversa da quella attuale.');
    const err = validatePassword(newPassword, { email: row.email, name: row.name });
    if (err) throw new Error(err);
    if (row.cloud_id) { // prima il cloud: se fallisce, la password locale non cambia e i due non si disallineano
      const s = await cloudSession();
      if (!s || s.user.id !== row.cloud_id) throw new Error('Riconnettiti al cloud (Profilo > Cloud) prima di cambiare la password.');
      await cloudUpdatePassword(newPassword);
    }
    updateUserPassword(user.id, await hashPassword(newPassword));
    deleteSessionsForUser(user.id, sessionHash.current); // chiude tutte le altre sessioni
    logAuthEvent(user.id, 'password_changed');
  };

  const deleteAccount = async (password) => {
    const row = getUserById(user.id);
    await checkPassword(row, password, 'Password errata.');
    if (row.cloud_id) await cloudDeleteAccount(); // serve internet: così non restano dati orfani nel cloud
    clearTimeout(syncTimer.current);
    deleteSessionsForUser(user.id);
    deleteUserAccount(user.id);
    sessionHash.current = null;
    try { await SecureStore.deleteItemAsync(SESSION_KEY); } catch (e) {}
    resetState();
    await AsyncStorage.removeItem('last_vehicle_id');
  };

  // Nuovo codice di recupero (richiede la password): quello vecchio smette di funzionare
  const regenerateRecoveryCode = async (password) => {
    await checkPassword(getUserById(user.id), password, 'Password errata.');
    const code = generateRecoveryCode();
    setRecoveryHash(user.id, await hashRecoveryCode(code));
    logAuthEvent(user.id, 'recovery_regenerated');
    setUser(publicUser(getUserById(user.id)));
    setPendingRecoveryCode(code);
  };
  const ackRecoveryCode = () => setPendingRecoveryCode(null);

  // Password dimenticata: email + codice di recupero + nuova password. Restituisce il NUOVO codice.
  const resetPasswordWithCode = async (email, code, newPassword) => {
    const GENERIC = 'Email o codice di recupero non validi.';
    const row = getUserByEmail(email);
    if (row && row.locked_until > Date.now()) {
      throw new Error(`Troppi tentativi. Riprova tra ${Math.ceil((row.locked_until - Date.now()) / 1000)} secondi.`);
    }
    const err = validatePassword(newPassword, { email, name: row?.name || '' });
    if (err) throw new Error(err);
    const ok = await verifyRecoveryCode(code, row?.recovery_hash);
    if (!ok) {
      if (row) { registerFailedAttempt(row.id, lockDurationMs); logAuthEvent(row.id, 'reset_fail'); }
      throw new Error(GENERIC);
    }
    updateUserPassword(row.id, await hashPassword(newPassword)); // azzera anche i tentativi falliti
    deleteSessionsForUser(row.id);                               // esce da tutte le sessioni
    const fresh = generateRecoveryCode();
    setRecoveryHash(row.id, await hashRecoveryCode(fresh));
    logAuthEvent(row.id, 'password_reset');
    return fresh;
  };

  // ---------- ACCOUNT CLOUD ----------
  const startLocalSession = async (rowId) => {
    deleteSessionsForUser(rowId);
    await startSession(rowId);
    setUser(publicUser(getUserById(rowId)));
  };

  // Registrazione cloud: 1) invio del codice via email, 2) conferma del codice
  const registerCloudStart = async (name, email, password) => {
    const err = validateName(name) || validateEmail(email) || validatePassword(password, { email, name });
    if (err) throw new Error(err);
    if (getUserByEmail(email)) throw new Error('Impossibile registrare questa email. Prova ad accedere.');
    return cloudSignUp(normalizeEmail(email), password, name.trim());
  };
  const registerCloudResend = (email) => cloudResendSignup(normalizeEmail(email));
  const registerCloudFinish = async (name, email, password, code) => {
    const cloudUser = code ? await cloudConfirmSignup(normalizeEmail(email), code) : (await cloudSession())?.user;
    if (!cloudUser) throw new Error('Codice non valido o scaduto.');
    const row = createUser(name.trim(), normalizeEmail(email), await hashPassword(password));
    linkCloudId(row.id, cloudUser.id);
    logAuthEvent(row.id, 'register');
    await startSession(row.id);
    setUser(publicUser(getUserById(row.id)));
  };

  // Accesso con account cloud (anche su un telefono nuovo). Il secondo fattore, se attivo, si chiede dopo.
  const cloudLoginStart = (email, password) => cloudSignIn(normalizeEmail(email), password);
  const finishCloudLogin = async (email, password) => {
    const s = await cloudSession();
    if (!s) throw new Error('Accesso cloud non riuscito.');
    const em = normalizeEmail(s.user.email || email);
    const meta = String(s.user.user_metadata?.name || '').trim().slice(0, 60) || em.split('@')[0];
    let row = getUserByCloudId(s.user.id);
    const other = getUserByEmail(em);
    if (other && other.id !== row?.id) {
      await cloudSignOut();
      throw new Error('Su questo telefono esiste già un account offline con questa email: accedi con quello e collegalo al cloud da Profilo > Cloud.');
    }
    const hash = await hashPassword(password);
    if (row) row = promoteCloudUser(row.id, row.password_hash === '!' ? meta : row.name, em, hash);
    else { row = createUser(meta, em, hash); linkCloudId(row.id, s.user.id); }
    logAuthEvent(row.id, 'login_ok');
    await startLocalSession(row.id);
  };

  // Password dimenticata (cloud): codice via email -> eventuale 2° fattore -> nuova password
  const cloudRecoveryStart = (email) => cloudSendRecovery(normalizeEmail(email));
  const cloudRecoveryVerify = (email, code) => cloudRecoverVerify(normalizeEmail(email), code);
  const cloudRecoveryFinish = async (email, newPassword) => {
    const err = validatePassword(newPassword, { email });
    if (err) throw new Error(err);
    await cloudUpdatePassword(newPassword);
    await finishCloudLogin(email, newPassword);
    const row = getUserByEmail(email);
    if (row) logAuthEvent(row.id, 'password_reset');
  };

  // Collega l'account locale attuale al cloud (Profilo > Cloud)
  const cloudLinkStart = async (password, mode) => {
    const row = getUserById(user.id);
    await checkPassword(row, password, 'Password errata.');
    if (mode === 'new') return cloudSignUp(row.email, password, row.name);
    return { confirmed: true, ...(await cloudSignIn(row.email, password)) };
  };
  const cloudLinkFinish = async (code) => {
    const row = getUserById(user.id);
    if (code) await cloudConfirmSignup(row.email, code);
    const s = await cloudSession();
    if (!s) throw new Error('Codice non valido o scaduto.');
    linkCloudId(row.id, s.user.id);
    logAuthEvent(row.id, 'cloud_linked');
    setUser(publicUser(getUserById(row.id)));
  };
  const cloudSecondFactor = (factorId, code) => cloudVerifyMfa(factorId, code);
  // Sessione cloud scaduta o senza 2° fattore: si riconnette con la password locale
  const cloudReconnect = async (password) => {
    const row = getUserById(user.id);
    await checkPassword(row, password, 'Password errata.');
    const s = await cloudSession();
    if (s && s.user.id !== row.cloud_id) await cloudSignOut();
    return cloudSignIn(row.email, password);
  };
  const cloudUnlink = async () => {
    clearTimeout(syncTimer.current);
    await cloudSignOut();
    unlinkCloudId(user.id);
    logAuthEvent(user.id, 'cloud_unlinked');
    setUser(publicUser(getUserById(user.id)));
    setSync({ status: 'idle', at: null, error: null, pending: 0 });
  };

  const securityEvents = () => (user ? getAuthEvents(user.id, 10) : []);

  // ---------- DATA ----------
  const refreshVehicles = useCallback(() => {
    if (!user) return;
    cleanupDeletedSharedVehicles();           // elimina i condivisi rimossi da tutti da >48h
    const list = getVehiclesForUser(user.id);
    setVehicles(list);
    if (list.length > 0 && !list.find((v) => v.id === activeVehicleId)) {
      setActiveVehicleIdState(list[0].id);
      AsyncStorage.setItem('last_vehicle_id', String(list[0].id));
    }
    if (list.length === 0) setActiveVehicleIdState(null);
  }, [user, activeVehicleId]);

  useEffect(() => { refreshVehicles(); }, [refreshVehicles]);

  const refreshData = useCallback(() => {
    if (!activeVehicleId) { setTrips([]); setRefuels([]); setMembers([]); return; }
    setTrips(getTripsByVehicle(activeVehicleId));
    setRefuels(getRefuelsByVehicle(activeVehicleId));
    setMembers(getVehicleMembers(activeVehicleId));
  }, [activeVehicleId]);

  useEffect(() => { refreshData(); }, [refreshData]);
  latest.current = { refreshVehicles, refreshData };

  // ---------- SINCRONIZZAZIONE ----------
  const syncNow = useCallback(async () => {
    if (!CLOUD_CONFIGURED || !user?.cloud_linked) return null;
    setSync((s) => ({ ...s, status: 'syncing' }));
    try {
      // Email cambiata altrove (altro telefono o pannello): allinea quella locale
      const me = getUserById(user.id);
      const s = await cloudSession();
      const cloudEmail = s?.user.id === me.cloud_id ? normalizeEmail(s.user.email || '') : '';
      if (cloudEmail && cloudEmail !== me.email && !getUserByEmail(cloudEmail)) applyNewEmail(me.id, cloudEmail);
      const r = await syncAll(getUserById(user.id));
      setSync({ status: r.failed ? 'warn' : 'ok', at: r.at, error: null, pending: pendingChanges() });
      latest.current.refreshVehicles(); latest.current.refreshData();
      return r;
    } catch (e) {
      setSync((s) => ({ ...s, status: e.kind || 'error', error: e.message, pending: pendingChanges() }));
      return null;
    }
  }, [user]);

  // piccola attesa: raggruppa più modifiche ravvicinate in una sola sincronizzazione
  const scheduleSync = () => {
    if (!user?.cloud_linked) return;
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => { syncNow(); }, 1500);
  };

  useEffect(() => {
    if (!user?.cloud_linked) return undefined;
    setSync((s) => ({ ...s, at: lastSyncAt(user.id), pending: pendingChanges() }));
    syncNow();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') syncNow(); });
    return () => { sub.remove(); clearTimeout(syncTimer.current); };
  }, [user?.id, user?.cloud_linked, syncNow]);

  const addVehicle = (data) => { createVehicle({ ...data, userOwnerId: user.id }); refreshVehicles(); scheduleSync(); };
  const addTrip = (data) => { createTrip({ ...data, vehicleId: activeVehicleId, userId: user.id }); refreshData(); scheduleSync(); };
  const addRefuel = (data) => { createRefuel({ ...data, vehicleId: activeVehicleId, userId: user.id }); refreshVehicles(); refreshData(); scheduleSync(); };

  // Genera il codice e, se l'account è collegato al cloud, lo pubblica subito (gli altri devono poterlo usare)
  const doShareVehicle = async (vehicleId) => {
    const code = shareVehicle(vehicleId);
    refreshVehicles();
    const synced = user.cloud_linked ? !!(await syncNow()) : true;
    return { code, synced };
  };

  // Unisciti con codice: prima il cloud (altri telefoni), poi i veicoli presenti su questo telefono
  const doJoinByCode = async (code) => {
    const clean = String(code || '').trim().toUpperCase();
    let cloudErr = null;
    if (user.cloud_linked) {
      try { await cloudJoinByCode(clean); await syncNow(); } catch (e) { cloudErr = e; }
    }
    try {
      const v = joinVehicleByCode(clean, user.id);
      refreshVehicles(); scheduleSync();
      return v;
    } catch (e) {
      throw cloudErr || e;
    }
  };

  const doRemoveVehicle = (vehicleId) => { removeVehicle(vehicleId, user.id); refreshVehicles(); scheduleSync(); };

  const deleteSelected = (tripIds, refuelIds) => { deleteTripsByIds(tripIds); deleteRefuelsByIds(refuelIds); refreshData(); scheduleSync(); };
  const clearAll = () => { clearAllUserData(user.id); refreshVehicles(); refreshData(); scheduleSync(); };

  const importRows = (t, r) => {
    for (const x of t) createTrip({ ...x, vehicleId: activeVehicleId, userId: user.id });
    for (const x of r) createRefuel({ ...x, vehicleId: activeVehicleId, userId: user.id });
    refreshVehicles(); refreshData(); scheduleSync();
  };

  const activeVehicle = vehicles.find((v) => v.id === activeVehicleId) || null;

  return (
    <AppContext.Provider value={{
      loading, user, login, register, logout, startChangeEmail, confirmChangeEmail, resendChangeEmail, pendingChangeEmail, changePassword, deleteAccount, securityEvents,
      pendingRecoveryCode, ackRecoveryCode, regenerateRecoveryCode, resetPasswordWithCode,
      cloudAvailable: CLOUD_CONFIGURED, sync, syncNow,
      registerCloudStart, registerCloudFinish, registerCloudResend, cloudLoginStart, cloudSecondFactor, finishCloudLogin,
      cloudRecoveryStart, cloudRecoveryVerify, cloudRecoveryFinish,
      cloudLinkStart, cloudLinkFinish, cloudReconnect, cloudUnlink,
      vehicles, activeVehicle, activeVehicleId, setActiveVehicleId,
      addVehicle, doShareVehicle, doJoinByCode, doRemoveVehicle,
      trips, refuels, members, addTrip, addRefuel, refreshData,
      deleteSelected, clearAll, importRows, models,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() { return useContext(AppContext); }
