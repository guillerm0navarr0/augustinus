-- ============================================================
-- AUGUSTINUS · estudios a fondo (la web también la crea sola la primera vez)
-- ============================================================
create table if not exists estudios (
  clave text primary key references conceptos(clave) on delete cascade,
  estado text not null default 'pendiente',   -- pendiente | trabajando | hecho | error
  publicado jsonb,                            -- lo que leen todos
  borrador jsonb,                             -- el que se está preparando (paso a paso)
  error text, intentos int not null default 0,
  pedido timestamptz not null default now(), hecho timestamptz
);
insert into version_esquema (version) values (3) on conflict do nothing;
