/**
 * ============================================================
 * AUGUSTINUS · WEB, ACCESO Y PANEL (a partir del Lector de SAPIENTIA)
 * ============================================================
 *
 * Debe ser el ÚLTIMO archivo de la lista (protege las funciones públicas).
 *
 * Qué permite a un LECTOR (con su código): consultar las fichas del diccionario,
 * buscar palabras en las obras, leer las obras, enviar ideas y ver tus respuestas.
 * Qué NO permite a un lector: Gemini (ni fichas nuevas), ni nada de administración.
 *
 * El PROPIETARIO (tú) entra con un código de rol «propietario» (crearMiCodigo)
 * o con su cuenta de Google: ese código SÍ prepara fichas con Gemini.
 *
 * Acceso: un código PERSONAL por lector. Tú das y quitas el acceso desde el
 * Panel (…/exec?panel=1 abierto con tu cuenta, o la dirección /dev).
 *
 * PUBLICAR
 * Implementar → Nueva implementación → Aplicación web
 *   · Ejecutar como: Yo
 *   · Quién tiene acceso: Cualquier usuario
 */

const TOPES_VISITANTE = {
  // Límites por persona y hora (protegen tu cuota y la base de datos).
  BUSQUEDAS_POR_HORA: 600,
  LECTURAS_POR_HORA: 600,
  FICHAS_POR_HORA: 20,       // solo el propietario prepara fichas
  SUGERENCIAS_POR_HORA: 5
};

/** Hoja (dentro de la hoja de cálculo del proyecto) donde se anota la actividad de los lectores. */
const HOJA_ACTIVIDAD_ = 'ACTIVIDAD_LECTORES';

/** Hoja donde caen las sugerencias de los lectores (se crea sola la primera vez). */
const HOJA_SUGERENCIAS_ = 'SUGERENCIAS_LECTORES';


function doGet(e) {
  // Enlace del correo de solicitud: muestra la página para aprobar o rechazar.
  const aprobar = e && e.parameter && e.parameter.aprobar;
  if (aprobar) return paginaAprobacion_(String(aprobar).slice(0, 64));

  // Panel del administrador: solo se muestra si eres tú (con tu cuenta de Google o la dirección /dev).
  if (e && e.parameter && e.parameter.panel) {
    try {
      soloPropietario_();
      return panelPagina_();
    } catch (error) { /* no eres tú */ }
  }

  guardarUrlPublica_();

  const plantilla = HtmlService.createTemplateFromFile('Index');
  plantilla.urlPublica = JSON.stringify(urlWeb_()).replace(/</g, '\\u003c'); // enlaces para compartir

  return conIcono_(plantilla.evaluate()
    .setTitle('Augustinus · Diccionario de san Agustín')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover'));
}

// ============================================================
// SEGURIDAD
// ============================================================

/**
 * Solo el propietario, ejecutando desde el editor.
 * Si no se puede comprobar quién es, BLOQUEA (nunca deja pasar por duda).
 */
function soloPropietario_() {
  const activo = Session.getActiveUser().getEmail();
  const propietario = Session.getEffectiveUser().getEmail();

  if (!activo || !propietario || activo !== propietario) {
    throw new Error('Solo el propietario.');
  }
}


/** Se pone a true cuando el código de invitación se verifica en ESTA ejecución. */
let ACCESO_VERIFICADO_ = false;

/** Quién es el lector verificado en ESTA ejecución: { nombre, id, dispositivo }. */
let INVITADO_ACTUAL_ = null;

/** Pasa si el código ya se verificó (flujo normal del Lector) o si eres tú. */
function soloConAcceso_() {
  if (ACCESO_VERIFICADO_) return;
  soloPropietario_();
}

/** Funciones públicas que NO se envuelven: las de la web (se protegen solas con el código) y las del editor. */
const FUNCIONES_LIBRES_ = ['doGet', 'webEntrar', 'webDiccionario', 'webGenerarFicha', 'webEntradas', 'webObras', 'webLeer',
  'webIndiceObra', 'webEstudio', 'webPedirEstudio', 'webSugerir', 'webMisSugerencias', 'invitarLector', 'revocarLector', 'listarLectores', 'resumenActividad',
  'comprobarLector', 'webSolicitarAcceso', 'webResolverSolicitud', 'listarSolicitudes', 'autorizarCorreo', 'auditarFunciones',
  'crearMiCodigo'];

/**
 * Al cargar el proyecto, envuelve TODAS las demás funciones públicas
 * (instalarSapientia, ejecutarCicloSapientia, preguntarASapientia,
 * buscarPorPalabras...) para que nadie pueda llamarlas desde el navegador
 * sin pasar por el código de invitación. Tú, desde el editor, sí puedes.
 *
 * IMPORTANTE: este archivo debe ser el ÚLTIMO de la lista de archivos,
 * para que las demás funciones ya existan cuando se ejecute esto.
 */
(function protegerFunciones_() {
  const global = typeof globalThis !== 'undefined' ? globalThis : this;

  Object.keys(global).forEach(nombre => {
    try {
      const original = global[nombre];

      if (typeof original !== 'function' || /_$/.test(nombre) || original.protegida_ ||
          FUNCIONES_LIBRES_.indexOf(nombre) !== -1) return;

      const envuelta = function () {
        // v2.0: un activador instalado en ESTE proyecto (por ti) pasa; nadie
        // puede falsificarlo porque su identificador no sale nunca del servidor.
        if (!esDisparadorLegitimo_(arguments[0])) soloConAcceso_();
        return original.apply(this, arguments);
      };

      envuelta.protegida_ = true;
      global[nombre] = envuelta;
    } catch (e) { /* propiedad intocable: se ignora */ }
  });
})();


/** ¿El argumento es el evento de un activador real de este proyecto? (v2.0) */
function esDisparadorLegitimo_(evento) {
  try {
    if (!evento || typeof evento !== 'object' || !evento.triggerUid) return false;
    const uid = String(evento.triggerUid);
    return ScriptApp.getProjectTriggers().some(t => t.getUniqueId() === uid);
  } catch (e) {
    return false;
  }
}

/**
 * Icono de la pestaña y del acceso directo (v2.2). Si existe la propiedad
 * AUGUSTINUS_LOGO_URL con la dirección pública y directa de un PNG (p. ej. en
 * GitHub), se usa como icono. Si falta o no es válida, la página sale igual.
 */
function conIcono_(salida) {
  try {
    const url = String(PropertiesService.getScriptProperties().getProperty('AUGUSTINUS_LOGO_URL') || '').trim();
    if (/^https:\/\/\S+$/.test(url)) salida.setFaviconUrl(url);
  } catch (e) {
    Logger.log('Icono no aplicado: ' + e.message);
  }
  return salida;
}


/** Inserta otro archivo HTML del proyecto (Comun.html) en una plantilla. v2.0 */
function incluir_(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}


function comparar_(a, b) {
  if (a.length !== b.length) return false;

  let diferencia = 0;
  for (let i = 0; i < a.length; i++) diferencia |= a.charCodeAt(i) ^ b.charCodeAt(i);

  return diferencia === 0;
}

function verificarCodigo_(token) {
  // El token llega como «código|perfil del dispositivo» (el perfil es solo informativo).
  const texto = String(token || '').trim();
  const corte = texto.indexOf('|');
  const recibido = (corte === -1 ? texto : texto.slice(0, corte)).toLowerCase().slice(0, 64);
  const dispositivo = (corte === -1 ? '' : texto.slice(corte + 1)).replace(/[^\w ·.\-]/g, '').slice(0, 60) || 'desconocido';

  const invitados = leerInvitados_();

  let encontrado = null;
  Object.keys(invitados).forEach(codigo => {
    if (comparar_(recibido, codigo)) encontrado = invitados[codigo];
  });

  if (!encontrado) {
    Utilities.sleep(1500); // frena los intentos a ciegas
    throw new Error('Código de acceso incorrecto.');
  }

  ACCESO_VERIFICADO_ = true;
  INVITADO_ACTUAL_ = {
    nombre: encontrado.nombre,
    rol: encontrado.rol === 'propietario' ? 'propietario' : 'lector',
    dispositivo: dispositivo,
    id: Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, recibido)).slice(0, 10)
  };
}

/** Tope por persona y hora para una clase de operación. */
function limitar_(clase, maximo) {
  const persona = INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.id : 'anonimo';
  const cache = CacheService.getScriptCache();
  const clave = 'lector_' + clase + '_' + persona + '_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
  const usados = Number(cache.get(clave) || 0);

  if (usados >= maximo) throw new Error('Demasiadas peticiones en esta hora. Inténtalo más tarde.');

  cache.put(clave, String(usados + 1), 3600);
}


/** Quita los enlaces a Drive: los invitados no deben verlos. */
function sinUrls_(valor) {
  if (Array.isArray(valor)) return valor.map(sinUrls_);

  if (valor && typeof valor === 'object') {
    const copia = {};
    Object.keys(valor).forEach(k => { if (k !== 'url') copia[k] = sinUrls_(valor[k]); });
    return copia;
  }

  return valor;
}


function amable_(mensaje) {
  return /^(Demasiadas|No se pudo crear|No se pudo convertir|Has llegado al máximo|No he encontrado|Solo el propietario|Escribe)/.test(mensaje)
    ? mensaje
    : 'No se pudo completar la operación. Inténtalo de nuevo en un momento.';
}


