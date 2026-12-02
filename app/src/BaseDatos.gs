/**
 * ============================================================
 * AUGUSTINUS · BASE DE DATOS (Neon por HTTPS)
 * ============================================================
 *
 * Cada consulta es un POST a https://<host>/sql con la cadena de conexión en la
 * cabecera Neon-Connection-String. Así no hace falta JDBC ni nada instalado.
 * La cadena (NEON_URL) vive en las Propiedades del script: nunca en el código.
 *
 * Neon «duerme» tras 5 minutos sin uso: la primera consulta después tarda
 * 1–2 s más. No se le mantiene despierto (gastaría las horas gratuitas).
 */

let CONEXION_NEON_ = null;

function conexionNeon_() {
  if (CONEXION_NEON_) return CONEXION_NEON_;

  const cadena = String(PropertiesService.getScriptProperties().getProperty('NEON_URL') || '').trim().replace(/^['"]|['"]$/g, '');
  const m = cadena.match(/^postgres(?:ql)?:\/\/([^@\/]+)@([^\/?:]+)(?::\d+)?\/([^?]+)/);
  if (!m) {
    const error = new Error('Falta NEON_URL (la cadena de conexión de Neon) en las Propiedades del script.');
    error.neon = true;
    throw error;
  }

  // La API HTTP de Neon necesita el host directo (sin «-pooler»).
  const host = m[2].replace('-pooler.', '.');
  CONEXION_NEON_ = { endpoint: 'https://' + host + '/sql', cadena: cadena.replace(m[2], host) };
  return CONEXION_NEON_;
}


/** Los parámetros viajan como texto (como hace el driver oficial de Neon); Postgres los convierte. */
function parametroSQL_(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}


/** Petición lista para UrlFetchApp.fetchAll (permite lanzar varias a la vez). */
function peticionSQL_(consulta, params) {
  const c = conexionNeon_();
  return {
    url: c.endpoint,
    method: 'post',
    contentType: 'application/json',
    headers: { 'Neon-Connection-String': c.cadena },
    payload: JSON.stringify({ query: consulta, params: (params || []).map(parametroSQL_) }),
    muteHttpExceptions: true
  };
}


/** Filas de una respuesta de Neon. Los jsonb pueden llegar como texto: se interpretan. */
function filasSQL_(respuesta) {
  const codigo = respuesta.getResponseCode();
  const texto = respuesta.getContentText();

  if (codigo !== 200) {
    let mensaje = texto;
    try { mensaje = JSON.parse(texto).message || texto; } catch (e) { /* texto plano */ }
    const error = new Error('Neon HTTP ' + codigo + ': ' + String(mensaje).slice(0, 300));
    error.neon = true;
    error.codigo = codigo;
    throw error;
  }

  const datos = JSON.parse(texto || '{}');
  return (datos.rows || []).map(fila => {
    const salida = {};
    Object.keys(fila).forEach(k => { salida[k] = jsonSQL_(fila[k]); });
    return salida;
  });
}


function jsonSQL_(v) {
  if (typeof v !== 'string') return v;
  const t = v.trim();
  if ((t.charAt(0) === '{' && t.charAt(t.length - 1) === '}') || (t.charAt(0) === '[' && t.charAt(t.length - 1) === ']')) {
    try { return JSON.parse(t); } catch (e) { return v; }
  }
  return v;
}


/** Una consulta. Reintenta ante fallos de red o al despertar Neon. */
function sql_(consulta, params) {
  const peticion = peticionSQL_(consulta, params);
  let ultimo = null;

  for (let intento = 0; intento < 3; intento++) {
    let respuesta;
    try {
      respuesta = UrlFetchApp.fetch(peticion.url, peticion);
    } catch (errorRed) {
      ultimo = new Error('Neon no responde (red): ' + errorRed.message);
      ultimo.neon = true;
      Utilities.sleep(1200 * (intento + 1));
      continue;
    }

    const codigo = respuesta.getResponseCode();
    if ((codigo >= 500 || codigo === 429) && intento < 2) {
      Utilities.sleep(1500 * (intento + 1));
      continue;
    }
    return filasSQL_(respuesta);
  }
  throw ultimo;
}


/** Varias consultas a la vez: [[consulta, params], …] → [filas, …]. */
function sqlVarias_(lista) {
  const respuestas = UrlFetchApp.fetchAll(lista.map(x => peticionSQL_(x[0], x[1])));
  return respuestas.map((r, i) => {
    const codigo = r.getResponseCode();
    if (codigo >= 500 || codigo === 429) return sql_(lista[i][0], lista[i][1]); // reintento de esa sola
    return filasSQL_(r);
  });
}


/** La primera columna de la primera fila (las consultas de la web devuelven un solo jsonb). */
function sqlUno_(consulta, params) {
  const filas = sql_(consulta, params);
  if (!filas.length) return null;
  const fila = filas[0];
  return fila[Object.keys(fila)[0]];
}


function bdConfigurada_() {
  try { conexionNeon_(); return true; } catch (e) { return false; }
}
