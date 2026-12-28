-- =====================================================================
-- FuelShare — schema cloud (Supabase / PostgreSQL)
-- Incollalo per intero in: Supabase > SQL Editor > New query > Run
-- Si può rieseguire senza danni (usa "if not exists" / "or replace").
-- Sicurezza: ogni tabella ha Row Level Security; nessun accesso per utenti anonimi;
-- con la 2FA attiva i dati sono leggibili solo da sessioni verificate col codice (aal2).
-- =====================================================================

-- ---------- TABELLE ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  updated_at timestamptz not null default now()
);

create table if not exists public.vehicles (
  id uuid primary key,
  owner_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  fuel_type text not null check (char_length(fuel_type) <= 30),
  tank_capacity double precision check (tank_capacity is null or tank_capacity between 0 and 2000),
  declared_consumption double precision check (declared_consumption is null or declared_consumption between 0 and 200),
  corrected_consumption double precision check (corrected_consumption is null or corrected_consumption between 0 and 200),
  km_initial double precision not null default 0 check (km_initial between 0 and 10000000),
  share_code text unique check (share_code is null or char_length(share_code) >= 8),
  is_shared boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vehicle_members (
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  removed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (vehicle_id, user_id)
);

create table if not exists public.trips (
  id uuid primary key,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  km_start double precision not null check (km_start between 0 and 10000000),
  km_end double precision not null check (km_end between 0 and 10000000),
  distance double precision not null check (distance >= 0),
  driving_mode text not null default 'Misto' check (driving_mode in ('Urbano','Extraurbano','Autostrada','Misto')),
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  check (km_end >= km_start)
);

create table if not exists public.refuels (
  id uuid primary key,
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  liters double precision not null check (liters > 0 and liters <= 5000),
  km_odometer double precision not null check (km_odometer between 0 and 10000000),
  price_per_liter double precision check (price_per_liter is null or (price_per_liter > 0 and price_per_liter < 1000)),
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- tentativi falliti di "unisciti con codice" (freno ai tentativi a caso)
create table if not exists public.join_failures (
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now()
);

create index if not exists idx_trips_vehicle on public.trips(vehicle_id);
create index if not exists idx_refuels_vehicle on public.refuels(vehicle_id);
create index if not exists idx_members_user on public.vehicle_members(user_id);
create index if not exists idx_trips_upd on public.trips(updated_at);
create index if not exists idx_refuels_upd on public.refuels(updated_at);
create index if not exists idx_vehicles_upd on public.vehicles(updated_at);
create index if not exists idx_members_upd on public.vehicle_members(updated_at);
create index if not exists idx_join_failures on public.join_failures(user_id, at);

-- ---------- TRIGGER ----------
-- updated_at deciso SEMPRE dal server (niente problemi di orologio sul telefono)
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','vehicles','vehicle_members','trips','refuels'] loop
    execute format('drop trigger if exists trg_updated_at on public.%I', t);
    execute format('create trigger trg_updated_at before insert or update on public.%I for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- Un membro non può cambiare il proprietario di un veicolo
create or replace function public.guard_vehicle_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.owner_id is not null and new.owner_id is not null and new.owner_id <> old.owner_id then
    raise exception 'owner_immutable';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard on public.vehicles;
create trigger trg_guard before update on public.vehicles for each row execute function public.guard_vehicle_update();

-- Viaggi e rifornimenti: autore e veicolo non cambiano mai; gli altri membri possono solo eliminarli (deleted = true)
create or replace function public.guard_trip_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.vehicle_id <> old.vehicle_id or new.user_id <> old.user_id then raise exception 'immutable'; end if;
  if (select auth.uid()) is not null and (select auth.uid()) <> old.user_id
     and (new.date, new.km_start, new.km_end, new.distance, new.driving_mode)
         is distinct from (old.date, old.km_start, old.km_end, old.distance, old.driving_mode) then
    raise exception 'author_only';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard on public.trips;
create trigger trg_guard before update on public.trips for each row execute function public.guard_trip_update();

create or replace function public.guard_refuel_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.vehicle_id <> old.vehicle_id or new.user_id <> old.user_id then raise exception 'immutable'; end if;
  if (select auth.uid()) is not null and (select auth.uid()) <> old.user_id
     and (new.date, new.liters, new.km_odometer, new.price_per_liter)
         is distinct from (old.date, old.liters, old.km_odometer, old.price_per_liter) then
    raise exception 'author_only';
  end if;
  return new;
end; $$;
drop trigger if exists trg_guard on public.refuels;
create trigger trg_guard before update on public.refuels for each row execute function public.guard_refuel_update();

-- ---------- FUNZIONI DI SUPPORTO (security definer = evitano ricorsioni nelle policy) ----------
-- Vero se l'utente non ha la 2FA attiva, oppure ha fatto il login anche col codice (aal2).
create or replace function public.aal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select array[(select auth.jwt()->>'aal')] <@ (
    select case when count(id) > 0 then array['aal2'] else array['aal1','aal2'] end
    from auth.mfa_factors
    where user_id = (select auth.uid()) and status = 'verified'
  );
$$;

create or replace function public.is_active_member(p_vehicle uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.vehicle_members m
    where m.vehicle_id = p_vehicle and m.user_id = (select auth.uid()) and m.removed_at is null
  );
$$;

create or replace function public.shares_vehicle_with(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.vehicle_members a
    join public.vehicle_members b on b.vehicle_id = a.vehicle_id
    where a.user_id = (select auth.uid()) and a.removed_at is null and b.user_id = p_user
  );
$$;

-- ---------- ROW LEVEL SECURITY ----------
alter table public.profiles enable row level security;
alter table public.vehicles enable row level security;
alter table public.vehicle_members enable row level security;
alter table public.trips enable row level security;
alter table public.refuels enable row level security;
alter table public.join_failures enable row level security;   -- nessuna policy: solo le funzioni interne ci accedono

do $$
declare r record;
begin
  for r in select schemaname, tablename, policyname from pg_policies
           where schemaname = 'public' and tablename in ('profiles','vehicles','vehicle_members','trips','refuels') loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- PROFILES: vedo me stesso e chi condivide un veicolo con me
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_vehicle_with(id));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- VEHICLES: solo i membri attivi (o il proprietario); niente DELETE (si usa deleted = true)
create policy vehicles_select on public.vehicles for select to authenticated
  using (public.is_active_member(id) or owner_id = (select auth.uid()));
create policy vehicles_insert on public.vehicles for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy vehicles_update on public.vehicles for update to authenticated
  using (public.is_active_member(id) or owner_id = (select auth.uid()))
  with check (public.is_active_member(id) or owner_id = (select auth.uid()));

-- VEHICLE_MEMBERS: leggo la mia riga e quelle dei veicoli a cui partecipo.
-- Il proprietario può creare SOLO la propria riga "owner"; modifiche e ingressi passano dalle funzioni sotto
-- (nessuna policy di UPDATE: nessuno può darsi il ruolo di proprietario o iscrivere altri).
create policy members_select on public.vehicle_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_active_member(vehicle_id));
create policy members_insert on public.vehicle_members for insert to authenticated
  with check (
    user_id = (select auth.uid()) and role = 'owner'
    and exists (select 1 from public.vehicles v where v.id = vehicle_id and v.owner_id = (select auth.uid()))
  );

-- TRIPS / REFUELS: i membri attivi leggono e (soft-)eliminano; si inserisce solo a proprio nome
create policy trips_select on public.trips for select to authenticated using (public.is_active_member(vehicle_id));
create policy trips_insert on public.trips for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_active_member(vehicle_id));
create policy trips_update on public.trips for update to authenticated
  using (public.is_active_member(vehicle_id)) with check (public.is_active_member(vehicle_id));