/** Evita que un texto escrito por un lector se interprete como fórmula en la hoja. */
function celdaSegura_(texto) {
  const t = String(texto || '').slice(0, 300);
  return /^[=+\-@]/.test(t) ? ' ' + t : t;
}


/**
 * Anota qué hace cada lector (hoja ACTIVIDAD_LECTORES). Nunca rompe la operación.
 * v2.3: ya no escribe en la hoja en cada búsqueda (era lo más lento de cada petición).
 * Las filas se acumulan en la caché y se vuelcan a la hoja en bloque: cada 10 minutos
 * con mantenerLector(), al llegar a 80 pendientes, o al abrir el panel.
 */
const CLAVE_ACTIVIDAD_ = 'lector_actividad_pendiente_v1';
const ACTIVIDAD_EN_BLOQUE_ = 80;

function registrarActividad_(accion, detalle) {
  try {
    const fila = [
      new Date().toISOString(),
      celdaSegura_(INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.nombre : '?'),
      accion,
      celdaSegura_(detalle),
      celdaSegura_(INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.dispositivo : '')
    ];

    const cerrojo = LockService.getScriptLock();
    if (!cerrojo.tryLock(500)) { escribirActividad_([fila]); return; } // muy ocupado: como antes

    let llenas = null;
    try {
      const cache = CacheService.getScriptCache();
      const pendientes = JSON.parse(cache.get(CLAVE_ACTIVIDAD_) || '[]');
      pendientes.push(fila);

      if (pendientes.length < ACTIVIDAD_EN_BLOQUE_) cache.put(CLAVE_ACTIVIDAD_, JSON.stringify(pendientes), 21600);
      else { cache.remove(CLAVE_ACTIVIDAD_); llenas = pendientes; }
    } finally {
      cerrojo.releaseLock();
    }

    if (llenas) escribirActividad_(llenas);
  } catch (error) {
    console.error('No se pudo anotar la actividad: ' + error.message);
  }
}


/** Pasa a la hoja las filas de actividad acumuladas en la caché. Devuelve cuántas. */
function volcarActividad_() {
  const cerrojo = LockService.getScriptLock();
  if (!cerrojo.tryLock(10000)) return 0;

  let pendientes = [];
  try {
    const cache = CacheService.getScriptCache();
    pendientes = JSON.parse(cache.get(CLAVE_ACTIVIDAD_) || '[]');
    if (pendientes.length) cache.remove(CLAVE_ACTIVIDAD_);
  } catch (e) {
    pendientes = [];
  } finally {
    cerrojo.releaseLock();
  }

  if (pendientes.length) escribirActividad_(pendientes);
  return pendientes.length;
}


/** Escribe un bloque de filas [fechaISO, lector, acción, detalle, dispositivo] en la hoja. */
function escribirActividad_(filas) {
  try {
    const ss = libro_();
    let hoja = ss.getSheetByName(HOJA_ACTIVIDAD_);

    if (!hoja) {
      hoja = ss.insertSheet(HOJA_ACTIVIDAD_);
      hoja.getRange(1, 1, 1, 5).setValues([['FECHA', 'LECTOR', 'ACCION', 'DETALLE', 'DISPOSITIVO']]);
      hoja.setFrozenRows(1);
    }

    const valores = filas.map(f => [new Date(f[0]), f[1], f[2], f[3], f[4]]);
    hoja.getRange(hoja.getLastRow() + 1, 1, valores.length, 5).setValues(valores);

    if (hoja.getLastRow() > 20000) hoja.deleteRows(2, 5000); // se conserva lo reciente
  } catch (error) {
    console.error('No se pudo escribir la actividad: ' + error.message);
  }
}


/**
 * Mantenimiento (cada 10 minutos, con instalarMantenimientoLector): vuelca la
 * actividad pendiente a la hoja. No toca Neon a propósito: así la base de datos
 * puede «dormir» y no gasta las horas gratuitas.
 */
function mantenerLector() {
  const volcadas = volcarActividad_();
  console.log('Mantenimiento: ' + volcadas + ' fila(s) de actividad volcadas.');
}


/**
 * DIAGNÓSTICO DE VELOCIDAD. Ejecútala desde el editor y copia el «Registro de ejecución».
 * Cambia la palabra de abajo si quieres medir otra.
 */
function medirBusqueda() {
  soloPropietario_();
  const consulta = 'sacerdocio';
  const lineas = [];
  const medir = (nombre, f) => {
    const t = Date.now();
    let r, error = '';
    try { r = f(); } catch (e) { error = ' ✖ ' + e.message; }
    lineas.push(('     ' + (Date.now() - t)).slice(-6) + ' ms  ' + nombre + error);
    return r;
  };

  medir('leer códigos de lectores (Propiedades)', () => leerInvitados_());
  medir('Neon: despertar (consulta mínima)', () => sqlUno_(SQL_.VERSION, []));
  medir('Neon: consulta mínima ya despierto', () => sqlUno_(SQL_.VERSION, []));
  medir('Neon: entrada «' + consulta + '» (ficha si existe)', () => sqlUno_(SQL_.ENTRADA, [claveDe_(consulta), 'no', 1600]));
  const t = medir('Neon: búsqueda por palabras', () => sqlUno_(SQL_.TEXTO, [consulta, 400, AUGUSTINUS.MAX_POR_OBRA_LECTOR, AUGUSTINUS.RESULTADOS, 1600]));
  if (t) lineas.push('           → ' + t.total + ' párrafos; ' + Math.round(JSON.stringify(t).length / 1024) + ' KB');
  medir('webDiccionario completa (como un lector)', () => {
    ACCESO_VERIFICADO_ = true;
    INVITADO_ACTUAL_ = { nombre: 'medición', rol: 'lector', dispositivo: '', id: 'medir' };
    return consultarDiccionario_(consulta, 'texto', 'medición');
  });

  Logger.log('VELOCIDAD DE «' + consulta + '»\n' + lineas.join('\n'));
}



/** Ejecútala UNA vez desde el editor: crea el activador de mantenerLector cada 10 minutos. */
function instalarMantenimientoLector() {
  soloPropietario_();

  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'mantenerLector')
    .forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('mantenerLector').timeBased().everyMinutes(10).create();
  mantenerLector();
  Logger.log('Listo: mantenerLector se ejecutará cada 10 minutos.');
}


/**
 * Envoltorio de TODAS las funciones que ve la web:
 * comprueba el código, aplica el tope, anota la actividad y no revela errores internos
 * (salvo a ti: con tu código de propietario ves el error real).
 */
function lector_(token, funcion, tope, accion, detalle) {
  verificarCodigo_(token);
  if (tope) limitar_(tope[0], tope[1]);

  try {
    const resultado = funcion();
    if (accion) registrarActividad_(accion, typeof detalle === 'function' ? detalle(resultado) : detalle);
    return resultado === undefined ? null : sinUrls_(JSON.parse(JSON.stringify(resultado)));

  } catch (error) {
    const mensaje = error && error.message ? error.message : String(error);
    console.error('WEB[' + (INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.nombre : '?') + ']: ' + mensaje); // solo lo ves tú, en Ejecuciones
    if (INVITADO_ACTUAL_ && INVITADO_ACTUAL_.rol === 'propietario') throw new Error(mensaje);
    throw new Error(amable_(mensaje));
  }
}


// ============================================================
// FUNCIONES QUE LLAMA LA WEB (todas reciben el código primero)
// ============================================================

function webEntrar(token) {
  return lector_(token, () => ({
    respuestasNuevas: respuestasNuevasDe_(INVITADO_ACTUAL_.id),
    propietario: INVITADO_ACTUAL_.rol === 'propietario',
    nombre: INVITADO_ACTUAL_.nombre
  }), null, 'entrar', '');
}


/** Buscar en el diccionario. modo: 'diccionario' (ficha si la hay) o 'texto' (párrafos con esas palabras). */
function webDiccionario(token, consulta, modo) {
  return lector_(token, () => {
    modo = modo === 'texto' ? 'texto' : 'diccionario';
    return consultarDiccionario_(String(consulta || '').slice(0, 120), modo, INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.nombre : '');
  }, ['busq', TOPES_VISITANTE.BUSQUEDAS_POR_HORA], 'buscar', String(consulta || '').slice(0, 120) + (modo === 'texto' ? ' [texto]' : ''));
}


/** Preparar la ficha de un concepto con Gemini, o rehacer la de una entrada (clave). SOLO el propietario. */
function webGenerarFicha(token, consulta, claveRehacer) {
  return lector_(token, () => {
    if (!puedeUsarGemini_()) throw new Error('Solo el propietario puede preparar fichas.');
    return generarFicha_(String(consulta || '').slice(0, 120), { clave: String(claveRehacer || '').slice(0, 80) });
  }, ['ficha', TOPES_VISITANTE.FICHAS_POR_HORA], 'ficha', String(consulta || '').slice(0, 120));
}


/** El estudio a fondo publicado de una entrada (lo leen todos). */
function webEstudio(token, clave) {
  return lector_(token, () => leerEstudio_(String(clave || '').slice(0, 80)),
    ['leer', TOPES_VISITANTE.LECTURAS_POR_HORA], 'estudio', String(clave || '').slice(0, 80));
}


/** Pedir (o rehacer) el estudio a fondo de una entrada. SOLO el propietario: se prepara en segundo plano. */
function webPedirEstudio(token, clave) {
  return lector_(token, () => pedirEstudio_(String(clave || '').slice(0, 80)),
    ['ficha', TOPES_VISITANTE.FICHAS_POR_HORA], 'ficha', 'estudio: ' + String(clave || '').slice(0, 80));
}


