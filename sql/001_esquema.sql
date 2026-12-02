-- ============================================================
-- AUGUSTINUS · esquema de la base de datos (Neon, Postgres)
-- Se aplica solo con: npm run esquema   (o al hacer npm run cargar la primera vez)
-- Se puede repetir sin miedo: no borra nada.
-- ============================================================

create extension if not exists vector;     -- búsqueda por significado (embeddings)
create extension if not exists unaccent;   -- buscar «corazon» encuentra «corazón»

-- Español sin tildes: «sacerdote», «sacerdotes» y «SACERDOTE» se buscan igual.
do $$
begin
  if not exists (select 1 from pg_ts_config where cfgname = 'aug_es') then
    create text search configuration aug_es (copy = pg_catalog.spanish);
    alter text search configuration aug_es
      alter mapping for hword, hword_part, word with unaccent, spanish_stem;
  end if;
end $$;

-- ------------------------------------------------------------
-- Obras y párrafos (los carga npm run cargar desde datos/obras/)
-- ------------------------------------------------------------
create table if not exists obras (
  id          serial primary key,
  slug        text not null unique,          -- carpeta en augustinus.it (confessioni, cdd…)
  titulo      text not null,
  categoria   text,
  tomo        text,                          -- tomo de la BAC
  url         text,
  orden       int,                           -- orden en el índice de la web
  parrafos    int not null default 0,
  caracteres  int not null default 0,
  huella      text,                          -- si no cambia, no se recarga
  cargada     timestamptz default now()
);

create table if not exists parrafos (
  id         bigserial primary key,
  obra_id    int not null references obras(id) on delete cascade,
  orden      int not null,                   -- posición dentro de la obra (1, 2, 3…)
  seccion    text,                           -- «Libro X · Capítulo 6 · …»
  numero     text,                           -- número de párrafo de la edición, si lo hay
  texto      text not null,
  url        text,
  tsv        tsvector generated always as (to_tsvector('aug_es'::regconfig, texto)) stored,
  embedding  halfvec(768),                   -- lo rellena npm run vectores (media precisión: la mitad de espacio)
  unique (obra_id, orden)
);

create index if not exists parrafos_tsv on parrafos using gin (tsv);
create index if not exists parrafos_sin_vector on parrafos (id) where embedding is null;
-- Sin índice HNSW a propósito: con unas decenas de miles de párrafos, la búsqueda exacta por
-- significado tarda menos de un segundo y ahorra ~100 MB del GB gratuito de Neon.

-- ------------------------------------------------------------
-- Diccionario
-- ------------------------------------------------------------
-- Un concepto («sacerdocio») con los términos que lo expresan en el texto (sacerdote, sacerdotal,
-- orden sacerdotal…). Lo prepara Gemini la primera vez que TÚ buscas la palabra.
create table if not exists conceptos (
  clave        text primary key,             -- normalizada: minúsculas, sin tildes
  nombre       text not null,                -- «Sacerdocio»
  descripcion  text,
  terminos     text[] not null default '{}', -- tal como se buscan en el texto
  alias        text[] not null default '{}', -- claves normalizadas que llevan a esta entrada
  latin        text[] not null default '{}',
  relacionados text[] not null default '{}',
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now()
);
create index if not exists conceptos_alias on conceptos using gin (alias);

-- La ficha: síntesis teológica + los párrafos en que se apoya (ids en el orden de las citas [n]).
create table if not exists fichas (
  clave      text primary key references conceptos(clave) on delete cascade,
  sintesis   jsonb not null,
  pasajes    bigint[] not null,
  modelo     text,
  creada     timestamptz not null default now(),
  consultas  int not null default 0,
  ultima     timestamptz
);

-- Lo que buscan los lectores y aún no tiene ficha: tú decides en el Panel si la generas.
create table if not exists pendientes (
  clave     text primary key,
  consulta  text not null,
  veces     int not null default 1,
  lectores  text[] not null default '{}',
  primera   timestamptz not null default now(),
  ultima    timestamptz not null default now()
);

-- Versión del esquema (por si hay migraciones más adelante).
create table if not exists version_esquema (version int primary key, aplicada timestamptz default now());
insert into version_esquema (version) values (1) on conflict do nothing;
