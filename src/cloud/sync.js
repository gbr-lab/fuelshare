// Sincronizzazione SQLite <-> Supabase. Il database locale resta la fonte primaria (l'app funziona offline):
//  1. PUSH: invia le righe modificate ("dirty") e le cancellazioni ("tombstones");
//  2. PULL: scarica ciò che è cambiato dopo l'ultimo cursore (orario deciso dal server).
// In caso di conflitto vince la modifica locale non ancora inviata; le cancellazioni sono "morbide" (deleted = true).
import db, { ensureCloudUser, deleteVehicleLocalOnly, rotateShortShareCodes } from '../db/database';
import { supabase } from './supabase';

const PAGE = 1000;
const CHUNK = 200;
const OVERLAP_MS = 2000; // piccola sovrapposizione: transazioni lunghe sul server non fanno perdere righe

function syncError(kind, message) { const e = new Error(message); e.kind = kind; return e; }

function wrap(error) {
  const msg = String(error?.message || '');
  if (error?.status === 401 || error?.code === 'PGRST301' || /JWT/i.test(msg)) return syncError('needs_login', 'Sessione cloud scaduta: accedi di nuovo.');
  if (error?.code === '42501') return syncError('needs_mfa', 'Serve il codice dell\'app di autenticazione.');
  if (/fetch|network|timeout|Failed to/i.test(msg) && !error?.code) return syncError('offline', 'Nessuna connessione a internet.');
  return syncError('error', 'Sincronizzazione non riuscita.');
}
async function q(promise) {
  let res;
  try { res = await promise; } catch (e) { throw wrap(e); }
  if (res.error) throw wrap(res.error);
  return res.data;
}

const toLocalTs = (iso) => (iso ? new Date(iso).toISOString().slice(0, 19).replace('T', ' ') : null);
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

const getState = (uid, key) => db.getFirstSync('SELECT value FROM sync_state WHERE user_id = ? AND key = ?', [uid, key])?.value ?? null;
const setState = (uid, key, value) => db.runSync('INSERT OR REPLACE INTO sync_state (user_id, key, value) VALUES (?,?,?)', [uid, key, value]);

// ------------------------------------------------------------------ PUSH
async function pushRows(table, rows, markClean) {
  let failed = 0;
  for (const part of chunks(rows, CHUNK)) {
    try {
      await q(supabase.from(table).upsert(part.map((r) => r.payload), { onConflict: 'id' }));
      markClean(part);
    } catch (e) {
      if (e.kind !== 'error') throw e;
      for (const r of part) { // se un lotto fallisce, prova una riga alla volta
        try { await q(supabase.from(table).upsert(r.payload, { onConflict: 'id' })); markClean([r]); } catch (e2) {
          if (e2.kind !== 'error') throw e2;
          failed++;
        }
      }
    }
  }
  return failed;
}

