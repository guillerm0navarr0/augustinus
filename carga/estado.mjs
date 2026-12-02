#!/usr/bin/env node
// Resumen de lo que hay en Neon: obras, párrafos, vectores, fichas y espacio usado.
import { entorno, necesito, crearNeon } from '../herramientas/neon.mjs';

const env = entorno();
const neon = crearNeon(necesito(env, 'NEON_URL', 'cadena de conexión de tu proyecto de Neon'));

try {
  const t = (await neon.sql(`select
      (select count(*) from obras) as obras,
      (select count(*) from parrafos) as parrafos,
      (select count(*) from parrafos where embedding is not null) as vectores,
      (select count(*) from fichas) as fichas,
      (select count(*) from pendientes) as pendientes,
      pg_size_pretty(pg_database_size(current_database())) as tam`))[0];
  const n = x => Number(x).toLocaleString('es-ES');
  console.log(`Obras: ${n(t.obras)} · párrafos: ${n(t.parrafos)} · con vector: ${n(t.vectores)} (${t.parrafos > 0 ? Math.round(t.vectores / t.parrafos * 100) : 0} %)`);
  console.log(`Fichas del diccionario: ${n(t.fichas)} · pendientes: ${n(t.pendientes)} · espacio: ${t.tam} de 1 GB`);
  const cats = await neon.sql(`select coalesce(categoria, '—') as c, count(*) as obras, sum(parrafos) as p from obras group by 1 order by 1`);
  cats.forEach(c => console.log(`  ${c.c}: ${n(c.obras)} obras, ${n(c.p)} párrafos`));
} catch (e) {
  if (/does not exist/.test(e.message)) console.log('La base de datos está vacía. Ejecuta: npm run cargar');
  else { console.error('✖ ' + e.message); process.exit(1); }
}
