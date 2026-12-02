// Carga en Neon y vectores, contra un Postgres de verdad (PGlite) que responde como la API HTTP de Neon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { vector } from '@electric-sql/pglite-pgvector';
import { crearNeon, conexionNeon, partirSQL } from '../herramientas/neon.mjs';
import { cargar, partirLargos } from '../carga/cargar.mjs';
import { vectores, textoParaVector } from '../carga/vectores.mjs';
import { comoTexto } from './pg-sincrono.mjs';
import { OBRAS, vectorFalso } from './corpus.mjs';

const silencio = () => {};

/** Un «Neon» de prueba: PGlite detrás de la misma API HTTP (valores en texto). */
async function neonDePrueba() {
  const db = await PGlite.create({ extensions: { unaccent, vector } });
  const pedidas = [];
  const pedir = async (url, opciones) => {
    pedidas.push({ url, cabeceras: opciones.headers });
    const { query, params } = JSON.parse(opciones.body);
    try {
      const r = await db.query(query, params);
      const tipos = Object.fromEntries((r.fields || []).map(c => [c.name, c.dataTypeID]));
      const rows = (r.rows || []).map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, comoTexto(v, tipos[k])])));
      return { status: 200, text: async () => JSON.stringify({ rows }) };
    } catch (e) {
      return { status: 400, text: async () => JSON.stringify({ message: e.message }) };
    }
  };
  return { db, pedidas, neon: crearNeon('postgresql://yo:x@ep-prueba-1-pooler.eu.aws.neon.tech/neondb?sslmode=require', pedir) };
}

function carpetaConObras(obras) {
  const dir = mkdtempSync(join(tmpdir(), 'aug-obras-'));
  mkdirSync(dir, { recursive: true });
  obras.forEach(o => writeFileSync(join(dir, o.slug + '.json'), JSON.stringify({
    ...o, parrafos: o.parrafos.map((p, i) => ({ ...p, orden: i + 1, url: o.url }))
  })));
  return dir;
}

test('cadena de conexión → endpoint HTTP sin «-pooler»; SQL partido respetando $$', () => {
  const c = conexionNeon('postgresql://u:p@ep-a-b-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require');
  assert.equal(c.endpoint, 'https://ep-a-b.eu-central-1.aws.neon.tech/sql');
  assert.ok(!c.cadena.includes('-pooler'));
  assert.throws(() => conexionNeon('hola'), /no parece/);
  const s = partirSQL("create table a(x text); -- comentario; con punto y coma\ndo $$ begin perform 1; end $$; insert into a values ('a;b');");
  assert.equal(s.length, 3);
  assert.match(s[1], /^do \$\$ begin perform 1; end \$\$$/);
});

test('párrafos largos se parten por frases y se renumeran', () => {
  const largo = 'Primera frase con bastante texto. '.repeat(100).trim();
  const r = partirLargos([{ orden: 1, seccion: 'A', texto: 'Corto.' }, { orden: 2, seccion: 'B', numero: '7', texto: largo }], 500);
  assert.ok(r.length > 3);
  assert.ok(r.every(p => p.texto.length <= 500));
  assert.deepEqual(r.map(p => p.orden), r.map((_, i) => i + 1));
  assert.ok(r.slice(1).every(p => p.seccion === 'B' && p.numero === '7'));
  assert.equal(r.slice(1).map(p => p.texto).join(' '), largo);
});

test('cargar: crea el esquema, sube las obras, salta las que no cambian y recarga las que sí', async () => {
  const { db, neon, pedidas } = await neonDePrueba();
  const dir = carpetaConObras(OBRAS);

  const c1 = await cargar({ neon, carpeta: dir, log: silencio });
  assert.equal(c1.nueva, 3);
  assert.equal(pedidas[0].url, 'https://ep-prueba-1.eu.aws.neon.tech/sql');
  assert.equal((await db.query('select count(*)::int as n from parrafos')).rows[0].n, 12);
  const o = (await db.query("select titulo, categoria, tomo, parrafos, huella from obras where slug = 'cdd'")).rows[0];
  assert.equal(o.parrafos, 5);
  assert.ok(o.huella);

  const c2 = await cargar({ neon, carpeta: dir, log: silencio });
  assert.equal(c2.igual, 3);

  const cambiada = OBRAS.map(x => x.slug === 'confessioni' ? { ...x, parrafos: x.parrafos.concat([{ seccion: 'Libro XIII', texto: 'Párrafo nuevo añadido.' }]) } : x);
  const c3 = await cargar({ neon, carpeta: carpetaConObras(cambiada), log: silencio });
  assert.equal(c3.actualizada, 1);
  assert.equal(c3.igual, 2);
  assert.equal((await db.query("select count(*)::int as n from parrafos p join obras o on o.id = p.obra_id where o.slug = 'confessioni'")).rows[0].n, 4);

  // La búsqueda en español funciona sobre lo cargado (sin tildes, con raíces): «sacerdotes» encuentra
  // «sacerdote» y «Sacerdote», pero no «sacerdotal» ni «sacerdocio» (por eso cada entrada lleva sus términos).
  const r = await db.query("select count(*)::int as n from parrafos where tsv @@ websearch_to_tsquery('aug_es', 'sacerdotes')");
  assert.equal(r.rows[0].n, 2);
  const r2 = await db.query("select count(*)::int as n from parrafos where tsv @@ websearch_to_tsquery('aug_es', 'sacerdotes or sacerdotal or sacerdocio')");
  assert.equal(r2.rows[0].n, 4);
});