create policy refuels_select on public.refuels for select to authenticated using (public.is_active_member(vehicle_id));
create policy refuels_insert on public.refuels for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_active_member(vehicle_id));
create policy refuels_update on public.refuels for update to authenticated
  using (public.is_active_member(vehicle_id)) with check (public.is_active_member(vehicle_id));

-- 2FA OBBLIGATORIA lato server: chi ha attivato il codice dell'app di autenticazione
-- non può leggere o scrivere nulla con una sessione non verificata col codice.
do $$
declare t text;
begin
  foreach t in array array['profiles','vehicles','vehicle_members','trips','refuels'] loop
    execute format('drop policy if exists mfa_required on public.%I', t);
    execute format('create policy mfa_required on public.%I as restrictive for all to authenticated using (public.aal_ok()) with check (public.aal_ok())', t);
  end loop;
end $$;

-- ---------- FUNZIONI CHIAMABILI DALL'APP (RPC) ----------
-- Unisciti a un veicolo condiviso con il codice (max 10 tentativi sbagliati all'ora)
create or replace function public.join_vehicle_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid; uid uuid := (select auth.uid());
begin
  if uid is null or not public.aal_ok() then raise exception 'not_allowed'; end if;
  if (select count(*) from public.join_failures where user_id = uid and at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_attempts';
  end if;
  select id into v from public.vehicles
   where share_code = upper(trim(p_code)) and is_shared and not deleted;
  if v is null then
    insert into public.join_failures (user_id) values (uid);
    delete from public.join_failures where at < now() - interval '1 day';
    raise exception 'invalid_code';
  end if;
  insert into public.vehicle_members (vehicle_id, user_id, role, removed_at)
  values (v, uid, 'member', null)
  on conflict (vehicle_id, user_id) do update set removed_at = null;
  return v;
end; $$;

-- Rimuovi/ripristina un veicolo dalla MIA lista
create or replace function public.set_my_membership(p_vehicle uuid, p_removed boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.aal_ok() then raise exception 'not_allowed'; end if;
  update public.vehicle_members
     set removed_at = case when p_removed then coalesce(removed_at, now()) else null end
   where vehicle_id = p_vehicle and user_id = (select auth.uid());
end; $$;

-- Pulizia automatica, eseguita ogni notte da pg_cron (in fondo al file). Non è chiamabile dall'app.
create or replace function public.purge_stale_data() returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- veicoli condivisi rimossi da TUTTI da più di 48 ore
  delete from public.vehicles v
   where v.is_shared
     and exists (select 1 from public.vehicle_members m where m.vehicle_id = v.id)
     and not exists (select 1 from public.vehicle_members m where m.vehicle_id = v.id and m.removed_at is null)
     and (select max(m.removed_at) from public.vehicle_members m where m.vehicle_id = v.id) < now() - interval '48 hours';
  -- veicoli senza proprietario e senza membri: nessuno può più vederli
  delete from public.vehicles v
   where v.owner_id is null
     and not exists (select 1 from public.vehicle_members m where m.vehicle_id = v.id);
  -- eliminazioni "morbide" vecchie
  delete from public.vehicles where deleted and updated_at < now() - interval '90 days';
  delete from public.trips where deleted and updated_at < now() - interval '90 days';
  delete from public.refuels where deleted and updated_at < now() - interval '90 days';
  -- registrazioni mai confermate: 7 giorni dall'ultimo codice inviato
  delete from auth.users
   where email_confirmed_at is null and phone_confirmed_at is null and last_sign_in_at is null
     and greatest(created_at, confirmation_sent_at) < now() - interval '7 days';
end; $$;

-- Stessa pulizia, chiamata dall'app una volta al giorno durante la sincronizzazione
create or replace function public.purge_expired_vehicles() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or not public.aal_ok() then raise exception 'not_allowed'; end if;
  perform public.purge_stale_data();
end; $$;

-- Elimina il MIO account cloud e tutti i miei dati
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if uid is null or not public.aal_ok() then raise exception 'not_allowed'; end if;
  delete from public.vehicles where owner_id = uid and not is_shared;  -- veicoli privati
  update public.vehicles set owner_id = null where owner_id = uid;     -- i condivisi restano agli altri
  delete from auth.users where id = uid;                               -- a cascata: profilo, membership, viaggi, rifornimenti
  delete from public.vehicles v                                        -- condivisi rimasti senza nessuno
   where v.owner_id is null
     and not exists (select 1 from public.vehicle_members m where m.vehicle_id = v.id);
end; $$;

-- Permessi: solo utenti autenticati possono chiamare le funzioni
revoke all on function public.join_vehicle_by_code(text) from public, anon;
revoke all on function public.set_my_membership(uuid, boolean) from public, anon;
revoke all on function public.purge_expired_vehicles() from public, anon;
revoke all on function public.purge_stale_data() from public, anon, authenticated;
revoke all on function public.delete_my_account() from public, anon;
revoke all on function public.aal_ok() from public, anon;
revoke all on function public.is_active_member(uuid) from public, anon;
revoke all on function public.shares_vehicle_with(uuid) from public, anon;
grant execute on function public.join_vehicle_by_code(text) to authenticated;
grant execute on function public.set_my_membership(uuid, boolean) to authenticated;
grant execute on function public.purge_expired_vehicles() to authenticated;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.aal_ok() to authenticated;
grant execute on function public.is_active_member(uuid) to authenticated;
grant execute on function public.shares_vehicle_with(uuid) to authenticated;

-- Nessun accesso per utenti non loggati
revoke all on all tables in schema public from anon;
revoke all on public.join_failures from authenticated;

-- ---------- PULIZIA AUTOMATICA ----------
-- Ogni notte alle 03:17 UTC, anche se nessuno apre l'app. Rieseguire il file aggiorna lo stesso job.
create extension if not exists pg_cron;
select cron.schedule('fuelshare-purge', '17 3 * * *', 'select public.purge_stale_data()');