async function push(me) {
  let failed = 0;
  rotateShortShareCodes();

  // 0. il mio nome (visibile agli altri membri dei veicoli condivisi)
  if (getState(me.id, 'profile_name') !== me.name) {
    await q(supabase.from('profiles').upsert({ id: me.cloud_id, name: me.name }));
    setState(me.id, 'profile_name', me.name);
  }

  // 1. veicoli
  const vehicles = db.getAllSync(
    `SELECT v.*, ou.cloud_id AS owner_cloud FROM vehicles v
       LEFT JOIN users ou ON ou.id = v.user_owner_id
      WHERE v.dirty = 1 AND v.uuid IS NOT NULL
        AND v.id IN (SELECT vehicle_id FROM vehicle_members WHERE user_id = ? AND removed_at IS NULL)`, [me.id]);
  for (const v of vehicles) {
    const base = {
      name: v.name, fuel_type: v.fuel_type, tank_capacity: v.tank_capacity, declared_consumption: v.declared_consumption,
      corrected_consumption: v.corrected_consumption, km_initial: v.km_initial, share_code: v.share_code || null,
      is_shared: !!v.is_shared,
    };
    try {
      if (v.owner_cloud === me.cloud_id) {
        await q(supabase.from('vehicles').upsert({ id: v.uuid, owner_id: me.cloud_id, ...base, deleted: false }, { onConflict: 'id' }));
      } else {
        await q(supabase.from('vehicles').update(base).eq('id', v.uuid));
      }
      db.runSync('UPDATE vehicles SET dirty = 0 WHERE id = ?', [v.id]);
    } catch (e) { if (e.kind !== 'error') throw e; failed++; }
  }

  // 2. la mia appartenenza ai veicoli (entrare, uscire, rientrare)
  const members = db.getAllSync(
    `SELECT vm.*, v.uuid AS vuuid, v.share_code FROM vehicle_members vm JOIN vehicles v ON v.id = vm.vehicle_id
      WHERE vm.user_id = ? AND vm.dirty = 1 AND v.uuid IS NOT NULL`, [me.id]);
  for (const m of members) {
    try {
      const removed = !!m.removed_at;
      if (m.role === 'owner') {
        await q(supabase.from('vehicle_members').upsert(
          { vehicle_id: m.vuuid, user_id: me.cloud_id, role: 'owner' }, { onConflict: 'vehicle_id,user_id', ignoreDuplicates: true }));
        await q(supabase.rpc('set_my_membership', { p_vehicle: m.vuuid, p_removed: removed }));
      } else if (removed) {
        await q(supabase.rpc('set_my_membership', { p_vehicle: m.vuuid, p_removed: true }));
      } else if (m.share_code) {
        try { await q(supabase.rpc('join_vehicle_by_code', { p_code: m.share_code })); } catch (e) {
          if (e.kind !== 'error') throw e;
          await q(supabase.rpc('set_my_membership', { p_vehicle: m.vuuid, p_removed: false }));
        }
      } else {
        await q(supabase.rpc('set_my_membership', { p_vehicle: m.vuuid, p_removed: false }));
      }
      db.runSync('UPDATE vehicle_members SET dirty = 0 WHERE vehicle_id = ? AND user_id = ?', [m.vehicle_id, m.user_id]);
    } catch (e) { if (e.kind !== 'error') throw e; failed++; }
  }

  // 3. i miei viaggi e rifornimenti
  const trips = db.getAllSync(
    `SELECT t.*, v.uuid AS vuuid FROM trips t JOIN vehicles v ON v.id = t.vehicle_id
      WHERE t.dirty = 1 AND t.user_id = ? AND t.uuid IS NOT NULL AND v.uuid IS NOT NULL`, [me.id])
    .map((t) => ({
      id: t.id,
      payload: { id: t.uuid, vehicle_id: t.vuuid, user_id: me.cloud_id, date: t.date, km_start: t.km_start, km_end: t.km_end, distance: t.distance, driving_mode: t.driving_mode, deleted: false },
    }));
  failed += await pushRows('trips', trips, (part) =>
    db.runSync(`UPDATE trips SET dirty = 0 WHERE id IN (${part.map(() => '?').join(',')})`, part.map((r) => r.id)));

  const refuels = db.getAllSync(
    `SELECT r.*, v.uuid AS vuuid FROM refuels r JOIN vehicles v ON v.id = r.vehicle_id
      WHERE r.dirty = 1 AND r.user_id = ? AND r.uuid IS NOT NULL AND v.uuid IS NOT NULL`, [me.id])
    .map((r) => ({
      id: r.id,
      payload: { id: r.uuid, vehicle_id: r.vuuid, user_id: me.cloud_id, date: r.date, liters: r.liters, km_odometer: r.km_odometer, price_per_liter: r.price_per_liter ?? null, deleted: false },
    }));
  failed += await pushRows('refuels', refuels, (part) =>
    db.runSync(`UPDATE refuels SET dirty = 0 WHERE id IN (${part.map(() => '?').join(',')})`, part.map((r) => r.id)));

  // 4. cancellazioni
  for (const t of db.getAllSync('SELECT * FROM sync_tombstones ORDER BY id')) {
    try {
      await q(supabase.from(t.tbl).update({ deleted: true }).eq('id', t.uuid));
      db.runSync('DELETE FROM sync_tombstones WHERE id = ?', [t.id]);
    } catch (e) { if (e.kind !== 'error') throw e; failed++; }
  }
  return failed;
}