test('recargar con secciones corregidas conserva los vectores de los párrafos que no cambian', async () => {
  const { db, neon } = await neonDePrueba();
  await cargar({ neon, carpeta: carpetaConObras(OBRAS), log: silencio });
  await db.query("update parrafos set embedding = ('[' || array_to_string(array_fill(0.5::float4, array[768]), ',') || ']')::halfvec");

  // Solo cambian la categoría (no recarga nada) y las secciones de una obra (recarga, pero conserva vectores).
  const cambiada = OBRAS.map(x => x.slug === 'cdd'
    ? { ...x, categoria: 'Apologéticas', parrafos: x.parrafos.map(p => ({ ...p, seccion: 'LIBRO ' + p.seccion })).concat([{ seccion: 'Nuevo', texto: 'Un párrafo que antes no estaba.' }]) }
    : { ...x, categoria: 'Otra' });
  const mensajes = [];
  const c = await cargar({ neon, carpeta: carpetaConObras(cambiada), log: m => mensajes.push(m) });
  assert.equal(c.actualizada, 1);
  assert.equal(c.igual, 2);
  assert.ok(mensajes.some(m => /5 vectores conservados/.test(m)));
  const r = (await db.query("select count(*)::int as total, count(embedding)::int as con, min(p.orden)::int as mi, max(p.orden)::int as ma, min(p.seccion) as s from parrafos p join obras o on o.id = p.obra_id where o.slug = 'cdd'")).rows[0];
  assert.deepEqual([r.total, r.con, r.mi, r.ma], [6, 5, 1, 6]);
  assert.match(r.s, /^LIBRO /);
  assert.equal((await db.query("select categoria from obras where slug = 'confessioni'")).rows[0].categoria, 'Otra');
  assert.equal((await db.query('select count(*)::int as n from parrafos where embedding is null')).rows[0].n, 1);
});

test('vectores: rellena los que faltan, espera ante el límite por minuto y para si se acaba la cuota del día', async () => {
  const { db, neon } = await neonDePrueba();
  await cargar({ neon, carpeta: carpetaConObras(OBRAS), log: silencio });

  let llamadas = 0;
  let falloMinuto = true;
  const pedir = async (url, opciones) => {
    llamadas++;
    if (falloMinuto) { falloMinuto = false; return { status: 429, text: async () => '{"error":"PerMinute quota"}' }; }
    const cuerpo = JSON.parse(opciones.body);
    assert.equal(cuerpo.requests[0].outputDimensionality, 768);
    assert.match(cuerpo.requests[0].content.parts[0].text, /^title: .+ \| text: /);
    return { status: 200, text: async () => JSON.stringify({ embeddings: cuerpo.requests.map(r => ({ values: vectorFalso(r.content.parts[0].text) })) }) };
  };

  // Sin esperar de verdad 30 s: se acelera el reloj de las pausas.
  const original = globalThis.setTimeout;
  globalThis.setTimeout = (f) => original(f, 0);
  try {
    const hechos = await vectores({ neon, clave: 'k', lote: 5, pausa: 0, pedir, log: silencio });
    assert.equal(hechos, 12);
  } finally { globalThis.setTimeout = original; }
  assert.equal((await db.query('select count(*)::int as n from parrafos where embedding is null')).rows[0].n, 0);
  assert.equal(llamadas, 4, '1 fallo + 3 lotes');

  // El vector guardado es el del texto (normalizado): el más parecido a «sacerdocio de Cristo» habla de sacerdocio.
  const q = vectorFalso('task: search result | query: sacerdocio de Cristo Melquisedec');
  const top = (await db.query('select texto from parrafos order by embedding <=> $1::halfvec limit 1', ['[' + q.join(',') + ']'])).rows[0].texto;
  assert.match(top, /Melquisedec/);

  // Cuota diaria: para sin error y lo dice.
  await db.query('update parrafos set embedding = null where id <= 2');
  const mensajes = [];
  const hechos = await vectores({ neon, clave: 'k', pausa: 0, pedir: async () => ({ status: 429, text: async () => 'Quota exceeded: GenerateRequestsPerDay' }), log: m => mensajes.push(m) });
  assert.equal(hechos, 0);
  assert.ok(mensajes.some(m => /mañana/.test(m)));
});

test('texto que se manda a Gemini para cada párrafo', () => {
  assert.equal(textoParaVector({ titulo: 'Sermones', seccion: 'Sermón 1 | A', texto: 'Hola' }), 'title: Sermones · Sermón 1 / A | text: Hola');
  assert.equal(textoParaVector({ titulo: '', seccion: '', texto: 'x' }), 'title: none | text: x');
});