/** Índice del diccionario: las entradas que ya tienen ficha. */
function webEntradas(token) {
  return lector_(token, () => entradas_(), null, null, '');
}


/** Obras disponibles (para la pestaña «Obras»). */
function webObras(token) {
  return lector_(token, () => obras_(), null, null, '');
}


/** Párrafos de una obra: desde el número de orden «desde», «cuantos» párrafos. */
function webLeer(token, obraId, desde, cuantos) {
  return lector_(token, () => leer_(obraId, desde, cuantos),
    ['leer', TOPES_VISITANTE.LECTURAS_POR_HORA], 'leer', r => (r && r.obra ? r.obra.slug : String(obraId)) + ' #' + Number(desde || 1));
}


/** Secciones de una obra (Libro, Capítulo…) con el párrafo en que empieza cada una. */
function webIndiceObra(token, obraId) {
  return lector_(token, () => indiceObra_(obraId), ['leer', TOPES_VISITANTE.LECTURAS_POR_HORA], null, '');
}


/** Tipos de sugerencia que ofrece la pestaña «Ideas». */
const TIPOS_SUGERENCIA_ = { idea: 'Idea nueva', mejora: 'Mejora', fallo: 'Algo no funciona', otro: 'Otro' };


/** Como celdaSegura_, pero admite textos largos (las sugerencias llegan a 1000 caracteres). */
function textoLargoSeguro_(texto) {
  const t = String(texto || '').slice(0, 1000);
  return /^[=+\-@]/.test(t) ? ' ' + t : t;
}


/**
 * Te avisa por correo de cada sugerencia nueva. Como mucho 5 avisos por hora en total:
 * así nadie puede gastar la cuota diaria de correo (que también usan los códigos de acceso).
 * La sugerencia se guarda en la hoja aunque el aviso no salga.
 */
function avisarSugerencia_(clase, mensaje) {
  try {
    const cache = CacheService.getScriptCache();
    const clave = 'lector_aviso_sugerencia_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
    const enviados = Number(cache.get(clave) || 0);

    if (enviados >= 5) return;
    cache.put(clave, String(enviados + 1), 3600);

    let enlace = '';
    try { enlace = libro_().getUrl(); } catch (e) { /* sin enlace */ }

    enviarCorreo_(
      Session.getEffectiveUser().getEmail(),
      'Augustinus: nueva sugerencia (' + clase + ')',
      'Un lector ha enviado una sugerencia a Augustinus.\n\n' +
      'Lector: ' + (INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.nombre : '?') + '\n' +
      'Tipo: ' + clase + '\n\n' +
      mensaje + '\n\n' +
      'Todas están en la hoja ' + HOJA_SUGERENCIAS_ + (enlace ? ' de tu hoja de cálculo:\n' + enlace : ' de tu hoja de cálculo.')
    );
  } catch (error) {
    console.error('No se pudo avisar de la sugerencia: ' + error.message);
  }
}


/**
 * Un lector envía una idea o una mejora. Se anota en la hoja SUGERENCIAS_LECTORES
 * (FECHA, LECTOR, TIPO, SUGERENCIA, ESTADO, DISPOSITIVO) y tú la lees ahí.
 */
function webSugerir(token, tipo, texto) {
  return lector_(token, () => {
    const clase = TIPOS_SUGERENCIA_[String(tipo || '')];
    const mensaje = String(texto || '').trim().slice(0, 1000);

    if (!clase || mensaje.length < 5) throw new Error('No se pudo crear la sugerencia.');

    const cerrojo = LockService.getScriptLock();
    cerrojo.waitLock(10000);

    try {
      hojaSugerencias_().appendRow([
        new Date(),
        celdaSegura_(INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.nombre : '?'),
        clase,
        textoLargoSeguro_(mensaje),
        'NUEVA',
        celdaSegura_(INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.dispositivo : ''),
        INVITADO_ACTUAL_ ? INVITADO_ACTUAL_.id : '', // v2.4: para que vea tu respuesta
        '', '', ''
      ]);
    } finally {
      cerrojo.releaseLock();
    }

    avisarSugerencia_(clase, mensaje);

    return { mensaje: 'Gracias, tu sugerencia ha llegado.' };
  }, ['sug', TOPES_VISITANTE.SUGERENCIAS_POR_HORA], 'sugerir', String(tipo || '').slice(0, 20));
}


/* ============================================================
   SUGERENCIAS: RESPUESTAS DEL ADMINISTRADOR (v2.4)
   Hoja SUGERENCIAS_LECTORES, con 4 columnas más al final:
   LECTOR_ID (identifica al lector sin guardar su código), RESPUESTA,
   RESPONDIDA (fecha) y VISTA (cuándo la leyó el lector).
   ============================================================ */

const COLUMNAS_SUGERENCIAS_ = ['FECHA', 'LECTOR', 'TIPO', 'SUGERENCIA', 'ESTADO', 'DISPOSITIVO', 'LECTOR_ID', 'RESPUESTA', 'RESPONDIDA', 'VISTA'];
const ESTADOS_SUGERENCIA_ = ['NUEVA', 'LEÍDA', 'HECHA', 'DESCARTADA'];
const CLAVE_RESPUESTAS_NUEVAS_ = 'LECTOR_RESPUESTAS_NUEVAS'; // { idLector: cuántas sin leer }

/** La hoja de sugerencias, creada o ampliada con las columnas nuevas si hace falta. */
function hojaSugerencias_() {
  const ss = libro_();
  let hoja = ss.getSheetByName(HOJA_SUGERENCIAS_);

  if (!hoja) {
    hoja = ss.insertSheet(HOJA_SUGERENCIAS_);
    hoja.setFrozenRows(1);
  }
  if (hoja.getLastColumn() < COLUMNAS_SUGERENCIAS_.length || !hoja.getRange(1, 1).getValue()) {
    hoja.getRange(1, 1, 1, COLUMNAS_SUGERENCIAS_.length).setValues([COLUMNAS_SUGERENCIAS_]);
  }
  return hoja;
}

function leerSugerencias_() {
  const hoja = hojaSugerencias_();
  const n = hoja.getLastRow() - 1;
  if (n < 1) return [];

  return hoja.getRange(2, 1, n, COLUMNAS_SUGERENCIAS_.length).getValues().map((f, i) => ({
    fila: i + 2,
    t: f[0] ? new Date(f[0]).getTime() : 0,
    lector: String(f[1] || '').trim(),
    tipo: String(f[2] || ''),
    texto: String(f[3] || '').trim(),
    estado: String(f[4] || 'NUEVA').toUpperCase(),
    dispositivo: String(f[5] || ''),
    lectorId: String(f[6] || ''),
    respuesta: String(f[7] || '').trim(),
    respondida: f[8] ? new Date(f[8]).getTime() : 0,
    vista: f[9] ? new Date(f[9]).getTime() : 0
  })).filter(x => x.texto);
}

/** El mismo identificador que verificarCodigo_ da a cada lector (no revela el código). */
function idLector_(codigo) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, String(codigo).toLowerCase())).slice(0, 10);
}

/** Datos de un lector (nombre, correo) a partir de su identificador o, en sugerencias antiguas, su nombre. */
function lectorDeSugerencia_(s) {
  const invitados = leerInvitados_();
  let encontrado = null;
  Object.keys(invitados).forEach(codigo => {
    if (encontrado) return;
    const v = invitados[codigo];
    if (s.lectorId ? idLector_(codigo) === s.lectorId : String(v.nombre || '').trim() === s.lector) {
      encontrado = { id: idLector_(codigo), nombre: v.nombre, correo: String(v.correo || '').trim() };
    }
  });
  return encontrado;
}

function respuestasNuevasDe_(id) {
  try {
    const mapa = JSON.parse(PropertiesService.getScriptProperties().getProperty(CLAVE_RESPUESTAS_NUEVAS_) || '{}');
    return Number(mapa[id] || 0);
  } catch (e) {
    return 0;
  }
}

function cambiarRespuestasNuevas_(id, cambio) {
  if (!id) return;
  const props = PropertiesService.getScriptProperties();
  let mapa = {};
  try { mapa = JSON.parse(props.getProperty(CLAVE_RESPUESTAS_NUEVAS_) || '{}'); } catch (e) { mapa = {}; }

  const n = cambio === null ? 0 : Math.max(0, Number(mapa[id] || 0) + cambio);
  if (n) mapa[id] = n; else delete mapa[id];
  props.setProperty(CLAVE_RESPUESTAS_NUEVAS_, JSON.stringify(mapa));
}

/** Busca la fila y comprueba que sigue siendo la misma sugerencia (por si alguien tocó la hoja). */
function sugerenciaEnFila_(fila, t) {
  const s = leerSugerencias_().find(x => x.fila === Number(fila));
  if (!s || s.t !== Number(t)) throw new Error('La hoja de sugerencias ha cambiado. Pulsa ↻ para recargar.');
  return s;
}


