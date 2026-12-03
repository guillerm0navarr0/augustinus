// Carga los .gs de un proyecto en un entorno que imita Apps Script (solo lo necesario para las pruebas).
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createHash, randomUUID } from 'node:crypto';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

function cacheFalsa() {
  const datos = new Map();
  return {
    datos,
    get: k => (datos.has(k) ? datos.get(k) : null),
    put(k, v) { if (String(v).length > 100000) throw new Error('Argument too large'); datos.set(k, String(v)); },
    putAll(o) { Object.entries(o).forEach(([k, v]) => this.put(k, v)); },
    getAll: ks => Object.fromEntries(ks.filter(k => datos.has(k)).map(k => [k, datos.get(k)])),
    remove: k => datos.delete(k)
  };
}

function hojaFalsa(nombre) {
  const filas = [];
  return {
    nombre, filas,
    getLastRow: () => filas.length,
    getLastColumn: () => filas.reduce((m, f) => Math.max(m, f ? f.length : 0), 0),
    appendRow(f) { filas.push(f.slice()); },
    setFrozenRows() {},
    clear() { filas.length = 0; },
    autoResizeColumns() {},
    deleteRows(desde, n) { filas.splice(desde - 1, n); },
    getRange(fila, col, nf = 1, nc = 1) {
      const rango = {
        setFontWeight() { return rango; },
        setValues(v) {
          v.forEach((f, i) => {
            const destino = filas[fila - 1 + i] || (filas[fila - 1 + i] = []);
            f.forEach((x, j) => { destino[col - 1 + j] = x; });
          });
          return rango;
        },
        getValue: () => ((filas[fila - 1] || [])[col - 1] ?? ''),
        setValue(x) { (filas[fila - 1] || (filas[fila - 1] = []))[col - 1] = x; },
        getValues: () => filas.slice(fila - 1, fila - 1 + nf).map(f => Array.from({ length: nc }, (_, j) => (f[col - 1 + j] ?? '')))
      };
      return rango;
    }
  };
}

export function respuesta(codigo, cuerpo) {
  return { getResponseCode: () => codigo, getContentText: () => (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)) };
}

/** proyecto: carpeta del código ('app'). responder(peticion) → respuesta(...) para UrlFetchApp. */
export function cargarProyecto(proyecto = 'app', { propiedades = {}, responder = () => respuesta(200, { rows: [] }), propietario = false } = {}) {
  const props = { NEON_URL: 'postgresql://yo:secreto@ep-prueba-123-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require', GEMINI_API_KEY: 'clave-gemini', ...propiedades };
  const cache = cacheFalsa();
  const hojas = new Map();
  const libro = {
    getId: () => 'hoja1',
    getName: () => 'Augustinus',
    getUrl: () => 'https://docs.google.com/spreadsheets/d/hoja1',
    getSheetByName: n => hojas.get(n) || null,
    insertSheet: n => { const h = hojaFalsa(n); hojas.set(n, h); return h; }
  };
  const llamadas = { fetchAll: [], fetch: [], escriturasHoja: 0, correos: [] };

  const ctx = {
    console: { log() {}, error() {}, warn() {} },
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null),
      getProperties: () => ({ ...props }),
      setProperty: (k, v) => { props[k] = v; },
      setProperties: o => { Object.assign(props, o); },
      deleteProperty: k => { delete props[k]; }
    }) },
    CacheService: { getScriptCache: () => cache },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock() {}, releaseLock() {} }) },
    Utilities: {
      sleep() {},
      getUuid: () => randomUUID(),
      formatDate: d => new Date(d).toISOString().slice(0, 13).replace(/\D/g, ''),
      DigestAlgorithm: { MD5: 'md5' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, txt) => [...createHash('md5').update(String(txt)).digest()],
      base64EncodeWebSafe: b => Buffer.from(typeof b === 'string' ? b : b.map(x => x & 255)).toString('base64url')
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => libro, openById: () => libro },
    MailApp: { getRemainingDailyQuota: () => 100, sendEmail: o => { llamadas.correos.push(o); } },
    Session: { getActiveUser: () => ({ getEmail: () => (ctx.__propietario ? 'yo@x' : '') }), getEffectiveUser: () => ({ getEmail: () => 'yo@x' }), getScriptTimeZone: () => 'Europe/Madrid' },
    ScriptApp: {
      getProjectTriggers: () => ctx.__disparadores.map(d => ({ getHandlerFunction: () => d.funcion, getUniqueId: () => d.id })),
      newTrigger: funcion => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => { ctx.__disparadores.push({ funcion, id: 'd' + ctx.__disparadores.length }); } }) }) }),
      deleteTrigger: t => { ctx.__disparadores = ctx.__disparadores.filter(d => d.id !== t.getUniqueId()); }
    },
    HtmlService: {},
    UrlFetchApp: {
      fetchAll(ps) { llamadas.fetchAll.push(ps); return ps.map(responder); },
      fetch(url, o) { llamadas.fetch.push({ url, ...o }); return responder({ url, ...o }); }
    }
  };
  ctx.__propietario = propietario;
  ctx.__disparadores = [];
  vm.createContext(ctx);

  const src = join(RAIZ, proyecto, 'src');
  readdirSync(src).filter(n => /\.(gs|js)$/.test(n)).sort((a, b) => a.localeCompare(b))
    .forEach(n => vm.runInContext(readFileSync(join(src, n), 'utf8'), ctx, { filename: n }));

  const hojaEscrita = (nombre) => hojas.get(nombre);
  return { ctx, cache, hojas, hojaEscrita, llamadas, props, evaluar: codigo => vm.runInContext(codigo, ctx) };
}
