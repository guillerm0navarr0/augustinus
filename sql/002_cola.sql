-- ============================================================
-- AUGUSTINUS · cola de fichas en lote (Panel › Diccionario completo)
-- La web también la crea sola la primera vez; esto es para instalaciones nuevas (npm run esquema).
-- ============================================================
create table if not exists cola_fichas (
  clave text primary key, consulta text not null, tipo text not null default 'nueva',
  estado text not null default 'pendiente', intentos int not null default 0, error text,
  creada timestamptz not null default now(), hecha timestamptz
);
alter table fichas add column if not exists vectores boolean not null default false;
insert into version_esquema (version) values (2) on conflict do nothing;