/** Lector: sus sugerencias, con tus respuestas. Al verlas, quedan marcadas como leídas. */
function webMisSugerencias(token) {
  return lector_(token, () => {
    const id = INVITADO_ACTUAL_.id;
    const nombre = String(INVITADO_ACTUAL_.nombre || '').trim();

    const mias = leerSugerencias_()
      .filter(s => (s.lectorId ? s.lectorId === id : s.lector === nombre))
      .sort((a, b) => b.t - a.t)
      .slice(0, 30);

    const sinLeer = mias.filter(s => s.respuesta && !s.vista);
    if (sinLeer.length) {
      const cerrojo = LockService.getScriptLock();
      cerrojo.waitLock(10000);
      try {
        const hoja = hojaSugerencias_();
        const ahora = new Date();
        sinLeer.forEach(s => hoja.getRange(s.fila, 10).setValue(ahora));
        cambiarRespuestasNuevas_(id, null);
      } finally {
        cerrojo.releaseLock();
      }
    } else if (respuestasNuevasDe_(id)) {
      cambiarRespuestasNuevas_(id, null);
    }

    return mias.map(s => ({
      t: s.t, tipo: s.tipo, texto: s.texto,
      estado: s.estado, respuesta: s.respuesta, respondida: s.respondida,
      nueva: !!(s.respuesta && !s.vista)
    }));
  }, null, 'ideas', '');
}


/** Panel: respondes a una sugerencia. Se guarda, el lector la verá en el Lector y le llega por correo. */
function panelResponderSugerencia(fila, t, respuesta) {
  soloPropietario_();
  respuesta = String(respuesta || '').trim().slice(0, 2000);
  if (respuesta.length < 2) throw new Error('Escribe la respuesta.');

  const cerrojo = LockService.getScriptLock();
  cerrojo.waitLock(10000);
  let s, lector;
  try {
    s = sugerenciaEnFila_(fila, t);
    lector = lectorDeSugerencia_(s);
    const hoja = hojaSugerencias_();

    hoja.getRange(s.fila, 8, 1, 3).setValues([[
      /^[=+\-@]/.test(respuesta) ? ' ' + respuesta : respuesta, new Date(), ''
    ]]);
    if (s.estado === 'NUEVA') hoja.getRange(s.fila, 5).setValue('LEÍDA');
    if (lector && !s.lectorId) hoja.getRange(s.fila, 7).setValue(lector.id);

    // Si ya tenía una respuesta sin leer, no se cuenta dos veces.
    if (lector && !(s.respuesta && !s.vista)) cambiarRespuestasNuevas_(lector.id, 1);
  } finally {
    cerrojo.releaseLock();
  }

  let correoEnviado = false;
  if (lector && lector.correo) {
    const enlace = urlWeb_();
    correoEnviado = enviarCorreo_(lector.correo, 'Respuesta a tu sugerencia en Augustinus',
      'Hola, ' + lector.nombre + ':\n\n' +
      'Han respondido a la sugerencia que enviaste a Augustinus.\n\n' +
      'Tu sugerencia:\n«' + s.texto + '»\n\n' +
      'Respuesta:\n' + respuesta + '\n\n' +
      'También la tienes en Augustinus, en la pestaña «Ideas»' + (enlace ? ':\n' + enlace : '.') + '\n');
  }

  return { correoEnviado: correoEnviado, correo: lector ? lector.correo : '', lector: lector ? lector.nombre : s.lector };
}


/** Panel: cambia el estado (NUEVA, LEÍDA, HECHA, DESCARTADA). */
function panelEstadoSugerencia(fila, t, estado) {
  soloPropietario_();
  estado = String(estado || '').toUpperCase();
  if (ESTADOS_SUGERENCIA_.indexOf(estado) === -1) throw new Error('Estado no válido.');

  const cerrojo = LockService.getScriptLock();
  cerrojo.waitLock(10000);
  try {
    const s = sugerenciaEnFila_(fila, t);
    hojaSugerencias_().getRange(s.fila, 5).setValue(estado);
  } finally {
    cerrojo.releaseLock();
  }
  return { estado: estado };
}
// ============================================================
// SOLICITAR ACCESO (con aprobación por correo)
// ============================================================
//
// 1. Una persona rellena el formulario (nombre, correo, mensaje).
// 2. La petición se guarda en la hoja SOLICITUDES_ACCESO y te llega un correo
//    con un enlace secreto.
// 3. Abres el enlace (por ejemplo, en el móvil) y pulsas Aprobar o Rechazar.
// 4. Si apruebas, se crea su código y se le envía a su correo.
// No se envía nada a nadie hasta que apruebas.

const SOLICITUDES_HOJA_ = 'SOLICITUDES_ACCESO';
const TOPES_SOLICITUDES_ = { POR_HORA: 10, POR_DIA: 30, PENDIENTES_MAX: 50, CADUCA_DIAS: 14 };
const CORREO_VALIDO_ = /^[^\s@<>"',;:]+@[^\s@<>"',;:]+\.[^\s@<>"',;:]{2,}$/;


/** Error con un mensaje que SÍ se puede enseñar a quien lo provoca. */
function errorPublico_(mensaje) {
  const error = new Error(mensaje);
  error.esPublico = true;
  return error;
}


function limpiarLinea_(texto, maximo) {
  return String(texto || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maximo);
}


function escHtml_(texto) {
  return String(texto == null ? '' : texto)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}


function hojaSolicitudes_() {
  const ss = libro_();
  let hoja = ss.getSheetByName(SOLICITUDES_HOJA_);

  if (!hoja) {
    hoja = ss.insertSheet(SOLICITUDES_HOJA_);
    hoja.getRange(1, 1, 1, 7).setValues([['FECHA', 'TOKEN', 'NOMBRE', 'CORREO', 'MENSAJE', 'ESTADO', 'RESUELTA']]);
    hoja.getRange('B:B').setNumberFormat('@');
    hoja.setFrozenRows(1);
  }

  return hoja;
}


/** Envía un correo sin romper nada si falla (cuota agotada, permiso sin dar...). */
function enviarCorreo_(destino, asunto, cuerpo, opciones) {
  try {
    if (MailApp.getRemainingDailyQuota() < 1) return false;

    MailApp.sendEmail(Object.assign(
      { to: destino, subject: limpiarLinea_(asunto, 150), body: cuerpo, name: 'Augustinus' },
      opciones || {}
    ));
    return true;

  } catch (error) {
    console.error('No se pudo enviar el correo: ' + error.message);
    return false;
  }
}


/** Dirección PÚBLICA del Lector (la que se envía a los lectores). */
function urlWeb_() {
  try {
    return PropertiesService.getScriptProperties().getProperty('LECTURA_URL') || ScriptApp.getService().getUrl() || '';
  } catch (e) {
    return '';
  }
}


/**
 * Guarda la dirección pública la primera vez que entra alguien sin identificar
 * (un lector). Así los correos llevan siempre la dirección buena, aunque apruebes
 * desde el panel privado, que tiene otra.
 */
function guardarUrlPublica_() {
  try {
    if (Session.getActiveUser().getEmail()) return; // eres tú (o alguien identificado): no es la pública

    const url = ScriptApp.getService().getUrl();
    const propiedades = PropertiesService.getScriptProperties();

    if (url && propiedades.getProperty('LECTURA_URL') !== url) propiedades.setProperty('LECTURA_URL', url);
  } catch (e) { /* no importa */ }
}


/**
 * La usa quien aún no tiene código. Solo GUARDA la petición y te avisa:
 * no da ningún acceso. Es pública a propósito (el primer argumento es el
 * «token» que envía siempre la web, aquí no se usa).
 */
function webSolicitarAcceso(token, nombre, correo, mensaje) {
  try {
    nombre = limpiarLinea_(nombre, 60);
    correo = limpiarLinea_(correo, 120).toLowerCase();
    mensaje = String(mensaje || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, 400);

    if (!nombre) throw errorPublico_('Escribe tu nombre.');
    if (!CORREO_VALIDO_.test(correo)) throw errorPublico_('Escribe un correo válido.');

    // Tope por hora (global): evita que alguien llene tu bandeja.
    const cache = CacheService.getScriptCache();
    const claveHora = 'solicitudes_' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH');
    const enEstaHora = Number(cache.get(claveHora) || 0);
    if (enEstaHora >= TOPES_SOLICITUDES_.POR_HORA) {
      throw errorPublico_('Hay demasiadas solicitudes ahora mismo. Inténtalo más tarde.');
    }

    const bloqueo = LockService.getScriptLock();
    if (!bloqueo.tryLock(10000)) throw errorPublico_('Hay mucha actividad. Inténtalo otra vez en un momento.');

    let tokenNuevo;

    try {
      const hoja = hojaSolicitudes_();
      const filas = hoja.getLastRow() > 1 ? hoja.getRange(2, 1, hoja.getLastRow() - 1, 6).getValues() : [];
      const ahora = Date.now();
      const caducidad = TOPES_SOLICITUDES_.CADUCA_DIAS * 24 * 3600 * 1000;

      const pendientes = filas.filter(f => String(f[5]) === 'PENDIENTE' && ahora - new Date(f[0]).getTime() < caducidad);
      const ultimas24h = filas.filter(f => ahora - new Date(f[0]).getTime() < 24 * 3600 * 1000);

      if (pendientes.some(f => String(f[3]).trim().toLowerCase() === correo)) {
        throw errorPublico_('Ya hay una solicitud pendiente con ese correo. Espera a que la revisen.');
      }
      if (pendientes.length >= TOPES_SOLICITUDES_.PENDIENTES_MAX || ultimas24h.length >= TOPES_SOLICITUDES_.POR_DIA) {
        throw errorPublico_('Hay demasiadas solicitudes ahora mismo. Inténtalo más tarde.');
      }

      // 's' delante para que Sheets nunca lo tome por un número.
      tokenNuevo = 's' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 23);

      hoja.appendRow([new Date(), tokenNuevo, celdaSegura_(nombre), celdaSegura_(correo), celdaSegura_(mensaje), 'PENDIENTE', '']);
      cache.put(claveHora, String(enEstaHora + 1), 3600);

    } finally {
      bloqueo.releaseLock();
    }

    // Aviso para ti, con el enlace secreto.
    const url = urlWeb_();
    enviarCorreo_(
      Session.getEffectiveUser().getEmail(),
      'Augustinus: solicitud de acceso de ' + nombre,
      'Nueva solicitud de acceso a Augustinus\n\n' +
      'Nombre: ' + nombre + '\n' +
      'Correo: ' + correo + '\n' +
      'Mensaje: ' + (mensaje || '(sin mensaje)') + '\n\n' +
      (url
        ? 'Para aprobarla o rechazarla, abre este enlace:\n' + url + '?aprobar=' + tokenNuevo + '\n\n'
        : 'La web no está publicada: aprueba la solicitud desde la hoja SOLICITUDES_ACCESO.\n\n') +
      'El enlace caduca en ' + TOPES_SOLICITUDES_.CADUCA_DIAS + ' días. No lo reenvíes: quien lo tenga puede resolver la solicitud.',
      { replyTo: correo }
    );

    return { ok: true, mensaje: 'Solicitud enviada. Si la aprueban, recibirás tu código en ' + correo + '.' };

  } catch (error) {
    if (error.esPublico) throw error;
    console.error('SOLICITUD: ' + error.message);
    throw new Error('No se pudo enviar la solicitud. Inténtalo más tarde.');
  }
}