// ------------------------------------------------------------------ PULL
async function fetchPaged(table, build, order) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    let query = build(supabase.from(table).select('*'));
    for (const o of order) query = query.order(o, { ascending: true });
    const rows = await q(query.range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function pullIncremental(me) {
  const tables = {
    profiles: ['updated_at', 'id'],
    vehicles: ['updated_at', 'id'],
    vehicle_members: ['updated_at', 'vehicle_id', 'user_id'],
    trips: ['updated_at', 'id'],
    refuels: ['updated_at', 'id'],
  };
  const res = {};
  const cursors = {};
  for (const [table, order] of Object.entries(tables)) {
    const cur = getState(me.id, `cur_${table}`);
    const since = cur ? new Date(Date.parse(cur) - OVERLAP_MS).toISOString() : null;
    res[table] = await fetchPaged(table, (qb) => (since ? qb.gte('updated_at', since) : qb), order);
    const max = res[table].reduce((m, r) => (r.updated_at > m ? r.updated_at : m), cur || '');
    cursors[table] = max || cur;
  }
  return { res, cursors };
}

// Scarica tutto ciò che riguarda alcuni veicoli (primo ingresso, rientro dopo una rimozione)
async function pullFull(vehicleIds, res) {
  for (const part of chunks(vehicleIds, 50)) {
    res.vehicles.push(...await fetchPaged('vehicles', (qb) => qb.in('id', part), ['id']));
    res.vehicle_members.push(...await fetchPaged('vehicle_members', (qb) => qb.in('vehicle_id', part), ['vehicle_id', 'user_id']));
    res.trips.push(...await fetchPaged('trips', (qb) => qb.in('vehicle_id', part), ['id']));
    res.refuels.push(...await fetchPaged('refuels', (qb) => qb.in('vehicle_id', part), ['id']));
  }
}

const localVehicle = (uuid) => db.getFirstSync('SELECT * FROM vehicles WHERE uuid = ?', [uuid]);

function applyAll(me, res, tomb) {
  let failed = 0;
  const run = (fn) => { try { fn(); } catch (e) { failed++; } };
  const userId = (cloudId) => ensureCloudUser(cloudId, null).id;

  for (const v of res.vehicles) run(() => {
    if (tomb.has(v.id)) return;
    const local = localVehicle(v.id);
    if (v.deleted) { if (local) deleteVehicleLocalOnly(local.id); return; }
    const owner = v.owner_id ? userId(v.owner_id) : me.id;
    if (!local) {
      db.runSync(
        `INSERT INTO vehicles (uuid, dirty, user_owner_id, name, fuel_type, tank_capacity, declared_consumption, corrected_consumption, km_initial, share_code, is_shared, created_at)
         VALUES (?,0,?,?,?,?,?,?,?,?,?,?)`,
        [v.id, owner, v.name, v.fuel_type, v.tank_capacity, v.declared_consumption, v.corrected_consumption ?? v.declared_consumption,
         v.km_initial, v.share_code, v.is_shared ? 1 : 0, toLocalTs(v.created_at || new Date().toISOString())]);
    } else if (!local.dirty) {
      db.runSync(
        `UPDATE vehicles SET name=?, fuel_type=?, tank_capacity=?, declared_consumption=?, corrected_consumption=?, km_initial=?, share_code=?, is_shared=? WHERE id=?`,
        [v.name, v.fuel_type, v.tank_capacity, v.declared_consumption, v.corrected_consumption ?? v.declared_consumption,
         v.km_initial, v.share_code, v.is_shared ? 1 : 0, local.id]);
    }
  });

  for (const m of res.vehicle_members) run(() => {
    const veh = localVehicle(m.vehicle_id);
    if (!veh) return;
    const uid = userId(m.user_id);
    const removed = toLocalTs(m.removed_at);
    const ex = db.getFirstSync('SELECT * FROM vehicle_members WHERE vehicle_id = ? AND user_id = ?', [veh.id, uid]);
    if (!ex) {
      db.runSync('INSERT INTO vehicle_members (vehicle_id, user_id, role, removed_at, dirty) VALUES (?,?,?,?,0)', [veh.id, uid, m.role, removed]);
    } else if (!(ex.dirty && uid === me.id)) {
      db.runSync('UPDATE vehicle_members SET role = ?, removed_at = ?, dirty = 0 WHERE vehicle_id = ? AND user_id = ?', [m.role, removed, veh.id, uid]);
    }
  });

  const applyEntry = (table, cols) => (r) => run(() => {
    if (tomb.has(r.id)) return;
    const local = db.getFirstSync(`SELECT * FROM ${table} WHERE uuid = ?`, [r.id]);
    if (r.deleted) { if (local) db.runSync(`DELETE FROM ${table} WHERE id = ?`, [local.id]); return; }
    const veh = localVehicle(r.vehicle_id);
    if (!veh) return;
    const uid = userId(r.user_id);
    const vals = cols.map((c) => r[c]);
    if (!local) {
      db.runSync(
        `INSERT INTO ${table} (uuid, dirty, vehicle_id, user_id, ${cols.join(', ')}) VALUES (?,0,?,?,${cols.map(() => '?').join(',')})`,
        [r.id, veh.id, uid, ...vals]);
    } else if (!local.dirty) {
      db.runSync(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...vals, local.id]);
    }
  });
  res.trips.forEach(applyEntry('trips', ['date', 'km_start', 'km_end', 'distance', 'driving_mode']));
  res.refuels.forEach(applyEntry('refuels', ['date', 'liters', 'km_odometer', 'price_per_liter']));
  return failed;
}

