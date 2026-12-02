// Postgres de verdad (PGlite + pgvector + unaccent) para las pruebas, con una API SÍNCRONA:
// Apps Script hace UrlFetchApp.fetch de forma síncrona, así que la base de datos corre en un hilo
// aparte y el hilo principal espera la respuesta con Atomics.wait.
// También imita la respuesta HTTP de Neon: los valores llegan como TEXTO (números y jsonb incluidos).
import { Worker, MessageChannel, receiveMessageOnPort, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

const AQUI = dirname(fileURLToPath(import.meta.url));

/** Como lo devuelve Neon por HTTP: todo en texto, como lo escribe Postgres. */
export function comoTexto(v, tipo) {
  if (v === null || v === undefined) return null;
  if (tipo === 114 || tipo === 3802) return JSON.stringify(v); // json / jsonb
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 't' : 'f';
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return '{' + v.map(x => (x === null ? 'NULL' : '"' + String(x).replace(/"/g, '\\"') + '"')).join(',') + '}';
  return JSON.stringify(v);
}

export function crearPostgres() {
  const { port1, port2 } = new MessageChannel();
  const senal = new Int32Array(new SharedArrayBuffer(4));
  const hilo = new Worker(fileURLToPath(import.meta.url), { workerData: { puerto: port2, senal }, transferList: [port2] });
  hilo.unref();

  function enviar(mensaje) {
    Atomics.store(senal, 0, 0);
    hilo.postMessage(mensaje);
    const r = Atomics.wait(senal, 0, 0, 60000);
    if (r === 'timed-out') throw new Error('PGlite no responde');
    const m = receiveMessageOnPort(port1);
    if (!m) throw new Error('Sin respuesta de PGlite');
    if (m.message.error) { const e = new Error(m.message.error); e.pg = true; throw e; }
    return m.message.filas;
  }

  return {
    /** Ejecuta y devuelve filas con los valores ya como TEXTO (igual que Neon). */
    consulta: (sql, params = []) => enviar({ sql, params }),
    /** Un bloque de SQL con varias sentencias (sin parámetros). */
    ejecutar: sql => enviar({ exec: sql }),
    /** Respuesta de UrlFetchApp para una petición a https://…/sql (como la de Neon). */
    responderNeon(peticion) {
      const { query, params } = JSON.parse(peticion.payload);
      try {
        const filas = enviar({ sql: query, params });
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ command: 'SELECT', rowCount: filas.length, rows: filas }) };
      } catch (e) {
        return { getResponseCode: () => 400, getContentText: () => JSON.stringify({ message: e.message, code: '42000' }) };
      }
    },
    cerrar: () => hilo.terminate()
  };
}

export const ESQUEMA = readFileSync(join(AQUI, '..', 'sql', '001_esquema.sql'), 'utf8');

// ---------------------------------------------------------------- hilo de la base de datos
if (!isMainThread && workerData && workerData.puerto) {
  const { PGlite } = await import('@electric-sql/pglite');
  const { unaccent } = await import('@electric-sql/pglite/contrib/unaccent');
  const { vector } = await import('@electric-sql/pglite-pgvector');
  const db = await PGlite.create({ extensions: { unaccent, vector } });
  const { puerto, senal } = workerData;

  parentPort.on('message', async m => {
    let salida;
    try {
      if (m.exec) { await db.exec(m.exec); salida = { filas: [] }; }
      else {
        const r = await db.query(m.sql, m.params || []);
        const tipos = Object.fromEntries((r.fields || []).map(c => [c.name, c.dataTypeID]));
        salida = { filas: (r.rows || []).map(f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, comoTexto(v, tipos[k])]))) };
      }
    } catch (e) {
      salida = { error: e.message };
    }
    puerto.postMessage(salida);
    Atomics.store(senal, 0, 1);
    Atomics.notify(senal, 0);
  });
}