function buscarSolicitud_(token) {
  if (!/^s[0-9a-f]{23}$/.test(String(token || ''))) { Utilities.sleep(1500); return null; }

  const hoja = hojaSolicitudes_();

  if (hoja.getLastRow() > 1) {
    const filas = hoja.getRange(2, 1, hoja.getLastRow() - 1, 7).getValues();

    for (let i = 0; i < filas.length; i++) {
      if (String(filas[i][1]) === token) {
        return {
          fila: i + 2,
          fecha: new Date(filas[i][0]),
          nombre: String(filas[i][2]).trim(),
          correo: String(filas[i][3]).trim(),
          mensaje: String(filas[i][4]).trim(),
          estado: String(filas[i][5])
        };
      }
    }
  }

  Utilities.sleep(1500); // frena los intentos a ciegas
  return null;
}


function nombreLibre_(nombre, invitados) {
  const usados = Object.keys(invitados).map(c => invitados[c].nombre.toLowerCase());
  let candidato = nombre;
  let n = 2;

  while (usados.indexOf(candidato.toLowerCase()) !== -1) candidato = nombre + ' ' + (n++);

  return candidato;
}


/**
 * Aprueba o rechaza una solicitud. La protege el token secreto del enlace
 * del correo (decision: 'aprobar' | 'rechazar').
 */
function webResolverSolicitud(token, decision) {
  try {
    // Primero se comprueba el enlace SIN bloqueo (un enlace falso espera 1,5 s y no bloquea a nadie).
    if (!buscarSolicitud_(String(token || ''))) throw errorPublico_('El enlace no es válido.');

    const bloqueo = LockService.getScriptLock();
    if (!bloqueo.tryLock(10000)) throw errorPublico_('Hay mucha actividad. Inténtalo otra vez en un momento.');

    try {
      const s = buscarSolicitud_(String(token || ''));
      if (!s) throw errorPublico_('El enlace no es válido.');
      if (s.estado !== 'PENDIENTE') throw errorPublico_('Esta solicitud ya se resolvió (' + s.estado.toLowerCase() + ').');

      const hoja = hojaSolicitudes_();

      if (Date.now() - s.fecha.getTime() > TOPES_SOLICITUDES_.CADUCA_DIAS * 24 * 3600 * 1000) {
        hoja.getRange(s.fila, 6, 1, 2).setValues([['CADUCADA', new Date()]]);
        throw errorPublico_('La solicitud ha caducado. Si sigue interesado, que la envíe de nuevo.');
      }

      if (decision === 'rechazar') {
        hoja.getRange(s.fila, 6, 1, 2).setValues([['RECHAZADA', new Date()]]);
        return { estado: 'RECHAZADA', nombre: s.nombre };
      }

      if (decision !== 'aprobar') throw errorPublico_('Acción no válida.');

      const invitados = leerInvitados_();
      const nombre = nombreLibre_(s.nombre, invitados);
      const codigo = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 14);

      invitados[codigo] = {
        nombre: nombre,
        correo: s.correo,
        alta: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')
      };
      guardarInvitados_(invitados);

      hoja.getRange(s.fila, 6, 1, 2).setValues([['APROBADA', new Date()]]);

      const url = urlWeb_();
      const enviado = enviarCorreo_(
        s.correo,
        'Tu acceso a Augustinus',
        'Hola ' + s.nombre + ',\n\n' +
        'Tu solicitud de acceso a Augustinus (diccionario de san Agustín) ha sido aprobada.\n\n' +
        (url ? 'Dirección: ' + url + '\n' : '') +
        'Tu código de acceso: ' + codigo + '\n\n' +
        'El código es personal: no lo compartas. Para poder gestionar el servicio, se anotan las búsquedas y lecturas de cada lector.'
      );

      return { estado: 'APROBADA', nombre: nombre, correo: s.correo, codigo: codigo, correoEnviado: enviado };

    } finally {
      bloqueo.releaseLock();
    }

  } catch (error) {
    if (error.esPublico) throw error;
    console.error('RESOLVER SOLICITUD: ' + error.message);
    throw new Error('No se pudo completar la operación. Inténtalo de nuevo.');
  }
}


/**
 * Página que se abre desde el enlace del correo. Solo MUESTRA la solicitud:
 * aprobar o rechazar exige pulsar un botón (así un escáner de correo que abra
 * el enlace no aprueba nada). Todo lo que escribió el solicitante va escapado.
 */
function paginaAprobacion_(token) {
  const s = buscarSolicitud_(token);
  let cuerpo;

  if (!s) {
    cuerpo = '<h1>Enlace no válido</h1><p>Esta solicitud no existe o el enlace es incorrecto.</p>';
  } else if (s.estado !== 'PENDIENTE') {
    cuerpo = '<h1>Solicitud ya resuelta</h1><p>Estado: ' + escHtml_(s.estado.toLowerCase()) + '.</p>';
  } else {
    cuerpo =
      '<h1>Solicitud de acceso</h1>' +
      '<dl><dt>Nombre</dt><dd>' + escHtml_(s.nombre) + '</dd>' +
      '<dt>Correo</dt><dd>' + escHtml_(s.correo) + '</dd>' +
      '<dt>Mensaje</dt><dd class="msg">' + escHtml_(s.mensaje || '(sin mensaje)') + '</dd></dl>' +
      '<div id="botones"><button class="ok" onclick="resolver(\'aprobar\')">Aprobar y enviar código</button>' +
      '<button class="no" onclick="resolver(\'rechazar\')">Rechazar</button></div>' +
      '<p id="resultado"></p>' +
      '<script>' +
      'const TOKEN = ' + JSON.stringify(token) + ';' +
      'function resolver(decision) {' +
      '  document.querySelectorAll("button").forEach(b => b.disabled = true);' +
      '  google.script.run.withSuccessHandler(r => {' +
      '    const t = document.getElementById("resultado");' +
      '    if (r.estado === "APROBADA") {' +
      '      t.textContent = "Aprobada. " + (r.correoEnviado ? "Se ha enviado el código a " + r.correo + "." : "No se pudo enviar el correo: dale tú este código: " + r.codigo);' +
      '    } else { t.textContent = "Solicitud rechazada."; }' +
      '    document.getElementById("botones").style.display = "none";' +
      '  }).withFailureHandler(e => {' +
      '    document.getElementById("resultado").textContent = (e && e.message) || "Ha ocurrido un error.";' +
      '  }).webResolverSolicitud(TOKEN, decision);' +
      '}' +
      '</script>';
  }

  return HtmlService.createHtmlOutput(
    '<!DOCTYPE html><html><head><base target="_blank"><meta charset="utf-8">' +
    '<style>' +
    ':root{color-scheme:light dark}' +
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:520px;margin:0 auto;padding:24px 18px;line-height:1.5}' +
    'h1{font-size:22px;margin:0 0 16px}dt{font-size:12px;text-transform:uppercase;letter-spacing:.06em;opacity:.65;margin-top:14px}' +
    'dd{margin:2px 0 0;overflow-wrap:anywhere}.msg{white-space:pre-wrap}' +
    'button{font:inherit;font-weight:600;border:0;border-radius:12px;padding:13px 18px;margin:22px 10px 0 0;cursor:pointer}' +
    '.ok{background:#12694a;color:#fff}.no{background:#e6e9e7;color:#121816}button:disabled{opacity:.5}' +
    '#resultado{margin-top:18px;font-weight:600}' +
    '</style></head><body>' + cuerpo + '</body></html>'
  )
    .setTitle('Augustinus · Solicitud de acceso')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}


// ============================================================
// PANEL DEL ADMINISTRADOR
// ============================================================
//
// Solo lo ves tú. Se abre con  <dirección de la web>?panel=1  con tu cuenta de Google
// (o desde la dirección de prueba /dev).
// Si lo abre cualquier otra persona, se le sirve el Lector normal, y las
// funciones panel* están protegidas: solo funcionan si eres tú.

