#!/usr/bin/env node
// Calcula con Gemini los vectores (búsqueda por significado) de los párrafos que aún no los tienen.
// Se puede cortar y repetir cuando quieras: sigue donde lo dejó.
//   npm run vectores
//   npm run vectores -- --max 2000     solo 2000 párrafos en esta tanda
//   npm run vectores -- --pausa 1500   milisegundos entre lotes (por defecto 700)
//   npm run vectores -- --lote 100     párrafos por petición (máximo 100; por defecto 50)
//
// Clave: si existe GEMINI_API_KEY_VECTORES (una clave de un proyecto de Google Cloud CON facturación),
// se usa esa; si no, GEMINI_API_KEY. Así la clave gratuita de siempre sigue siendo gratuita para las
// fichas y los estudios, y los vectores (unos 13 millones de tokens, ~2–3 $ una sola vez) se pagan aparte.
// Con la clave de pago no hay límite diario: los 52.830 párrafos tardan unos 15–30 minutos.
import { fileURLToPath } from 'node:url';
import { entorno, necesito, crearNeon } from '../herramientas/neon.mjs';

export const DIMENSIONES = 768;
const API = 'https://generativelanguage.googleapis.com/v1beta/models/';

/** Lo que se envía a Gemini por cada párrafo (formato recomendado para documentos). */
export function textoParaVector(p) {
  const titulo = [p.titulo, p.seccion].filter(Boolean).join(' · ').replace(/\|/g, '/');
  return ('title: ' + (titulo || 'none') + ' | text: ' + p.texto).slice(0, 7000);
}

export function compactar(v) {
  const norma = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return '[' + v.map(x => (Math.round(x / norma * 1e5) / 1e5)).join(',') + ']';
}

export async function embeber(textos, { clave, modelo, pedir = fetch }) {
  const r = await pedir(API + modelo + ':batchEmbedContents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': clave },
    body: JSON.stringify({
      requests: textos.map(text => ({ model: 'models/' + modelo, content: { parts: [{ text }] }, outputDimensionality: DIMENSIONES }))
    })
  });
  const cuerpo = await r.text();
  if (r.status !== 200) {
    const e = new Error(`Gemini HTTP ${r.status}: ${cuerpo.slice(0, 300)}`);
    e.cuota = r.status === 429;
    e.diaria = r.status === 429 && /PerDay|per day|daily/i.test(cuerpo);
    throw e;
  }
  const vectores = (JSON.parse(cuerpo).embeddings || []).map(e => e.values);
  if (vectores.length !== textos.length || vectores.some(v => !v || v.length !== DIMENSIONES)) {
    throw new Error('Gemini devolvió vectores incompletos.');
  }
  return vectores;
}

export async function vectores({ neon, clave, modelo = 'gemini-embedding-2', max = Infinity, lote = 50, pausa = 700, pedir = fetch, log = console.log }) {
  const pendientes = Number((await neon.sql('select count(*) as n from parrafos where embedding is null'))[0].n);
  if (!pendientes) { log('✔ Todos los párrafos tienen ya su vector.'); return 0; }
  log(`▸ ${pendientes.toLocaleString('es-ES')} párrafos sin vector. Modelo: ${modelo}. (Ctrl+C para parar; se puede repetir.)`);

  const inicio = Date.now();
  let hechos = 0, esperas = 0;
  const objetivo = Math.min(max, pendientes);

  while (hechos < objetivo) {
    const filas = await neon.sql(
      `select p.id, o.titulo, p.seccion, p.texto from parrafos p join obras o on o.id = p.obra_id
       where p.embedding is null order by p.id limit $1`, [Math.min(lote, objetivo - hechos)]);
    if (!filas.length) break;

    let vs;
    try {
      vs = await embeber(filas.map(textoParaVector), { clave, modelo, pedir });
      esperas = 0;
    } catch (e) {
      if (e.diaria) {
        log(`\n⏸ Gemini dice que se ha acabado la cuota de hoy. Llevas ${hechos} en esta tanda. Vuelve a ejecutar npm run vectores mañana.`);
        break;
      }
      if (e.cuota && esperas < 6) {
        esperas++;
        log(`   … límite por minuto de Gemini: espero ${30 * esperas} s`);
        await new Promise(r => setTimeout(r, 30000 * esperas));
        continue;
      }
      throw e;
    }

    await neon.sql(
      `update parrafos p set embedding = x.e::halfvec
       from jsonb_to_recordset($1::jsonb) as x(id bigint, e text) where p.id = x.id`,
      [JSON.stringify(filas.map((f, i) => ({ id: Number(f.id), e: compactar(vs[i]) })))]);

    hechos += filas.length;
    const seg = (Date.now() - inicio) / 1000;
    const ritmo = hechos / Math.max(1, seg);
    const quedan = Math.max(0, objetivo - hechos);
    if (hechos % (lote * 10) === 0 || hechos >= objetivo) {
      log(`   ${hechos.toLocaleString('es-ES')}/${objetivo.toLocaleString('es-ES')} · ${Math.round(ritmo * 60)}/min · faltan ~${Math.ceil(quedan / Math.max(ritmo, 0.01) / 60)} min`);
    }
    if (pausa) await new Promise(r => setTimeout(r, pausa));
  }
  log(`✔ ${hechos.toLocaleString('es-ES')} vectores nuevos.`);
  return hechos;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const num = (k, d) => { const i = argv.indexOf(k); return i === -1 ? d : Number(argv[i + 1]) || d; };
  const env = entorno();
  vectores({
    neon: crearNeon(necesito(env, 'NEON_URL', 'cadena de conexión de tu proyecto de Neon')),
    clave: env.GEMINI_API_KEY_VECTORES || necesito(env, 'GEMINI_API_KEY', 'tu clave de Gemini, la misma de SAPIENTIA'),
    modelo: env.AUGUSTINUS_MODELO_EMBEDDING || 'gemini-embedding-2',
    max: num('--max', Infinity), pausa: num('--pausa', env.GEMINI_API_KEY_VECTORES ? 200 : 700),
    lote: Math.min(100, num('--lote', env.GEMINI_API_KEY_VECTORES ? 100 : 50))
  }).catch(e => { console.error('\n✖ ' + e.message + '\n'); process.exit(1); });
}
