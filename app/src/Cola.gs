/**
 * ============================================================
 * AUGUSTINUS · DICCIONARIO EN LOTE (cola de fichas)
 * ============================================================
 *
 * 1. En el Panel, Gemini propone las entradas (o pegas tu lista) y las revisas.
 * 2. «Preparar todas» las pone en la cola y activa procesarCola cada 10 minutos.
 * 3. Cada vez prepara las que caben en ~4 minutos, con su propio tope diario
 *    (AUGUSTINUS_LOTE_DIA, 150 por defecto). Si Gemini corta por cuota, espera y sigue.
 * 4. Cuando la cola se vacía, el activador se quita solo (y Neon puede dormir).
 *
 * «Rehacer todas» vuelve a escribir cada ficha conservando su entrada y sus términos:
 * pensado para cuando estén todos los vectores (búsqueda por significado).
 */

const SQL_COLA_ = {
  ESQUEMA: [
    `create table if not exists cola_fichas (
       clave text primary key, consulta text not null, tipo text not null default 'nueva',
       estado text not null default 'pendiente', intentos int not null default 0, error text,
       creada timestamptz not null default now(), hecha timestamptz)`,
    `alter table fichas add column if not exists vectores boolean not null default false`,
    `create table if not exists estudios (
       clave text primary key references conceptos(clave) on delete cascade,
       estado text not null default 'pendiente', publicado jsonb, borrador jsonb, error text,
       intentos int not null default 0, pedido timestamptz not null default now(), hecho timestamptz)`
  ],

  // Nuevas: se saltan las que ya tienen ficha (por su clave o por un alias) y las que ya están en cola.
  ENCOLAR: `
    insert into cola_fichas (clave, consulta, tipo)
    select x.clave, x.consulta, 'nueva' from jsonb_to_recordset($1::jsonb) as x(clave text, consulta text)
    where not exists (select 1 from conceptos c join fichas f on f.clave = c.clave where c.clave = x.clave or x.clave = any(c.alias))
    on conflict (clave) do update set consulta = excluded.consulta, tipo = 'nueva', estado = 'pendiente',
      intentos = 0, error = null, creada = now()
    where cola_fichas.estado = 'error'
    returning jsonb_build_object('clave', clave) as j`,

  REHACER: `
    insert into cola_fichas (clave, consulta, tipo)
    select f.clave, c.nombre, 'rehacer' from fichas f join conceptos c on c.clave = f.clave
    where $1 = 'todas' or not f.vectores
    on conflict (clave) do update set consulta = excluded.consulta, tipo = 'rehacer', estado = 'pendiente',
      intentos = 0, error = null, creada = now()
    returning jsonb_build_object('clave', clave) as j`,

  SIGUIENTE: `select jsonb_build_object('clave', clave, 'consulta', consulta, 'tipo', tipo, 'intentos', intentos) as j
    from cola_fichas where estado = 'pendiente' order by creada, clave limit 1`,

  MARCAR: `
    update cola_fichas set estado = $2, intentos = intentos + $3::int, error = $4,
      hecha = case when $2 = 'hecha' then now() else hecha end,
      creada = case when $2 = 'pendiente' then now() else creada end
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  RESUMEN: `
    select jsonb_build_object(
      'pendientes', count(*) filter (where estado = 'pendiente'),
      'hechas', count(*) filter (where estado = 'hecha'),
      'errores', count(*) filter (where estado = 'error'),
      'rehacer', count(*) filter (where estado = 'pendiente' and tipo = 'rehacer'),
      'siguientes', coalesce((select jsonb_agg(consulta order by creada, clave) from
        (select consulta, creada, clave from cola_fichas where estado = 'pendiente' order by creada, clave limit 6) s), '[]'::jsonb),
      'lista_errores', coalesce((select jsonb_agg(jsonb_build_object('clave', clave, 'consulta', consulta, 'error', error) order by clave)
        from cola_fichas where estado = 'error'), '[]'::jsonb),
      'sin_vectores', (select count(*) from fichas where not vectores),
      'cobertura', (select jsonb_build_object('parrafos', count(*), 'sin', count(*) filter (where embedding is null)) from parrafos)) as j
    from cola_fichas`,

  VACIAR: `delete from cola_fichas where estado = 'pendiente' returning jsonb_build_object('clave', clave) as j`,
  REINTENTAR: `update cola_fichas set estado = 'pendiente', intentos = 0, error = null, creada = now()
    where estado = 'error' returning jsonb_build_object('clave', clave) as j`,
  LIMPIAR_HECHAS: `delete from cola_fichas where estado = 'hecha' returning jsonb_build_object('clave', clave) as j`
};

const ESQUEMA_COLA_ = '2'; // 2: estudios a fondo
const TIEMPO_LOTE_MS_ = 4 * 60 * 1000;


/** Crea la tabla de la cola y la columna «vectores» de las fichas (una sola vez). */
function asegurarCola_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('AUGUSTINUS_ESQUEMA_COLA') === ESQUEMA_COLA_) return;
  SQL_COLA_.ESQUEMA.forEach(s => sql_(s, []));
  props.setProperty('AUGUSTINUS_ESQUEMA_COLA', ESQUEMA_COLA_);
}


function instalarProcesador_() {
  const hay = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'procesarCola');
  if (!hay) ScriptApp.newTrigger('procesarCola').timeBased().everyMinutes(5).create();
  PropertiesService.getScriptProperties().deleteProperty('AUGUSTINUS_LOTE_ESPERA');
}


function quitarProcesador_() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'procesarCola')
    .forEach(t => ScriptApp.deleteTrigger(t));
}


/**
 * Lo ejecuta el activador cada 10 minutos (también puedes ejecutarla tú desde el editor).
 * Prepara fichas de la cola durante ~4 minutos.
 */
function procesarCola() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('AUGUSTINUS_LOTE_PAUSA') === 'si') return { estado: 'en pausa' };
  const espera = Number(props.getProperty('AUGUSTINUS_LOTE_ESPERA') || 0);
  if (Date.now() < espera) return { estado: 'esperando', hasta: espera };

  const bloqueo = LockService.getScriptLock();
  if (!bloqueo.tryLock(2000)) return { estado: 'ocupado' };

  const inicio = Date.now();
  const r = { hechas: 0, saltadas: 0, fallos: 0, estado: 'trabajando' };
  try {
    GEMINI_LOTE_ = true;
    asegurarCola_();

    r.estudios = 0;
    while (Date.now() - inicio < TIEMPO_LOTE_MS_) {
      // Primero, los estudios a fondo que hayas pedido (un paso cada vez: plan, un capítulo o el cierre).
      const est = sqlUno_(SQL_EST_.SIGUIENTE, []);
      if (est) {
        try {
          const paso = avanzarEstudio_(est.clave);
          if (paso === 'hecho') r.estudios++;
        } catch (e) {
          if (e.tope || e.cuotaDiaria) {
            props.setProperty('AUGUSTINUS_LOTE_ESPERA', String(Date.now() + 3 * 3600 * 1000));
            r.estado = e.tope ? 'tope diario' : 'cuota diaria de Gemini';
            break;
          }
          if (e.cuota) {
            props.setProperty('AUGUSTINUS_LOTE_ESPERA', String(Date.now() + 15 * 60 * 1000));
            r.estado = 'límite por minuto de Gemini';
            break;
          }
          const intentos = Number(est.intentos || 0) + 1;
          sql_(SQL_EST_.FALLO, [est.clave, intentos >= 3 ? 'error' : est.estado, String(e.message || e).slice(0, 300)]);
          r.fallos++;
        }
        continue;
      }

      const t = sqlUno_(SQL_COLA_.SIGUIENTE, []);
      if (!t) { quitarProcesador_(); r.estado = 'terminado'; break; }

      try {
        if (t.tipo !== 'rehacer') {
          const ya = sqlUno_(SQL_.ENTRADA, [t.clave, 'no', 10]) || {};
          if (ya.ficha) { sql_(SQL_COLA_.MARCAR, [t.clave, 'hecha', 0, 'ya existía']); r.saltadas++; continue; }
        }
        generarFicha_(t.consulta, { clave: t.tipo === 'rehacer' ? t.clave : '', cuenta: 'lote' });
        sql_(SQL_COLA_.MARCAR, [t.clave, 'hecha', 0, null]);
        r.hechas++;

      } catch (e) {
        if (e.tope || e.cuotaDiaria) {
          // Tope del día o cuota diaria de Gemini: se vuelve a intentar dentro de 3 horas.
          props.setProperty('AUGUSTINUS_LOTE_ESPERA', String(Date.now() + 3 * 3600 * 1000));
          r.estado = e.tope ? 'tope diario' : 'cuota diaria de Gemini';
          break;
        }
        if (e.cuota) {
          props.setProperty('AUGUSTINUS_LOTE_ESPERA', String(Date.now() + 15 * 60 * 1000));
          r.estado = 'límite por minuto de Gemini';
          break;
        }
        const intentos = Number(t.intentos || 0) + 1;
        sql_(SQL_COLA_.MARCAR, [t.clave, intentos >= 3 ? 'error' : 'pendiente', 1, String(e.message || e).slice(0, 300)]);
        r.fallos++;
      }
    }
  } finally {
    GEMINI_LOTE_ = false;
    bloqueo.releaseLock();
  }

  console.log('Lote: ' + r.hechas + ' fichas, ' + r.estudios + ' estudios, ' + r.saltadas + ' ya existían, ' + r.fallos + ' fallos · ' + r.estado +
    ' · ' + Math.round((Date.now() - inicio) / 1000) + ' s');
  return r;
}


// ============================================================
// PANEL
// ============================================================

/** Gemini propone las entradas del diccionario (sin las que ya existen). Tú las revisas antes de prepararlas. */
function panelProponerEntradas(cuantas) {
  soloPropietario_();
  cuantas = Math.min(600, Math.max(50, Math.floor(Number(cuantas) || 400)));

  const prompt = 'Eres especialista en san Agustín. Prepara la lista de entradas de un diccionario de su pensamiento ' +
    '(teología, filosofía, espiritualidad, Iglesia, Escritura, polémicas y vida cristiana) para un estudiante de teología.\n\n' +
    'Devuelve SOLO un JSON: un array de unas ' + cuantas + ' entradas en español, ordenadas alfabéticamente.\n' +
    'Reglas:\n- Una entrada por concepto, como sustantivo con mayúscula inicial («Gracia», «Pecado original», «Ciudad de Dios»).\n' +
    '- Sin sinónimos ni duplicados (no «Sacerdocio» y «Sacerdote»: solo «Sacerdocio»).\n' +
    '- Incluye los conceptos centrales y también los característicos de Agustín (interioridad, «uti/frui», ordo amoris, ' +
    'memoria, iluminación, predestinación, Cristo total, donatismo, pelagianismo…), y figuras y lugares bíblicos solo si él los trata como tema.\n' +
    '- Nada de nombres de obras ni de personas de su época salvo los que dan nombre a una doctrina o polémica.';

  const bruta = llamarGemini_(prompt, { json: true, maxTokens: 8000, temperatura: 0.2 });
  const lista = (Array.isArray(bruta) ? bruta : (bruta && (bruta.entradas || bruta.lista)) || []);
  const existentes = {};
  try { entradas_().forEach(e => { existentes[claveDe_(e.nombre)] = true; existentes[e.clave] = true; }); } catch (e) { /* sin entradas */ }

  const vistas = {};
  const limpia = lista.map(x => String(x || '').replace(/\s+/g, ' ').trim().slice(0, 80)).filter(x => {
    const c = claveDe_(x);
    if (!c || vistas[c] || existentes[c]) return false;
    vistas[c] = true;
    return true;
  }).sort((a, b) => a.localeCompare(b, 'es'));

  return { lista: limpia, yaExisten: Object.keys(existentes).length ? lista.length - limpia.length : 0 };
}


/** Pone en la cola una lista (una entrada por línea, o separadas por comas) y activa el lote. */
function panelEncolar(texto) {
  soloPropietario_();
  asegurarCola_();

  const vistas = {};
  const filas = String(texto || '').split(/[\n,;]+/).map(x => x.replace(/^[\s\-•*\d.)]+/, '').replace(/\s+/g, ' ').trim().slice(0, 80))
    .filter(Boolean)
    .map(x => ({ clave: claveDe_(x), consulta: x }))
    .filter(x => x.clave && !vistas[x.clave] && (vistas[x.clave] = true))
    .slice(0, 1500);
  if (!filas.length) throw new Error('La lista está vacía.');

  let anadidas = 0;
  for (let i = 0; i < filas.length; i += 300) {
    anadidas += sql_(SQL_COLA_.ENCOLAR, [JSON.stringify(filas.slice(i, i + 300))]).length;
  }
  if (anadidas) instalarProcesador_();
  return { anadidas: anadidas, saltadas: filas.length - anadidas };
}


/** Rehace las fichas: todas, o solo las hechas sin vectores. Conserva cada entrada y sus términos. */
function panelRehacerTodas(cuales) {
  soloPropietario_();
  asegurarCola_();
  const n = sql_(SQL_COLA_.REHACER, [cuales === 'todas' ? 'todas' : 'sin_vectores']).length;
  if (n) instalarProcesador_();
  return { encoladas: n };
}


/** Pausar, reanudar, vaciar lo pendiente, reintentar los errores o borrar el historial de hechas. */
function panelCola(accion) {
  soloPropietario_();
  asegurarCola_();
  const props = PropertiesService.getScriptProperties();

  if (accion === 'pausar') props.setProperty('AUGUSTINUS_LOTE_PAUSA', 'si');
  else if (accion === 'reanudar') { props.deleteProperty('AUGUSTINUS_LOTE_PAUSA'); instalarProcesador_(); }
  else if (accion === 'vaciar') { sql_(SQL_COLA_.VACIAR, []); quitarProcesador_(); }
  else if (accion === 'reintentar') { if (sql_(SQL_COLA_.REINTENTAR, []).length) instalarProcesador_(); }
  else if (accion === 'limpiar') sql_(SQL_COLA_.LIMPIAR_HECHAS, []);
  else throw new Error('Acción desconocida.');
  return estadoCola_();
}


/** Estado del lote para el Panel. */
function estadoCola_() {
  asegurarCola_();
  const props = PropertiesService.getScriptProperties();
  const r = sqlUno_(SQL_COLA_.RESUMEN, []) || {};
  const cob = r.cobertura || {};
  const parrafos = Number(cob.parrafos || 0);
  const con = parrafos - Number(cob.sin || 0);
  let hoy = {};
  try { hoy = JSON.parse(props.getProperty('AUGUSTINUS_LOTE_HOY') || '{}'); } catch (e) { hoy = {}; }

  return {
    pendientes: Number(r.pendientes || 0), hechas: Number(r.hechas || 0), errores: Number(r.errores || 0),
    rehacer: Number(r.rehacer || 0), siguientes: r.siguientes || [], listaErrores: r.lista_errores || [],
    sinVectores: Number(r.sin_vectores || 0),
    cobertura: parrafos ? con / parrafos : 0,
    usaVectores: parrafos > 0 && con / parrafos >= AUGUSTINUS.COBERTURA_VECTORES,
    umbral: AUGUSTINUS.COBERTURA_VECTORES,
    pausa: props.getProperty('AUGUSTINUS_LOTE_PAUSA') === 'si',
    espera: Number(props.getProperty('AUGUSTINUS_LOTE_ESPERA') || 0),
    activo: ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'procesarCola'),
    hoy: hoy.dia === Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd') ? Number(hoy.n || 0) : 0,
    topeDia: AUGUSTINUS.LOTE_DIA,
    estudios: (sqlUno_(SQL_EST_.RESUMEN, []) || []).map(e => ({ clave: e.clave, nombre: e.nombre, estado: e.estado,
      paso: Number(e.paso || 0), pasos: Number(e.pasos || 0), error: e.error || '', publicado: !!e.publicado }))
  };
}