function panelPagina_() {
  return conIcono_(HtmlService.createTemplateFromFile('Panel').evaluate() // v2.0: plantilla (incluye Comun.html)
    .setTitle('Augustinus · Panel')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover'));
}

/** Todo lo que muestra el panel, en una sola llamada. dias: 7, 30 o 90. */
function panelDatos(dias) {
  soloPropietario_();

  dias = Math.min(90, Math.max(1, Number(dias) || 30));

  const zona = Session.getScriptTimeZone();
  const ahora = Date.now();
  const desde = ahora - dias * 24 * 3600 * 1000;

  // Nombre de cada obra, para mostrar títulos en vez de códigos.
  const obras = {};
  try { obras_().forEach(o => { obras[o.slug] = o.titulo; }); } catch (e) { /* sin nombres de obras */ }

  // Actividad reciente (como mucho las últimas 8000 acciones).
  volcarActividad_(); // v2.3: incluye lo que aún estaba en la caché
  const hojaActividad = libro_().getSheetByName(HOJA_ACTIVIDAD_);
  let filas = [];

  if (hojaActividad && hojaActividad.getLastRow() > 1) {
    const n = Math.min(hojaActividad.getLastRow() - 1, 8000);
    filas = hojaActividad.getRange(hojaActividad.getLastRow() - n + 1, 1, n, 5).getValues();
  }

  const vacio = () => ({ entradas: 0, busquedas: 0, lecturas: 0, fichas: 0, acciones: 0, dispositivos: {}, ultima: 0 });
  const porLector = {};
  const porDia = {};
  const busquedas = {};
  const lecturasObra = {};
  const eventos = [];

  filas.forEach(f => {
    const fecha = new Date(f[0]);
    if (isNaN(fecha) || fecha.getTime() < desde) return;

    const lector = String(f[1]).trim();
    const accion = String(f[2]);
    const detalle = String(f[3]).trim();
    const dispositivo = String(f[4]).trim();

    const r = porLector[lector] = porLector[lector] || vacio();

    r.acciones++;
    if (accion === 'entrar') r.entradas++;
    else if (accion === 'buscar') r.busquedas++;
    else if (accion === 'leer') r.lecturas++;
    else if (accion === 'ficha') r.fichas++;

    r.dispositivos[dispositivo] = true;
    r.ultima = Math.max(r.ultima, fecha.getTime());

    const dia = Utilities.formatDate(fecha, zona, 'yyyy-MM-dd');
    porDia[dia] = (porDia[dia] || 0) + 1;

    let texto = detalle;

    if (accion === 'buscar') {
      const clave = detalle.toLowerCase();
      if (clave) busquedas[clave] = (busquedas[clave] || 0) + 1;

    } else if (accion === 'leer') {
      const partes = detalle.split(' #');
      lecturasObra[partes[0]] = (lecturasObra[partes[0]] || 0) + 1;
      texto = (obras[partes[0]] || partes[0]) + (partes[1] ? ' · párrafo ' + partes[1] : '');
    }

    eventos.push({ t: fecha.getTime(), lector: lector, accion: accion, detalle: texto, dispositivo: dispositivo });
  });

  // Actividad por día (todos los días del periodo, también los vacíos).
  const serie = [];
  for (let k = dias - 1; k >= 0; k--) {
    const dia = Utilities.formatDate(new Date(ahora - k * 24 * 3600 * 1000), zona, 'yyyy-MM-dd');
    serie.push({ dia: dia, n: porDia[dia] || 0 });
  }

  // Lectores con acceso y sus cifras.
  const invitados = leerInvitados_();
  const lectores = Object.keys(invitados).map(codigo => {
    const v = invitados[codigo];
    const r = porLector[v.nombre] || vacio();

    return {
      nombre: v.nombre, correo: v.correo || '', alta: v.alta || '', codigo: codigo,
      entradas: r.entradas, busquedas: r.busquedas, lecturas: r.lecturas, fichas: r.fichas, rol: v.rol || 'lector',
      acciones: r.acciones, dispositivos: Object.keys(r.dispositivos), ultima: r.ultima
    };
  });

  const suma = campo => lectores.reduce((total, l) => total + l[campo], 0);

  const clasificar = (mapa, nombreDe) => Object.keys(mapa)
    .map(k => ({ texto: nombreDe(k), n: mapa[k] }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 10);

  // Solicitudes de acceso.
  const hojaSol = hojaSolicitudes_();
  const filasSol = hojaSol.getLastRow() > 1 ? hojaSol.getRange(2, 1, hojaSol.getLastRow() - 1, 7).getValues() : [];
  const caducidad = TOPES_SOLICITUDES_.CADUCA_DIAS * 24 * 3600 * 1000;

  const solicitudes = filasSol.map(f => ({
    t: new Date(f[0]).getTime(),
    token: String(f[1]),
    nombre: String(f[2]).trim(),
    correo: String(f[3]).trim(),
    mensaje: String(f[4]).trim(),
    estado: String(f[5]),
    resuelta: f[6] ? new Date(f[6]).getTime() : 0
  }));

  let correoDisponible = -1;
  try { correoDisponible = MailApp.getRemainingDailyQuota(); } catch (e) { /* sin permiso de correo */ }

  return {
    dias: dias,
    generado: ahora,
    lectores: lectores,
    totales: {
      lectores: lectores.length,
      activos: lectores.filter(l => l.acciones > 0).length,
      acciones: suma('acciones'),
      busquedas: suma('busquedas'),
      lecturas: suma('lecturas'),
      fichas: suma('fichas')
    },
    serie: serie,
    topBusquedas: clasificar(busquedas, k => k),
    topObras: clasificar(lecturasObra, id => obras[id] || id),
    eventos: eventos.sort((a, b) => b.t - a.t).slice(0, 500),
    pendientes: solicitudes.filter(x => x.estado === 'PENDIENTE' && ahora - x.t < caducidad).sort((a, b) => b.t - a.t),
    resueltas: solicitudes.filter(x => x.estado !== 'PENDIENTE').sort((a, b) => b.resuelta - a.resuelta).slice(0, 15),
    sugerencias: sugerenciasPanel_(), // v2.4
    correoDisponible: correoDisponible
  };
}

/** v2.4: las últimas 200 sugerencias para el panel. */
function sugerenciasPanel_() {
  try {
    return leerSugerencias_().sort((a, b) => b.t - a.t).slice(0, 200).map(x => ({
      fila: x.fila, t: x.t, lector: x.lector, tipo: x.tipo, texto: x.texto, estado: x.estado,
      respuesta: x.respuesta, respondida: x.respondida, vista: x.vista
    }));
  } catch (e) {
    console.error('Sugerencias para el panel: ' + e.message);
    return [];
  }
}


/** Crea el acceso de una persona desde el panel (y, si quieres, le envía el código por correo). */
function panelInvitar(nombre, correo, enviar) {
  soloPropietario_();

  nombre = limpiarLinea_(nombre, 60);
  correo = limpiarLinea_(correo, 120).toLowerCase();

  if (!nombre) throw new Error('Escribe el nombre.');
  if (correo && !CORREO_VALIDO_.test(correo)) throw new Error('El correo no es válido.');
  if (enviar && !correo) throw new Error('Para enviarlo por correo, escribe su correo.');

  const bloqueo = LockService.getScriptLock();
  if (!bloqueo.tryLock(10000)) throw new Error('Hay mucha actividad. Inténtalo otra vez en un momento.');

  try {
    const invitados = leerInvitados_();

    if (Object.keys(invitados).some(c => invitados[c].nombre.toLowerCase() === nombre.toLowerCase())) {
      throw new Error('Ya hay un lector llamado «' + nombre + '». Usa otro nombre.');
    }

    const codigo = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 14);

    invitados[codigo] = {
      nombre: nombre,
      correo: correo,
      alta: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')
    };
    guardarInvitados_(invitados);

    const enviado = enviar ? enviarCorreo_(correo, 'Tu acceso a Augustinus', correoCodigo_(nombre, codigo)) : false;

    return { nombre: nombre, codigo: codigo, correoEnviado: enviado };

  } finally {
    bloqueo.releaseLock();
  }
}


/** Quita el acceso a una persona. Su código deja de valer al instante. */
function panelRevocar(nombre) {
  soloPropietario_();

  const buscado = limpiarLinea_(nombre, 60).toLowerCase();

  const bloqueo = LockService.getScriptLock();
  if (!bloqueo.tryLock(10000)) throw new Error('Hay mucha actividad. Inténtalo otra vez en un momento.');

  try {
    const invitados = leerInvitados_();
    const codigos = Object.keys(invitados).filter(c => invitados[c].nombre.toLowerCase() === buscado);

    if (!codigos.length) throw new Error('No hay ningún lector con ese nombre.');

    codigos.forEach(c => delete invitados[c]);
    guardarInvitados_(invitados);

    return { ok: true };

  } finally {
    bloqueo.releaseLock();
  }
}


/** Reenvía su código a un lector (si se guardó su correo). */
function panelEnviarCodigo(nombre) {
  soloPropietario_();

  const buscado = limpiarLinea_(nombre, 60).toLowerCase();
  const invitados = leerInvitados_();
  const codigo = Object.keys(invitados).find(c => invitados[c].nombre.toLowerCase() === buscado);

  if (!codigo) throw new Error('No hay ningún lector con ese nombre.');
  if (!invitados[codigo].correo) throw new Error('No tengo el correo de esta persona.');

  const enviado = enviarCorreo_(invitados[codigo].correo, 'Tu acceso a Augustinus',
    correoCodigo_(invitados[codigo].nombre, codigo));

  if (!enviado) throw new Error('No se pudo enviar el correo (¿has dado el permiso con autorizarCorreo?).');

  return { ok: true, correo: invitados[codigo].correo };
}


/** Aprueba o rechaza una solicitud desde el panel. */
function panelResolver(token, decision) {
  soloPropietario_();
  return webResolverSolicitud(token, decision);
}


// ============================================================
// PANEL: DICCIONARIO Y BASE DE DATOS
// ============================================================

/** Todo lo de la pestaña «Diccionario» del panel: cifras, pendientes y fichas. */
function panelDiccionario() {
  soloPropietario_();
  const r = { generado: Date.now(), avisos: [], estadisticas: null, pendientes: [], fichas: [], config: {} };
  const props = PropertiesService.getScriptProperties();

  r.config = {
    neon: bdConfigurada_(),
    gemini: !!props.getProperty('GEMINI_API_KEY'),
    fichasDia: AUGUSTINUS.FICHAS_DIA,
    modeloFicha: props.getProperty('AUGUSTINUS_MODELO_FICHA') || AUGUSTINUS.MODELO_TEXTO,
    propietarios: Object.keys(leerInvitados_()).filter(c => leerInvitados_()[c].rol === 'propietario').length
  };

  if (!r.config.neon) { r.avisos.push('Falta NEON_URL en las Propiedades del script.'); return r; }

  try {
    const [est, pend, fichas] = sqlVarias_([[SQL_.ESTADISTICAS, []], [SQL_.PANEL_PENDIENTES, []], [SQL_.ENTRADAS, []]]);
    const e = est[0].j || {};
    r.estadisticas = {
      obras: Number(e.obras || 0), parrafos: Number(e.parrafos || 0), vectores: Number(e.vectores || 0),
      conceptos: Number(e.conceptos || 0), fichas: Number(e.fichas || 0), pendientes: Number(e.pendientes || 0),
      bytes: Number(e.bytes || 0)
    };
    r.pendientes = (pend[0].j || []).map(p => ({ clave: p.clave, consulta: p.consulta, veces: Number(p.veces || 0),
      lectores: p.lectores || [], ultima: p.ultima ? new Date(p.ultima).getTime() : 0 }));
    r.fichas = (fichas[0].j || []).map(f => ({ clave: f.clave, nombre: f.nombre, pasajes: Number(f.pasajes || 0),
      consultas: Number(f.consultas || 0), creada: f.creada ? new Date(f.creada).getTime() : 0 }));
  } catch (error) {
    r.avisos.push('Neon: ' + error.message);
  }

  try { r.cola = estadoCola_(); } catch (error) { r.cola = null; r.avisos.push('Lote: ' + error.message); }

  if (r.estadisticas) {
    const s = r.estadisticas;
    if (!s.parrafos) r.avisos.push('La base de datos no tiene párrafos: ejecuta npm run cargar en tu ordenador.');
    else if (s.vectores < s.parrafos * AUGUSTINUS.COBERTURA_VECTORES) r.avisos.push('Vectores: ' + Math.floor(s.vectores / s.parrafos * 100) +
      ' %. Hasta el ' + Math.round(AUGUSTINUS.COBERTURA_VECTORES * 100) + ' %, las fichas eligen los párrafos solo por palabras.');
    if (s.bytes > 850e6) r.avisos.push('La base de datos ocupa ' + Math.round(s.bytes / 1e6) + ' MB: cerca del límite gratuito de Neon (1 GB).');
  }
  if (!r.config.gemini) r.avisos.push('Falta GEMINI_API_KEY: sin ella no se pueden preparar fichas.');
  if (!r.config.propietarios) r.avisos.push('Aún no tienes código de propietario: créalo abajo para preparar fichas desde el móvil.');
  return r;
}


/** Prepara una ficha desde el panel, o rehace la de una entrada (clave) conservando sus términos. */
function panelGenerarFicha(consulta, claveRehacer) {
  soloPropietario_();
  return generarFicha_(String(consulta || '').slice(0, 120), { clave: String(claveRehacer || '').slice(0, 80) });
}


/** Pide (o rehace) el estudio a fondo de una entrada desde el panel. */
function panelPedirEstudio(clave) {
  soloPropietario_();
  return pedirEstudio_(String(clave || '').slice(0, 80));
}


/** Borra una ficha (y su concepto). La palabra se puede volver a preparar cuando quieras. */
function panelBorrarFicha(clave) {
  soloPropietario_();
  const r = sql_(SQL_.BORRAR_FICHA, [String(clave || '').slice(0, 80)]);
  olvidarCache_([CLAVE_ENTRADAS_]);
  return { borradas: r.length };
}


/** Quita una palabra de la lista de pendientes sin preparar su ficha. */
function panelDescartarPendiente(clave) {
  soloPropietario_();
  sql_(SQL_.QUITAR_PENDIENTES, ['{"' + claveDe_(clave).replace(/"/g, '') + '"}']);
  return { ok: true };
}


/** Crea tu código de PROPIETARIO (el que prepara fichas con Gemini) y lo devuelve. */
function panelCrearMiCodigo() {
  soloPropietario_();
  return crearCodigoPropietario_();
}


function crearCodigoPropietario_() {
  const bloqueo = LockService.getScriptLock();
  if (!bloqueo.tryLock(10000)) throw new Error('Hay mucha actividad. Inténtalo otra vez en un momento.');

  try {
    const invitados = leerInvitados_();
    const codigo = 'p' + (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 17);
    invitados[codigo] = {
      nombre: nombreLibre_('Yo (propietario)', invitados),
      rol: 'propietario',
      alta: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')
    };
    guardarInvitados_(invitados);
    return { codigo: codigo, nombre: invitados[codigo].nombre };
  } finally {
    bloqueo.releaseLock();
  }
}


/**
 * DESDE EL EDITOR: crea tu código de propietario (prepara fichas con Gemini).
 * Lo verás en el «Registro de ejecución». Guárdalo como una contraseña.
 */
function crearMiCodigo() {
  soloPropietario_();
  const r = crearCodigoPropietario_();
  Logger.log('TU CÓDIGO DE PROPIETARIO: ' + r.codigo +
    '\nÚsalo para entrar en la web desde tu móvil y tu ordenador. Con él se preparan fichas con tu Gemini: no lo compartas.' +
    '\nPuedes quitarlo cuando quieras desde el Panel (Lectores › «' + r.nombre + '»).');
}



function correoCodigo_(nombre, codigo) {
  const url = urlWeb_();

  return 'Hola ' + nombre + ',\n\n' +
    'Tu acceso a Augustinus (diccionario de san Agustín) está listo.\n\n' +
    (url ? 'Dirección: ' + url + '\n' : '') +
    'Tu código de acceso: ' + codigo + '\n\n' +
    'El código es personal: no lo compartas. Para poder gestionar el servicio, se anotan las búsquedas y lecturas de cada lector.';
}

// ============================================================
// SOLO PARA TI (ejecútalas desde el editor)
// ============================================================

const TROZO_INVITADOS_ = 3000;

/** Lectores con acceso. Se guardan en varios «trozos» para no toparse con el límite de 9 KB por propiedad. */
function leerInvitados_() {
  for (let intento = 0; intento < 2; intento++) {
    try {
      const todas = PropertiesService.getScriptProperties().getProperties();
      const n = Number(todas.LECTURA_INVITADOS_N || 0);
      let texto = '';

      if (n > 0) {
        for (let i = 0; i < n; i++) texto += todas['LECTURA_INVITADOS_' + i] || '';
      } else {
        texto = todas.LECTURA_INVITADOS || '{}'; // formato antiguo (un solo trozo)
      }

      return JSON.parse(texto || '{}');

    } catch (e) {
      Utilities.sleep(300); // puede estar guardándose en este instante
    }
  }

  return {};
}


function guardarInvitados_(mapa) {
  const propiedades = PropertiesService.getScriptProperties();
  const texto = JSON.stringify(mapa);
  const nuevos = {};
  let n = 0;
  let i = 0;

  while (i < texto.length) {
    let fin = Math.min(i + TROZO_INVITADOS_, texto.length);
    const c = texto.charCodeAt(fin - 1);

    if (fin < texto.length && c >= 0xD800 && c <= 0xDBFF) fin--; // no partir un emoji
    nuevos['LECTURA_INVITADOS_' + (n++)] = texto.slice(i, fin);
    i = fin;
  }

  const antes = Number(propiedades.getProperty('LECTURA_INVITADOS_N') || 0);
  nuevos.LECTURA_INVITADOS_N = String(n);

  propiedades.setProperties(nuevos);

  for (let k = n; k < antes; k++) propiedades.deleteProperty('LECTURA_INVITADOS_' + k);
  propiedades.deleteProperty('LECTURA_INVITADOS');
}


/**
 * DA ACCESO A UNA PERSONA.
 * 1) Cambia el nombre de la línea NOMBRE.  2) Ejecuta la función.
 * 3) Envía a esa persona el código que sale en el registro de ejecución.
 */
function invitarLector() {
  const NOMBRE = 'Escribe aquí el nombre'; // ← cámbialo antes de ejecutar

  soloPropietario_();

  const nombre = String(NOMBRE).trim();
  if (!nombre || nombre === 'Escribe aquí el nombre') {
    throw new Error('Cambia NOMBRE por el nombre de la persona y vuelve a ejecutar.');
  }

  const invitados = leerInvitados_();
  const existe = Object.keys(invitados).some(c => invitados[c].nombre.toLowerCase() === nombre.toLowerCase());
  if (existe) throw new Error('Ya hay un lector llamado «' + nombre + '». Usa otro nombre o revoca antes el anterior.');

  const codigo = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 14);

  invitados[codigo] = {
    nombre: nombre,
    alta: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')
  };
  guardarInvitados_(invitados);

  Logger.log('ACCESO PARA ' + nombre + ': ' + codigo +
    '\nEnvíale solo este código y la dirección de la web. Es personal: que no lo comparta.');
}


/**
 * QUITA EL ACCESO A UNA PERSONA. Su código deja de valer al instante
 * y los de los demás no cambian. Cambia NOMBRE y ejecuta.
 */
function revocarLector() {
  const NOMBRE = 'Escribe aquí el nombre'; // ← cámbialo antes de ejecutar

  soloPropietario_();

  const buscado = String(NOMBRE).trim().toLowerCase();
  const invitados = leerInvitados_();
  const codigos = Object.keys(invitados).filter(c => invitados[c].nombre.toLowerCase() === buscado);

  if (!codigos.length) {
    throw new Error('No hay ningún lector con ese nombre. Ejecuta listarLectores para ver los nombres.');
  }

  codigos.forEach(c => delete invitados[c]);
  guardarInvitados_(invitados);

  Logger.log('Acceso retirado a «' + String(NOMBRE).trim() + '». Su código ya no funciona.');
}


/** Dispositivos distintos que ha usado cada lector en los últimos 30 días, según la hoja de actividad. */
function dispositivosPorLector_() {
  volcarActividad_(); // v2.3
  const hoja = libro_().getSheetByName(HOJA_ACTIVIDAD_);
  const mapa = {};

  if (!hoja || hoja.getLastRow() < 2) return mapa;

  const desde = Date.now() - 30 * 24 * 3600 * 1000;

  hoja.getRange(2, 1, hoja.getLastRow() - 1, 5).getValues().forEach(f => {
    const fecha = new Date(f[0]);
    if (isNaN(fecha) || fecha.getTime() < desde) return;
    (mapa[f[1]] = mapa[f[1]] || {})[f[4]] = true;
  });

  return mapa;
}


/** Muestra quién tiene acceso (y su código, por si hay que reenviarlo). */
function listarLectores() {
  soloPropietario_();

  const invitados = leerInvitados_();
  const dispositivos = dispositivosPorLector_();

  const filas = Object.keys(invitados).map(c => {
    const n = Object.keys(dispositivos[invitados[c].nombre] || {}).length;
    return invitados[c].nombre + ' · desde ' + invitados[c].alta +
      ' · ' + n + ' dispositivo(s) este mes' + (n > 3 ? ' ⚠ ¿código compartido?' : '') +
      ' · código ' + c;
  });

  Logger.log(filas.length
    ? 'LECTORES CON ACCESO (' + filas.length + '):\n' + filas.join('\n')
    : 'Nadie tiene acceso todavía.');
}


/** Qué ha hecho cada lector en los últimos 30 días. El detalle completo está en la hoja ACTIVIDAD_LECTORES. */
function resumenActividad() {
  soloPropietario_();
  volcarActividad_(); // v2.3

  const hoja = libro_().getSheetByName(HOJA_ACTIVIDAD_);

  if (!hoja || hoja.getLastRow() < 2) {
    Logger.log('Todavía no hay actividad registrada.');
    return;
  }

  const desde = Date.now() - 30 * 24 * 3600 * 1000;
  const zona = Session.getScriptTimeZone();
  const porLector = {};

  hoja.getRange(2, 1, hoja.getLastRow() - 1, 5).getValues().forEach(f => {
    const fecha = new Date(f[0]);
    if (isNaN(fecha) || fecha.getTime() < desde) return;

    const r = porLector[f[1]] = porLector[f[1]] ||
      { entradas: 0, busquedas: 0, lecturas: 0, fichas: 0, dispositivos: {}, ultima: fecha };

    if (f[2] === 'entrar') r.entradas++;
    else if (f[2] === 'buscar') r.busquedas++;
    else if (f[2] === 'leer') r.lecturas++;
    else if (f[2] === 'ficha') r.fichas++;

    r.dispositivos[f[4]] = true;
    if (fecha > r.ultima) r.ultima = fecha;
  });

  const lineas = Object.keys(porLector).sort().map(nombre => {
    const r = porLector[nombre];
    const n = Object.keys(r.dispositivos).length;

    return nombre + ': ' + r.entradas + ' entradas · ' + r.busquedas + ' búsquedas · ' + r.lecturas +
      ' párrafos leídos · ' + r.fichas + ' fichas · ' + n + ' dispositivo(s)' +
      (n > 3 ? ' ⚠' : '') + ' · última ' + Utilities.formatDate(r.ultima, zona, 'yyyy-MM-dd HH:mm');
  });

  Logger.log('ACTIVIDAD DE LOS ÚLTIMOS 30 DÍAS\n' + (lineas.length ? lineas.join('\n') : 'Sin actividad.'));
}


/** Ejecútala UNA VEZ desde el editor: Google te pedirá el permiso para enviar correos. */
function autorizarCorreo() {
  soloPropietario_();
  Logger.log('Permiso de correo concedido. Envíos disponibles hoy: ' + MailApp.getRemainingDailyQuota() +
    '\nAhora publica una nueva versión de la aplicación web.');
}


/** Muestra las solicitudes pendientes y su enlace (por si no te llegó el correo). */
function listarSolicitudes() {
  soloPropietario_();

  const hoja = hojaSolicitudes_();
  const url = urlWeb_();

  const filas = hoja.getLastRow() > 1 ? hoja.getRange(2, 1, hoja.getLastRow() - 1, 7).getValues() : [];
  const pendientes = filas.filter(f => String(f[5]) === 'PENDIENTE').map(f =>
    String(f[2]).trim() + ' <' + String(f[3]).trim() + '> · ' +
    Utilities.formatDate(new Date(f[0]), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') +
    (url ? '\n   ' + url + '?aprobar=' + f[1] : ''));

  Logger.log(pendientes.length
    ? 'SOLICITUDES PENDIENTES (' + pendientes.length + '):\n' + pendientes.join('\n')
    : 'No hay solicitudes pendientes.');
}


/** Comprueba que el proyecto está bien configurado. Ejecútala desde el editor. */
function comprobarLector() {
  soloPropietario_();

  const propiedades = PropertiesService.getScriptProperties();
  const informe = [];

  informe.push((bdConfigurada_() ? 'OK     ' : 'FALTA  ') + 'NEON_URL (cadena de conexión de Neon)');
  informe.push((propiedades.getProperty('GEMINI_API_KEY') ? 'OK     ' : 'FALTA  ') + 'GEMINI_API_KEY (solo para preparar fichas)');

  const invitados = leerInvitados_();
  const propietarios = Object.keys(invitados).filter(c => invitados[c].rol === 'propietario').length;
  informe.push(propietarios ? 'OK     ' + propietarios + ' código(s) de propietario' : 'AVISO  sin código de propietario: ejecuta crearMiCodigo');
  informe.push('OK     ' + (Object.keys(invitados).length - propietarios) + ' lector(es) con acceso');

  try {
    informe.push('OK     Hoja de cálculo: ' + libro_().getName());
  } catch (error) {
    informe.push('FALLA  Hoja de cálculo: ' + error.message + ' (crea el proyecto desde una hoja: Extensiones › Apps Script)');
  }

  informe.push(propiedades.getProperty('LECTURA_URL')
    ? 'OK     Dirección pública guardada'
    : 'AVISO  abre la web una vez en una ventana de incógnito para que se guarde su dirección pública');

  try {
    informe.push('OK     Correo: ' + MailApp.getRemainingDailyQuota() + ' envíos disponibles hoy');
  } catch (error) {
    informe.push('FALLA  Correo: ' + error.message + ' (ejecuta autorizarCorreo)');
  }

  if (bdConfigurada_()) {
    try {
      const e = sqlUno_(SQL_.ESTADISTICAS, []) || {};
      informe.push('OK     Neon responde: ' + e.obras + ' obras, ' + e.parrafos + ' párrafos, ' + e.vectores + ' con vector, ' +
        e.fichas + ' fichas, ' + Math.round(Number(e.bytes || 0) / 1e6) + ' MB');
    } catch (error) {
      informe.push('FALLA  Neon: ' + error.message + (/does not exist/.test(error.message) ? ' (ejecuta npm run cargar en tu ordenador)' : ''));
    }
  }

  Logger.log(informe.join('\n'));
}



/**
 * Comprueba que todas las funciones públicas están protegidas.
 * Debe decir «Todo en orden». Si lista alguna, casi siempre es que
 * lectura.gs no es el último archivo de la lista: arrástralo al final.
 */
function auditarFunciones() {
  soloPropietario_();

  const global = typeof globalThis !== 'undefined' ? globalThis : this;

  const sinProteger = Object.keys(global).filter(k => {
    try {
      return typeof global[k] === 'function' && !/_$/.test(k) &&
        FUNCIONES_LIBRES_.indexOf(k) === -1 && !global[k].protegida_;
    } catch (e) { return false; }
  }).sort();

  Logger.log(sinProteger.length
    ? 'SIN PROTEGER (mueve lectura.gs al final de la lista de archivos y repite):\n' + sinProteger.join('\n')
    : 'Todo en orden: todas las funciones públicas están protegidas.');
}
