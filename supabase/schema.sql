-- SK Prospection : schéma de la base (Supabase → SQL Editor → New query → coller tout → Run).
-- Peut être relancé sans risque (ne supprime rien).
-- Seules les fonctions Netlify (clé service_role) lisent et écrivent : la sécurité par ligne (RLS) est activée
-- sans aucune règle, donc la clé publique du site ne donne accès à rien.

create extension if not exists pgcrypto;

-- Prospects : colonnes de recherche + le reste de la fiche en JSON.
create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  siren text,
  statut text not null default 'a_valider',
  secteur text,
  canal text,
  score int,
  email text,
  site_domain text,
  date_envoi timestamptz,
  linkedin_statut text,
  a_repondu boolean not null default false,
  data jsonb not null default '{}'::jsonb,
  audit jsonb,
  historique jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists prospects_siren_key on public.prospects (siren) where siren is not null;
create index if not exists prospects_statut_idx on public.prospects (statut);
create index if not exists prospects_email_idx on public.prospects (lower(email));
create index if not exists prospects_site_domain_idx on public.prospects (site_domain);

-- Réglages, état de l'autopilote et de la chasse.
create table if not exists public.kv (
  key text primary key,
  value jsonb,
  updated_at timestamptz not null default now()
);

-- Liste d'opposition (RGPD) : adresses, domaines, numéros.
create table if not exists public.opposition (
  value text primary key,
  created_at timestamptz not null default now()
);

-- Corrections faites en relecture : exemples pour l'IA.
create table if not exists public.corrections (
  id bigserial primary key,
  groupe text,
  avant text,
  apres text,
  raisons jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.journal (
  id bigserial primary key,
  msg text not null,
  level text not null default 'info',
  agent text,
  created_at timestamptz not null default now()
);
-- Ajouté pour l'onglet Bureau (bases créées avant).
alter table public.journal add column if not exists agent text;
create index if not exists journal_agent_idx on public.journal (id desc) where agent is not null;

-- Compteurs d'envoi par jour et par canal (plafonds, montée en charge).
create table if not exists public.envois (
  jour date not null,
  canal text not null,
  n int not null default 0,
  primary key (jour, canal)
);

-- File de travail (entreprises à analyser pendant une chasse).
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  payload jsonb,
  status text not null default 'pending',
  priority int not null default 0,
  attempts int not null default 0,
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists jobs_pending_idx on public.jobs (status, priority desc, created_at);

-- Verrous à durée limitée (un seul envoi, une seule lecture de boîte à la fois).
create table if not exists public.locks (
  name text primary key,
  expires_at timestamptz not null
);

alter table public.prospects enable row level security;
alter table public.kv enable row level security;
alter table public.opposition enable row level security;
alter table public.corrections enable row level security;
alter table public.journal enable row level security;
alter table public.envois enable row level security;
alter table public.jobs enable row level security;
alter table public.locks enable row level security;

-- Prend la prochaine tâche (une seule fonction à la fois la reçoit).
create or replace function public.claim_job() returns setof public.jobs
language plpgsql as $$
declare j public.jobs;
begin
  select * into j from public.jobs
   where status = 'pending'
      or (status = 'running' and started_at < now() - interval '10 minutes' and attempts < 3)
   order by priority desc, created_at
   limit 1
   for update skip locked;
  if not found then return; end if;
  update public.jobs set status = 'running', started_at = now(), attempts = attempts + 1 where id = j.id returning * into j;
  return next j;
end $$;

create or replace function public.try_lock(p_name text, p_ttl int) returns boolean
language plpgsql as $$
begin
  insert into public.locks (name, expires_at) values (p_name, now() + make_interval(secs => p_ttl))
  on conflict (name) do update set expires_at = excluded.expires_at where public.locks.expires_at < now();
  return found;
end $$;

create or replace function public.inc_envoi(p_jour date, p_canal text) returns void
language sql as $$
  insert into public.envois (jour, canal, n) values (p_jour, p_canal, 1)
  on conflict (jour, canal) do update set n = public.envois.n + 1;
$$;

-- Compteurs de l'accueil. Relances dues : J+4 puis J+10 (mêmes délais que server/rules.js).
create or replace function public.prospect_stats() returns json
language sql stable as $$
  select json_build_object(
    'total', count(*),
    'aValider', count(*) filter (where statut = 'a_valider'),
    'aAppeler', count(*) filter (where statut = 'a_appeler'),
    'approuves', count(*) filter (where statut = 'approuve'),
    'envoyes', count(*) filter (where date_envoi is not null),
    'repondus', count(*) filter (where a_repondu),
    'rdv', count(*) filter (where statut in ('rdv', 'devis', 'signe')),
    'signes', count(*) filter (where statut = 'signe'),
    'relancesDues', count(*) filter (where statut in ('envoye', 'relance') and not a_repondu and date_envoi is not null and (
      (jsonb_array_length(coalesce(data->'relances', '[]'::jsonb)) = 0 and date_envoi <= now() - interval '4 days')
      or (jsonb_array_length(coalesce(data->'relances', '[]'::jsonb)) = 1 and date_envoi <= now() - interval '10 days'
        and coalesce((data->'relances'->-1->>'date')::timestamptz, '-infinity') <= now() - interval '6 days'))),
    'erreurs', count(*) filter (where statut = 'erreur'),
    'linkedinAInviter', count(*) filter (where linkedin_statut = 'a_inviter' and statut not in ('stop', 'refuse', 'signe', 'erreur')),
    'linkedinConnectes', count(*) filter (where linkedin_statut = 'connecte'),
    'linkedinInvitesAujourdhui', count(*) filter (where (data->>'linkedin_invite_at') like to_char(now() at time zone 'utc', 'YYYY-MM-DD') || '%')
  ) from public.prospects;
$$;

-- ---------- Gestion : clients, devis, contrats, factures ----------
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid,
  nom text not null,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Un document = un devis, un contrat ou une facture. token : lien privé envoyé au client (signature, consultation).
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('devis', 'contrat', 'facture')),
  numero text unique,
  statut text not null,
  client_id uuid references public.clients(id) on delete restrict,
  devis_id uuid,
  token text unique,
  montant numeric(12, 2),
  date_doc date,
  echeance date,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists documents_type_idx on public.documents (type, created_at desc);

