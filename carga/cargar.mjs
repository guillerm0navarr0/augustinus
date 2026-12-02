#!/usr/bin/env node
// Sube a Neon las obras descargadas (datos/obras/*.json).
//   npm run cargar                     todas (las que no han cambiado se saltan)
//   npm run cargar -- --solo cdd,confessioni
//   npm run cargar -- --forzar         recarga aunque no hayan cambiado (se pierden sus vectores)
//   npm run cargar -- --datos "E:\Augustinus"   si descargaste en otra carpeta (o AUGUSTINUS_DATOS en .env)
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { RAIZ, entorno, necesito, crearNeon, aplicarEsquema, carpetaDatos } from '../herramientas/neon.mjs';

export const MAX_PARRAFO = 2500;   // los párrafos más largos se parten (mejor búsqueda y vectores)
const LOTE = 250;

/** Parte los párrafos muy largos por frases, conservando sección, número y dirección. */
export function partirLargos(parrafos, max = MAX_PARRAFO) {
  const salida = [];
  for (const p of parrafos) {
    if (p.texto.length <= max) { salida.push({ ...p }); continue; }
    const frases = p.texto.match(/[^.!?;:»]+[.!?;:»]+["”’)\]]*\s*|[^.!?;:»]+$/g) || [p.texto];
    let trozo = '';
    for (const f of frases) {
      if (trozo && (trozo + f).length > max) { salida.push({ ...p, texto: trozo.trim() }); trozo = ''; }
      if (f.length > max) {
        for (let i = 0; i < f.length; i += max) salida.push({ ...p, texto: f.slice(i, i + max).trim() });
      } else trozo += f;
    }
    if (trozo.trim()) salida.push({ ...p, texto: trozo.trim() });
  }
  return salida.map((p, i) => ({ ...p, orden: i + 1 }));
}

/** Huella del TEXTO de la obra (párrafos, secciones y números). Título, categoría y tomo se actualizan aparte. */
export function huella(obra) {
  return createHash('sha1').update(JSON.stringify((obra.parrafos || []).map(p => [p.seccion || '', p.numero || '', p.texto]))).digest('hex');
}

const TEMPORAL = 1000000; // al recargar, los párrafos nuevos entran con orden + 1.000.000 y luego se colocan

export async function cargarObra(neon, obra, { forzar = false } = {}) {
  const firma = huella(obra);
  const parrafos = partirLargos(obra.parrafos || []);
  if (!parrafos.length) return { estado: 'vacia', parrafos: 0 };

  // Los datos de la obra (título, categoría, tomo…) se actualizan siempre: no tocan el texto ni los vectores.
  const fila = (await neon.sql(
    `insert into obras (slug, titulo, categoria, tomo, url, orden)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (slug) do update set titulo = excluded.titulo, categoria = excluded.categoria, tomo = excluded.tomo,
       url = excluded.url, orden = excluded.orden
     returning id, huella, (xmax = 0) as nueva`,
    [obra.slug, obra.titulo, obra.categoria || null, obra.tomo || null, obra.url || null, obra.orden || null]))[0];
  const id = Number(fila.id);
  const nueva = fila.nueva === true || fila.nueva === 't';
  if (fila.huella === firma && !forzar) return { estado: 'igual', parrafos: 0 };

  // El texto cambió (p. ej. secciones mejor detectadas): se sube el nuevo, se le pasan los vectores
  // de los párrafos cuyo texto no ha cambiado y se borra el antiguo. Así no se recalculan.
  await neon.sql('delete from parrafos where obra_id = $1 and orden >= $2', [id, TEMPORAL]); // restos de un corte anterior

  for (let i = 0; i < parrafos.length; i += LOTE) {
    const lote = parrafos.slice(i, i + LOTE).map(p => ({
      orden: p.orden + TEMPORAL, seccion: p.seccion || null, numero: p.numero || null, texto: p.texto, url: p.url || null
    }));
    await neon.sql(
      `insert into parrafos (obra_id, orden, seccion, numero, texto, url)
       select $1, x.orden, x.seccion, x.numero, x.texto, x.url
       from jsonb_to_recordset($2::jsonb) as x(orden int, seccion text, numero text, texto text, url text)`,
      [id, JSON.stringify(lote)]);
  }

  const conservados = forzar ? [] : await neon.sql(
    `update parrafos n set embedding = v.embedding
     from (select distinct on (texto) texto, embedding from parrafos
           where obra_id = $1 and orden < $2 and embedding is not null) v
     where n.obra_id = $1 and n.orden >= $2 and n.texto = v.texto
     returning n.id`, [id, TEMPORAL]);
  await neon.sql('delete from parrafos where obra_id = $1 and orden < $2', [id, TEMPORAL]);
  await neon.sql('update parrafos set orden = orden - $2 where obra_id = $1 and orden >= $2', [id, TEMPORAL]);

  const caracteres = parrafos.reduce((s, p) => s + p.texto.length, 0);
  await neon.sql('update obras set parrafos = $2, caracteres = $3, huella = $4, cargada = now() where id = $1',
    [id, parrafos.length, caracteres, firma]);
  return { estado: nueva || !fila.huella ? 'nueva' : 'actualizada', parrafos: parrafos.length, vectores: conservados.length };
}

export async function cargar({ solo = null, forzar = false, neon, carpeta = join(RAIZ, 'datos', 'obras'), log = console.log }) {
  if (!existsSync(carpeta)) throw new Error('No encuentro ' + carpeta + '. Primero: npm run descargar (o indica --datos)');

  const existe = (await neon.sql("select to_regclass('public.parrafos') as t"))[0];
  if (!existe || !existe.t) await aplicarEsquema(neon, log);

  let archivos = readdirSync(carpeta).filter(n => n.endsWith('.json')).sort();
  if (solo) archivos = archivos.filter(n => solo.includes(n.replace(/\.json$/, '')));
  if (!archivos.length) throw new Error('No hay obras que cargar.');

  const cuenta = { nueva: 0, actualizada: 0, igual: 0, vacia: 0, parrafos: 0 };
  for (const [i, nombre] of archivos.entries()) {
    const obra = JSON.parse(readFileSync(join(carpeta, nombre), 'utf8'));
    const r = await cargarObra(neon, obra, { forzar });
    cuenta[r.estado]++;
    cuenta.parrafos += r.parrafos;
    const texto = { nueva: 'cargada', actualizada: 'actualizada', igual: 'sin cambios', vacia: 'SIN TEXTO (se salta)' }[r.estado];
    log(`${String(i + 1).padStart(3)}/${archivos.length} ${obra.titulo} — ${texto}${r.parrafos ? ' (' + r.parrafos + ' párrafos' +
      (r.vectores ? ', ' + r.vectores + ' vectores conservados' : '') + ')' : ''}`);
  }

  const t = (await neon.sql(`select pg_size_pretty(pg_database_size(current_database())) as tam,
    pg_database_size(current_database()) as bytes, (select count(*) from parrafos) as n,
    (select count(*) from parrafos where embedding is null) as sin_vector`))[0];
  log(`\n✔ ${cuenta.nueva} nuevas, ${cuenta.actualizada} actualizadas, ${cuenta.igual} sin cambios` +
    (cuenta.vacia ? `, ${cuenta.vacia} sin texto` : '') + '.');
  log(`  Base de datos: ${Number(t.n).toLocaleString('es-ES')} párrafos, ${t.tam} de 1 GB gratuito.`);
  if (Number(t.bytes) > 800e6) log('  ⚠ Te acercas al límite gratuito de Neon (1 GB por proyecto).');
  if (Number(t.sin_vector)) log(`  Faltan ${Number(t.sin_vector).toLocaleString('es-ES')} vectores. Siguiente paso: npm run vectores`);
  return cuenta;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--solo');
  const env = entorno();
  const neon = crearNeon(necesito(env, 'NEON_URL', 'cadena de conexión de tu proyecto de Neon'));
  cargar({ neon, carpeta: join(carpetaDatos(argv), 'obras'), forzar: argv.includes('--forzar'), solo: i !== -1 ? String(argv[i + 1] || '').split(',') : null })
    .catch(e => { console.error('\n✖ ' + e.message + '\n'); process.exit(1); });
}