async function pull(me) {
  const { res, cursors } = await pullIncremental(me);

  // veicoli di cui scaricare lo storico completo: nuovi per questo telefono, oppure da cui sono (ri)entrato
  const need = new Set();
  for (const m of res.vehicle_members) {
    if (m.user_id === me.cloud_id && !m.removed_at) need.add(m.vehicle_id);
  }
  for (const r of [...res.vehicle_members, ...res.trips, ...res.refuels]) {
    if (!localVehicle(r.vehicle_id)) need.add(r.vehicle_id);
  }
  if (need.size) await pullFull([...need], res);

  // utenti coinvolti che questo telefono non conosce ancora: servono i loro nomi
  const ids = new Set(res.profiles.map((p) => p.id));
  for (const r of [...res.vehicle_members, ...res.trips, ...res.refuels]) ids.add(r.user_id);
  for (const v of res.vehicles) if (v.owner_id) ids.add(v.owner_id);
  const names = new Map(res.profiles.map((p) => [p.id, p.name]));
  const missing = [...ids].filter((id) => !names.has(id) && !db.getFirstSync('SELECT id FROM users WHERE cloud_id = ?', [id]));
  for (const part of chunks(missing, 50)) {
    for (const p of await q(supabase.from('profiles').select('id,name').in('id', part))) names.set(p.id, p.name);
  }
  for (const [id, name] of names) ensureCloudUser(id, name);

  const tomb = new Set(db.getAllSync('SELECT uuid FROM sync_tombstones').map((t) => t.uuid));
  const failed = applyAll(me, res, tomb);

  // il cursore avanza solo se l'applicazione è andata a buon fine
  if (!failed) for (const [t, c] of Object.entries(cursors)) if (c) setState(me.id, `cur_${t}`, c);
  return { failed, pulled: Object.values(res).reduce((n, a) => n + a.length, 0) };
}

// ------------------------------------------------------------------ API
let running = null;

// Esegue una sincronizzazione completa. Lancia un Error con .kind = needs_login | needs_mfa | offline | error
export function syncAll(me) {
  if (running) return running; // una sola sincronizzazione alla volta
  running = (async () => {
    if (!supabase || !me?.cloud_id) throw syncError('off', 'Cloud non attivo.');
    const { data } = await supabase.auth.getSession();
    const session = data?.session;
    if (!session || session.user.id !== me.cloud_id) throw syncError('needs_login', 'Accedi di nuovo al cloud.');
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2') throw syncError('needs_mfa', 'Serve il codice dell\'app di autenticazione.');

    const failedPush = await push(me);
    const { failed: failedPull, pulled } = await pull(me);

    // una volta al giorno: pulizia lato server dei veicoli abbandonati da tutti
    const last = Number(getState(me.id, 'last_purge') || 0);
    if (Date.now() - last > 24 * 3600 * 1000) {
      try { await supabase.rpc('purge_expired_vehicles'); setState(me.id, 'last_purge', String(Date.now())); } catch (e) { /* non critico */ }
    }
    setState(me.id, 'last_sync', String(Date.now()));
    return { pulled, failed: failedPush + failedPull, at: Date.now() };
  })().finally(() => { running = null; });
  return running;
}

export function lastSyncAt(userId) {
  const v = getState(userId, 'last_sync');
  return v ? Number(v) : null;
}

export function pendingChanges() {
  const n = (sql) => db.getFirstSync(sql).c;
  return n('SELECT COUNT(*) AS c FROM trips WHERE dirty = 1') + n('SELECT COUNT(*) AS c FROM refuels WHERE dirty = 1')
    + n('SELECT COUNT(*) AS c FROM vehicles WHERE dirty = 1') + n('SELECT COUNT(*) AS c FROM sync_tombstones');
}