-- Numérotation continue, sans trou (obligatoire pour les factures) : un compteur par type et par année.
create table if not exists public.compteurs (
  cle text primary key,
  valeur int not null default 0
);
create or replace function public.next_numero(p_cle text) returns int
language sql as $$
  insert into public.compteurs (cle, valeur) values (p_cle, 1)
  on conflict (cle) do update set valeur = public.compteurs.valeur + 1
  returning valeur;
$$;

-- Coût de l'IA : une ligne par jour (UTC), tâche et modèle ; montants en micro-dollars. Ajouts atomiques.
create table if not exists public.ia_couts (
  jour date not null,
  tache text not null,
  modele text not null,
  appels int not null default 0,
  entree bigint not null default 0,
  sortie bigint not null default 0,
  cache bigint not null default 0,
  recherches int not null default 0,
  micro_usd bigint not null default 0,
  essais int not null default 0,
  succes int not null default 0,
  primary key (jour, tache, modele)
);
create or replace function public.add_cout_ia(p_jour date, p_tache text, p_modele text, p_appels int, p_entree bigint, p_sortie bigint, p_cache bigint, p_recherches int, p_micro_usd bigint, p_essais int, p_succes int) returns void
language sql as $$
  insert into public.ia_couts as c (jour, tache, modele, appels, entree, sortie, cache, recherches, micro_usd, essais, succes)
  values (p_jour, p_tache, p_modele, p_appels, p_entree, p_sortie, p_cache, p_recherches, p_micro_usd, p_essais, p_succes)
  on conflict (jour, tache, modele) do update set
    appels = c.appels + excluded.appels, entree = c.entree + excluded.entree, sortie = c.sortie + excluded.sortie,
    cache = c.cache + excluded.cache, recherches = c.recherches + excluded.recherches, micro_usd = c.micro_usd + excluded.micro_usd,
    essais = c.essais + excluded.essais, succes = c.succes + excluded.succes;
$$;

alter table public.clients enable row level security;
alter table public.documents enable row level security;
alter table public.compteurs enable row level security;
alter table public.ia_couts enable row level security;

-- Droits : rien pour les visiteurs (anon, authenticated), tout pour la clé serveur (service_role).
revoke all on all tables in schema public from anon, authenticated;
revoke execute on function public.claim_job(), public.try_lock(text, int), public.inc_envoi(date, text), public.prospect_stats(), public.next_numero(text), public.add_cout_ia(date, text, text, int, bigint, bigint, bigint, int, bigint, int, int) from public, anon, authenticated;
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on function public.claim_job(), public.try_lock(text, int), public.inc_envoi(date, text), public.prospect_stats(), public.next_numero(text), public.add_cout_ia(date, text, text, int, bigint, bigint, bigint, int, bigint, int, int) to service_role;
