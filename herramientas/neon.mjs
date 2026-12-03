// Cliente mínimo de Neon por HTTPS (el mismo que usa la web en Apps Script): POST https://<host>/sql
// Sin dependencias: Node 20+ trae fetch.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Lee el archivo .env (NOMBRE=valor por línea). Las variables del sistema mandan. */
export function entorno(ruta = join(RAIZ, '.env')) {
  const valores = {};
  if (existsSync(ruta)) {
    for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
      const m = linea.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !linea.trim().startsWith('#')) valores[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  for (const k of Object.keys(process.env)) if (/^(NEON_URL|GEMINI_API_KEY|AUGUSTINUS_)/.test(k)) valores[k] = process.env[k];
  return valores;
}

/** Carpeta de los textos: --datos <carpeta>, o AUGUSTINUS_DATOS en .env, o datos/ dentro del proyecto. */
export function carpetaDatos(argv = process.argv.slice(2)) {
  const i = argv.indexOf('--datos');
  if (i !== -1 && argv[i + 1]) return argv[i + 1];
  const env = entorno();
  return env.AUGUSTINUS_DATOS || join(RAIZ, 'datos');
}

export function necesito(env, nombre, ayuda) {
  if (!env[nombre]) {
    console.error(`\n✖ Falta ${nombre} en el archivo .env (${ayuda}).\n  Copia .env.ejemplo como .env y rellénalo.\n`);
    process.exit(1);
  }
  return env[nombre];
}

/** postgresql://usuario:clave@ep-xxx-pooler.region.aws.neon.tech/neondb?sslmode=require → endpoint HTTP. */
export function conexionNeon(cadena) {
  const limpia = String(cadena || '').trim().replace(/^['"]|['"]$/g, '');
  let u;
  try { u = new URL(limpia.replace(/^postgres(ql)?:\/\//, 'https://')); }
  catch { throw new Error('NEON_URL no parece una cadena de conexión de Neon (postgresql://…).'); }
  if (!u.hostname || !u.username) throw new Error('NEON_URL no parece una cadena de conexión de Neon (postgresql://…).');
  // La API HTTP de Neon necesita el host directo (sin «-pooler»).
  const host = u.hostname.replace('-pooler.', '.');
  return { endpoint: `https://${host}/sql`, cadena: limpia.replace(u.hostname, host) };
}

/** Valor que llega de Neon: los jsonb y los números pueden venir como texto. */
export function valor(v) {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
    try { return JSON.parse(t); } catch { return v; }
  }
  return v;
}

export function crearNeon(cadena, pedir = fetch) {
  const { endpoint, cadena: conexion } = conexionNeon(cadena);

  async function sql(consulta, params = [], { intentos = 4 } = {}) {
    for (let intento = 1; ; intento++) {
      let r, cuerpo;
      try {
        r = await pedir(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Neon-Connection-String': conexion },
          body: JSON.stringify({ query: consulta, params: params.map(v => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : String(v))) })
        });
        cuerpo = await r.text();
      } catch (e) {
        if (intento >= intentos) throw new Error('Neon no responde (red): ' + e.message);
        await new Promise(res => setTimeout(res, 1500 * intento));
        continue;
      }
      if (r.status === 200) {
        const datos = JSON.parse(cuerpo || '{}');
        return (datos.rows || []).map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, valor(v)])));
      }
      // 5xx o «demasiadas conexiones» al despertar: se reintenta.
      if ((r.status >= 500 || r.status === 429) && intento < intentos) {
        await new Promise(res => setTimeout(res, 2000 * intento));
        continue;
      }
      let mensaje = cuerpo;
      try { mensaje = JSON.parse(cuerpo).message || cuerpo; } catch { /* texto */ }
      throw new Error(`Neon HTTP ${r.status}: ${String(mensaje).slice(0, 400)}`);
    }
  }
  return { sql, endpoint };
}

/** Parte un archivo .sql en sentencias (respeta $$ … $$, comillas y comentarios). */
export function partirSQL(texto) {
  const sentencias = [];
  let actual = '', i = 0, dolar = null, comilla = false;
  while (i < texto.length) {
    const c = texto[i], resto = texto.slice(i);
    if (!dolar && !comilla && resto.startsWith('--')) { const fin = texto.indexOf('\n', i); i = fin === -1 ? texto.length : fin; continue; }
    if (!comilla) {
      const m = resto.match(/^\$[A-Za-z_]*\$/);
      if (m) {
        if (!dolar) dolar = m[0]; else if (m[0] === dolar) dolar = null;
        actual += m[0]; i += m[0].length; continue;
      }
    }
    if (!dolar && c === "'") comilla = !comilla;
    if (!dolar && !comilla && c === ';') { if (actual.trim()) sentencias.push(actual.trim()); actual = ''; i++; continue; }
    actual += c; i++;
  }
  if (actual.trim()) sentencias.push(actual.trim());
  return sentencias;
}

export async function aplicarEsquema(neon, log = console.log) {
  const archivos = readdirSync(join(RAIZ, 'sql')).filter(n => /^\d+_.*\.sql$/.test(n) && !/revertir/.test(n)).sort();
  let n = 0;
  for (const archivo of archivos) {
    for (const s of partirSQL(readFileSync(join(RAIZ, 'sql', archivo), 'utf8'))) { await neon.sql(s); n++; }
  }
  log(`✔ Esquema aplicado (${archivos.join(', ')}: ${n} sentencias).`);
}
