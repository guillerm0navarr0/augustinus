/**
 * ============================================================
 * AUGUSTINUS · DICCIONARIO
 * ============================================================
 *
 * Buscar «sacerdocio»:
 *  1. Si ya hay ficha (de «sacerdocio» o de una entrada que la incluye, p. ej.
 *     «sacerdotal» → Sacerdocio), se devuelve al momento: síntesis + párrafos.
 *  2. Si no la hay, se buscan los párrafos por palabras (sin Gemini) y:
 *     · el PROPIETARIO puede prepararla (webGenerarFicha): Gemini amplía el
 *       concepto a sus términos (sacerdote, sacerdotal, orden sacerdotal…),
 *       se buscan párrafos por palabras y por significado, y Gemini escribe la
 *       síntesis citando esos párrafos [n]. Se guarda y ya la ven todos.
 *     · un LECTOR ve los párrafos, y la palabra queda anotada como pendiente
 *       en tu Panel. Los lectores nunca usan Gemini.
 *
 * Todas las consultas devuelven una sola columna jsonb (j).
 */

const SQL_ = {
  // Concepto (por su clave o por un alias) y su ficha con los párrafos, en una sola consulta.
  ENTRADA: `
    with c as (
      select * from conceptos where clave = $1 or $1 = any(alias)
      order by (clave = $1) desc limit 1),
    u as (update fichas set consultas = consultas + 1, ultima = now()
          where clave = (select clave from c) and $2 = 'si' returning 1)
    select jsonb_build_object(
      'concepto', (select jsonb_build_object('clave', clave, 'nombre', nombre, 'descripcion', descripcion,
                     'terminos', to_jsonb(terminos), 'latin', to_jsonb(latin), 'relacionados', to_jsonb(relacionados)) from c),
      'ficha', (select jsonb_build_object('sintesis', f.sintesis, 'modelo', f.modelo, 'creada', f.creada,
                  'pasajes', coalesce((select jsonb_agg(jsonb_build_object(
                      'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'slug', o.slug, 'categoria', o.categoria,
                      'seccion', p.seccion, 'numero', p.numero, 'orden', p.orden, 'texto', left(p.texto, $3))
                    order by array_position(f.pasajes, p.id))
                    from parrafos p join obras o on o.id = p.obra_id where p.id = any(f.pasajes)), '[]'::jsonb))
                from fichas f where f.clave = (select clave from c)),
      'estudio', (select jsonb_build_object('estado', e.estado, 'publicado', e.publicado is not null, 'hecho', e.hecho,
                    'paso', coalesce(jsonb_array_length(e.borrador->'capitulos'), 0),
                    'pasos', coalesce(jsonb_array_length(e.borrador->'plan'), 0))
                  from estudios e where e.clave = (select clave from c)),
      'contado', (select count(*) from u)) as j`,

  // Búsqueda por palabras (lectores y modo «texto exacto»), con variedad de obras.
  TEXTO: `
    with q as (select websearch_to_tsquery('aug_es', $1) as tq),
    c as (select p.id, p.obra_id, ts_rank_cd(p.tsv, q.tq, 32) as s
          from parrafos p, q where p.tsv @@ q.tq order by s desc limit $2),
    d as (select c.*, row_number() over (partition by c.obra_id order by c.s desc) as k from c),
    e as (select * from d where k <= $3 order by s desc limit $4)
    select jsonb_build_object(
      'total', (select count(*) from parrafos p, q where p.tsv @@ q.tq),
      'filas', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'slug', o.slug, 'categoria', o.categoria,
          'seccion', p.seccion, 'numero', p.numero, 'orden', p.orden, 'texto', left(p.texto, $5)) order by e.s desc)
        from e join parrafos p on p.id = e.id join obras o on o.id = p.obra_id), '[]'::jsonb)) as j`,

  // Búsqueda mixta (palabras + significado), solo para preparar fichas.
  MIXTA: `
    with q as (select websearch_to_tsquery('aug_es', $1) as tq),
    lex as (select id, row_number() over (order by s desc) as r from (
              select p.id, ts_rank_cd(p.tsv, q.tq, 32) as s from parrafos p, q
              where p.tsv @@ q.tq order by s desc limit $3) x),
    vec as (select id, row_number() over (order by dist) as r from (
              select p.id, p.embedding <=> $2::halfvec as dist from parrafos p
              where p.embedding is not null order by dist limit $3) y),
    fus as (select id, sum(1.0 / (60 + r)) as s from (select id, r from lex union all select id, r from vec) z group by id),
    d as (select f.id, f.s, row_number() over (partition by p.obra_id order by f.s desc) as k
          from fus f join parrafos p on p.id = f.id),
    e as (select * from d where k <= $4 order by s desc limit $5)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'slug', o.slug, 'categoria', o.categoria,
        'seccion', p.seccion, 'numero', p.numero, 'orden', p.orden, 'texto', left(p.texto, $6)) order by e.s desc), '[]'::jsonb) as j
    from e join parrafos p on p.id = e.id join obras o on o.id = p.obra_id`,

  GUARDAR_CONCEPTO: `
    insert into conceptos (clave, nombre, descripcion, terminos, alias, latin, relacionados)
    values ($1, $2, $3,
      array(select jsonb_array_elements_text($4::jsonb)), array(select jsonb_array_elements_text($5::jsonb)),
      array(select jsonb_array_elements_text($6::jsonb)), array(select jsonb_array_elements_text($7::jsonb)))
    on conflict (clave) do update set nombre = excluded.nombre, descripcion = excluded.descripcion,
      terminos = excluded.terminos, latin = excluded.latin, relacionados = excluded.relacionados,
      alias = array(select distinct unnest(conceptos.alias || excluded.alias)), actualizado = now()
    returning jsonb_build_object('clave', clave) as j`,

  GUARDAR_FICHA: `
    insert into fichas (clave, sintesis, pasajes, modelo, vectores) values ($1, $2::jsonb, $3::bigint[], $4, $5::boolean)
    on conflict (clave) do update set sintesis = excluded.sintesis, pasajes = excluded.pasajes,
      modelo = excluded.modelo, vectores = excluded.vectores, creada = now()
    returning jsonb_build_object('clave', clave) as j`,

  QUITAR_PENDIENTES: `delete from pendientes where clave = any($1::text[]) returning jsonb_build_object('clave', clave) as j`,

  PENDIENTE: `
    insert into pendientes (clave, consulta, lectores) values ($1, $2, array[$3]::text[])
    on conflict (clave) do update set veces = pendientes.veces + 1, ultima = now(), consulta = excluded.consulta,
      lectores = array(select distinct unnest(pendientes.lectores || excluded.lectores))
    returning jsonb_build_object('veces', veces) as j`,

  ENTRADAS: `
    select coalesce(jsonb_agg(jsonb_build_object('clave', c.clave, 'nombre', c.nombre, 'descripcion', c.descripcion,
      'pasajes', cardinality(f.pasajes), 'creada', f.creada, 'consultas', f.consultas) order by c.nombre), '[]'::jsonb) as j
    from conceptos c join fichas f on f.clave = c.clave`,

  CON_FICHA: `select coalesce(jsonb_agg(c.nombre), '[]'::jsonb) as j from conceptos c join fichas f on f.clave = c.clave
    where lower(c.nombre) = any($1::text[]) or c.clave = any($1::text[])`,

  OBRAS: `
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'slug', slug, 'titulo', titulo, 'categoria', categoria,
      'tomo', tomo, 'parrafos', parrafos) order by orden nulls last, titulo), '[]'::jsonb) as j
    from obras where parrafos > 0`,

  LEER: `
    select jsonb_build_object(
      'obra', (select jsonb_build_object('id', id, 'slug', slug, 'titulo', titulo, 'categoria', categoria, 'tomo', tomo, 'url', url)
               from obras where id = $1),
      'total', (select count(*) from parrafos where obra_id = $1),
      'parrafos', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'orden', orden, 'seccion', seccion,
                    'numero', numero, 'texto', texto) order by orden)
                  from parrafos where obra_id = $1 and orden >= $2 and orden < $2 + $3), '[]'::jsonb)) as j`,

  INDICE_OBRA: `
    select coalesce(jsonb_agg(jsonb_build_object('s', seccion, 'o', o) order by o), '[]'::jsonb) as j
    from (select coalesce(nullif(seccion, ''), '(sin título)') as seccion, min(orden) as o
          from parrafos where obra_id = $1 group by 1) x`,

  ESTADISTICAS: `
    select jsonb_build_object(
      'obras', (select count(*) from obras where parrafos > 0),
      'parrafos', (select count(*) from parrafos),
      'vectores', (select count(*) from parrafos where embedding is not null),
      'conceptos', (select count(*) from conceptos),
      'fichas', (select count(*) from fichas),
      'pendientes', (select count(*) from pendientes),
      'bytes', pg_database_size(current_database())) as j`,

  PANEL_PENDIENTES: `
    select coalesce(jsonb_agg(jsonb_build_object('clave', clave, 'consulta', consulta, 'veces', veces,
      'lectores', to_jsonb(lectores), 'ultima', ultima) order by veces desc, ultima desc), '[]'::jsonb) as j
    from (select * from pendientes order by veces desc, ultima desc limit 200) x`,

  CONCEPTO: `select jsonb_build_object('clave', clave, 'nombre', nombre, 'descripcion', descripcion, 'terminos', to_jsonb(terminos),
    'latin', to_jsonb(latin), 'relacionados', to_jsonb(relacionados), 'alias', to_jsonb(alias)) as j from conceptos where clave = $1`,

  // Qué parte de los párrafos tiene ya vector (usa el índice de los que no lo tienen: es rápido).
  COBERTURA: `select jsonb_build_object('parrafos', (select count(*) from parrafos),
    'sin', (select count(*) from parrafos where embedding is null)) as j`,

  BORRAR_FICHA: `delete from conceptos where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  VERSION: `select jsonb_build_object('version', (select max(version) from version_esquema), 'ahora', now()) as j`
};


const CLAVE_ENTRADAS_ = 'aug_entradas_v1';
const CLAVE_OBRAS_ = 'aug_obras_v1';


// ============================================================
// UTILIDADES
// ============================================================

/** «El Sacerdocio» → «sacerdocio»: minúsculas, sin tildes ni signos ni artículo inicial. */
function claveDe_(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(el|la|los|las|lo|un|una|unos|unas) /, '')
    .slice(0, 80);
}


/** Términos → consulta para websearch_to_tsquery: sacerdote or "orden sacerdotal" or … */
function consultaTexto_(terminos) {
  return (terminos || [])
    .map(t => String(t || '').replace(/["()|&!:<>\\*]/g, ' ').replace(/(^|\s)-+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .filter((t, i, l) => l.indexOf(t) === i)
    .slice(0, 30)
    .map(t => (/\s/.test(t) ? '"' + t + '"' : t))
    .join(' or ');
}


function listaTextos_(valor, maximo, largo) {
  return (Array.isArray(valor) ? valor : [])
    .map(x => String(x || '').replace(/\s+/g, ' ').trim().slice(0, largo || 60))
    .filter(Boolean)
    .filter((x, i, l) => l.map(y => y.toLowerCase()).indexOf(x.toLowerCase()) === i)
    .slice(0, maximo);
}


/** true solo mientras se ejecuta procesarCola (activador que instalas tú). */
let GEMINI_LOTE_ = false;

/** ¿Puede esta petición gastar tu Gemini? Solo tu código de propietario, tu cuenta de Google o tu lote de fichas. */
function puedeUsarGemini_() {
  if (GEMINI_LOTE_) return true;
  if (INVITADO_ACTUAL_) return INVITADO_ACTUAL_.rol === 'propietario';
  try { soloPropietario_(); return true; } catch (e) { return false; }
}


/**
 * Tope de fichas al día (protege tu cuota de Gemini aunque alguien consiguiera tu código).
 * Las del lote llevan su propio tope (AUGUSTINUS_LOTE_DIA), aparte de las que pides tú a mano.
 */
function contarFichaHoy_(cuenta) {
  const lote = cuenta === 'lote';
  const estudio = cuenta === 'estudio';
  const props = PropertiesService.getScriptProperties();
  const clave = estudio ? 'AUGUSTINUS_ESTUDIOS_HOY' : lote ? 'AUGUSTINUS_LOTE_HOY' : 'AUGUSTINUS_FICHAS_HOY';
  const tope = estudio ? AUGUSTINUS.ESTUDIOS_DIA : lote ? AUGUSTINUS.LOTE_DIA : AUGUSTINUS.FICHAS_DIA;
  const hoy = Utilities.formatDate(new Date(), 'Europe/Madrid', 'yyyy-MM-dd');
  let d = {};
  try { d = JSON.parse(props.getProperty(clave) || '{}'); } catch (e) { d = {}; }
  if (d.dia !== hoy) d = { dia: hoy, n: 0 };
  if (d.n >= tope) {
    const error = new Error(estudio
      ? 'Hoy ya se han preparado ' + tope + ' estudios a fondo (AUGUSTINUS_ESTUDIOS_DIA). Sigue mañana.'
      : lote ? 'El lote ha hecho hoy sus ' + tope + ' fichas (AUGUSTINUS_LOTE_DIA). Sigue mañana.'
      : 'Has llegado al máximo de ' + tope + ' fichas nuevas por hoy (propiedad AUGUSTINUS_FICHAS_DIA).');
    error.tope = true;
    throw error;
  }
  d.n++;
  props.setProperty(clave, JSON.stringify(d));
}


/**
 * ¿Se usa ya la búsqueda por significado? Solo cuando casi todos los párrafos tienen vector
 * (por defecto, el 95 %): con pocos, solo saldrían párrafos de las obras ya vectorizadas.
 */
function usarVectores_() {
  const guardada = leerDeCache_('aug_cobertura_v1');
  let c = guardada;
  if (!c) {
    try {
      const r = sqlUno_(SQL_.COBERTURA, []) || {};
      const parrafos = Number(r.parrafos || 0);
      c = { parrafos: parrafos, con: parrafos - Number(r.sin || 0) };
      guardarEnCache_('aug_cobertura_v1', c, 1800);
    } catch (e) { return false; }
  }
  return c.parrafos > 0 && c.con / c.parrafos >= AUGUSTINUS.COBERTURA_VECTORES;
}


/** Pasajes de la búsqueda → lo que ve la web. */
function pasajesWeb_(filas) {
  return (filas || []).map((p, i) => ({
    n: i + 1,
    id: Number(p.id), obra: Number(p.obra), orden: Number(p.orden),
    titulo: p.titulo, slug: p.slug, categoria: p.categoria || '',
    seccion: p.seccion || '', numero: p.numero || '', texto: p.texto
  }));
}


// ============================================================
// LEER UNA ENTRADA O BUSCAR
// ============================================================

/**
 * Lo que hay para una consulta, sin Gemini.
 * modo: 'diccionario' (ficha si existe; si no, párrafos) o 'texto' (solo párrafos, palabra por palabra).
 */
function consultarDiccionario_(consulta, modo, lector) {
  consulta = String(consulta || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const clave = claveDe_(consulta);
  if (!clave) return { tipo: 'vacia' };
  asegurarCola_();

  const propietario = puedeUsarGemini_();

  if (modo !== 'texto') {
    const r = sqlUno_(SQL_.ENTRADA, [clave, 'si', 1600]) || {};
    if (r.ficha) return respuestaFicha_(consulta, r.concepto, r.ficha, propietario, r.estudio);

    // Sin ficha: párrafos por palabras (los términos del concepto si ya existe) y, si eres lector, pendiente.
    const terminos = r.concepto && r.concepto.terminos && r.concepto.terminos.length ? r.concepto.terminos : null;
    const consultas = [[SQL_.TEXTO, [terminos ? consultaTexto_(terminos) : consulta, 400,
      AUGUSTINUS.MAX_POR_OBRA_LECTOR, AUGUSTINUS.RESULTADOS, 1600]]];
    const anotar = !propietario && clave.length >= 3;
    if (anotar) consultas.push([SQL_.PENDIENTE, [clave, consulta, String(lector || '?').slice(0, 60)]]);

    const filas = sqlVarias_(consultas);
    const t = filas[0][0].j || {};
    return {
      tipo: 'resultados', modo: 'diccionario', consulta: consulta, clave: clave,
      concepto: r.concepto || null,
      terminos: terminos || [consulta],
      total: Number(t.total || 0),
      pasajes: pasajesWeb_(t.filas),
      pendiente: anotar,
      puedeGenerar: propietario
    };
  }

  const t = sqlUno_(SQL_.TEXTO, [consulta, 400, AUGUSTINUS.MAX_POR_OBRA_LECTOR, AUGUSTINUS.RESULTADOS, 1600]) || {};
  return {
    tipo: 'resultados', modo: 'texto', consulta: consulta, clave: clave, concepto: null,
    terminos: [consulta], total: Number(t.total || 0), pasajes: pasajesWeb_(t.filas),
    pendiente: false, puedeGenerar: false
  };
}


function respuestaFicha_(consulta, concepto, ficha, propietario, estudio) {
  const relacionados = listaTextos_(concepto.relacionados, 8);
  let conFicha = [];
  if (relacionados.length) {
    try {
      const claves = relacionados.map(x => x.toLowerCase()).concat(relacionados.map(claveDe_));
      conFicha = sqlUno_(SQL_.CON_FICHA, ['{' + claves.map(x => '"' + x.replace(/"/g, '') + '"').join(',') + '}']) || [];
    } catch (e) { conFicha = []; }
  }
  const tienen = conFicha.map(x => String(x).toLowerCase());

  return {
    tipo: 'ficha',
    consulta: consulta,
    alias: claveDe_(consulta) !== concepto.clave ? consulta : '',
    entrada: {
      clave: concepto.clave, nombre: concepto.nombre, descripcion: concepto.descripcion || '',
      terminos: concepto.terminos || [], latin: concepto.latin || [],
      relacionados: relacionados.map(n => ({ nombre: n, ficha: tienen.indexOf(n.toLowerCase()) !== -1 }))
    },
    sintesis: ficha.sintesis,
    pasajes: pasajesWeb_(ficha.pasajes),
    creada: ficha.creada ? new Date(ficha.creada).getTime() : 0,
    modelo: ficha.modelo || '',
    puedeGenerar: propietario,
    estudio: estudio ? {
      estado: estudio.estado, publicado: !!estudio.publicado, paso: Number(estudio.paso || 0), pasos: Number(estudio.pasos || 0),
      hecho: estudio.hecho ? new Date(estudio.hecho).getTime() : 0
    } : null
  };
}


// ============================================================
// PREPARAR UNA FICHA (solo propietario: usa Gemini)
// ============================================================

function promptConcepto_(consulta) {
  return 'Eres especialista en la teología de san Agustín. Preparas una entrada de un diccionario de su pensamiento ' +
    'que se buscará en la traducción española de sus obras (Biblioteca de Autores Cristianos).\n\n' +
    'Entrada buscada: «' + consulta + '»\n\n' +
    'Devuelve SOLO un JSON con esta forma:\n' +
    '{"nombre": "nombre de la entrada: sustantivo con mayúscula inicial (si se buscó un adjetivo o un verbo, el sustantivo correspondiente)",\n' +
    ' "descripcion": "una frase: qué significa este concepto en san Agustín",\n' +
    ' "terminos": ["entre 6 y 18 palabras o expresiones breves, en español, tal como aparecerían en el texto cuando Agustín trata ESTE concepto: la palabra, sus derivados (sustantivos, adjetivos, verbos), sinónimos que use la traducción y expresiones fijas de 2-3 palabras"],\n' +
    ' "latin": ["entre 3 y 8 términos latinos que usa Agustín para este concepto"],\n' +
    ' "relacionados": ["entre 3 y 6 entradas vecinas del mismo diccionario"]}\n\n' +
    'Ejemplo para «sacerdocio»: {"nombre":"Sacerdocio","descripcion":"Mediación de Cristo, único sacerdote que se ofrece a sí mismo, participada por la Iglesia y ejercida por sus ministros.",' +
    '"terminos":["sacerdocio","sacerdote","sacerdotes","sacerdotal","orden sacerdotal","sumo sacerdote","pontífice","presbítero","Melquisedec","sacerdocio real"],' +
    '"latin":["sacerdotium","sacerdos","pontifex","presbyter","mediator"],"relacionados":["Sacrificio","Mediador","Eucaristía","Obispo","Iglesia"]}\n\n' +
    'No incluyas en "terminos" palabras tan generales que salgan en casi cualquier párrafo (Dios, Cristo, hombre, Iglesia, alma), salvo que sean el concepto buscado.';
}


function promptFicha_(entrada, pasajes) {
  const recorte = t => (t.length > AUGUSTINUS.CARACTERES_PASAJE ? t.slice(0, AUGUSTINUS.CARACTERES_PASAJE).replace(/\s+\S*$/, '') + ' […]' : t);
  const lista = pasajes.map((p, i) => '[' + (i + 1) + '] ' + p.titulo + (p.seccion ? ' — ' + p.seccion : '') +
    (p.numero ? ', n. ' + p.numero : '') + '\n' + recorte(String(p.texto || ''))).join('\n\n');

  return 'Eres especialista en san Agustín y escribes la entrada «' + entrada.nombre + '» de un diccionario de su teología, ' +
    'para un estudiante de teología.\nDescripción orientativa: ' + (entrada.descripcion || '') + '\n\n' +
    'Usa SOLO los pasajes numerados de abajo (traducción española de sus obras). No añadas obras, citas ni datos que no estén en ellos.\n\n' +
    'Devuelve SOLO un JSON:\n' +
    '{"resumen": "2 a 4 frases con la idea central de Agustín sobre este concepto",\n' +
    ' "apartados": [{"titulo": "título breve", "texto": "uno a tres párrafos"}],\n' +
    ' "claves": [números de los 5 a 8 pasajes más representativos],\n' +
    ' "limites": "una frase si los pasajes no bastan para algún aspecto importante; si no, cadena vacía"}\n\n' +
    'Reglas:\n' +
    '- Entre 3 y 6 apartados, de lo fundamental a lo particular (por ejemplo: qué es; fundamento bíblico; en Cristo; en la Iglesia; en la vida cristiana; frente a los herejes), solo los que los pasajes sostengan.\n' +
    '- Cada afirmación lleva al menos una cita con el número del pasaje entre corchetes: [3] o [3, 12].\n' +
    '- Distingue los sentidos del concepto cuando Agustín los distingue, y señala matices o tensiones.\n' +
    '- Si citas literalmente, que sea una expresión breve (menos de 15 palabras) entre comillas «».\n' +
    '- Español claro y sobrio, en tercera persona («Agustín sostiene…»).\n\n' +
    'PASAJES\n\n' + lista;
}


/** Deja solo citas [n] que existen y recorta lo que sobra. */
function limpiarSintesis_(s, n) {
  const citas = t => String(t || '').replace(/\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/g, (m, g) => {
    const buenas = g.split(/[,;–-]/).map(x => Number(x.trim())).filter(x => x >= 1 && x <= n);
    return buenas.length ? '[' + buenas.join(', ') + ']' : '';
  }).trim();

  const apartados = (Array.isArray(s && s.apartados) ? s.apartados : [])
    .filter(a => a && String(a.texto || '').trim())
    .slice(0, 8)
    .map(a => ({ titulo: String(a.titulo || '').trim().slice(0, 120), texto: citas(a.texto).slice(0, 5000) }));

  if (!apartados.length) throw new Error('Gemini no devolvió una síntesis utilizable. Inténtalo otra vez.');

  return {
    resumen: citas(s.resumen).slice(0, 1500),
    apartados: apartados,
    claves: (Array.isArray(s.claves) ? s.claves : []).map(Number).filter(x => x >= 1 && x <= n)
      .filter((x, i, l) => l.indexOf(x) === i).slice(0, 10),
    limites: String(s.limites || '').trim().slice(0, 500)
  };
}


/**
 * Ficha nueva (o rehecha) para una consulta. Solo propietario (o su lote).
 * opciones.clave: rehacer ESA entrada conservando su concepto y sus términos (no se vuelve a ampliar).
 * opciones.cuenta: 'lote' para el tope diario del lote; si no, el de las fichas a mano.
 */
function generarFicha_(consulta, opciones) {
  opciones = opciones || {};
  if (!puedeUsarGemini_()) throw new Error('Solo el propietario puede preparar fichas.');

  consulta = String(consulta || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const claveBuscada = claveDe_(consulta);
  if (!claveBuscada && !opciones.clave) throw new Error('Escribe qué concepto buscas.');

  asegurarCola_();
  contarFichaHoy_(opciones.cuenta);

  // 1. El concepto y sus términos: los que ya tiene (si se rehace) o los que propone Gemini.
  let entrada, alias = null;
  const previo = opciones.clave ? sqlUno_(SQL_.CONCEPTO, [String(opciones.clave).slice(0, 80)]) : null;
  if (previo) {
    entrada = { clave: previo.clave, nombre: previo.nombre, descripcion: previo.descripcion || '',
      terminos: previo.terminos || [], latin: previo.latin || [], relacionados: previo.relacionados || [] };
    if (!consulta) consulta = previo.nombre;
  } else {
    const c = llamarGemini_(promptConcepto_(consulta), { json: true, maxTokens: 1500, temperatura: 0.2 }) || {};
    const nombre = String(c.nombre || consulta).replace(/\s+/g, ' ').trim().slice(0, 80);
    const clave = claveDe_(nombre) || claveBuscada;
    const terminos = listaTextos_([consulta].concat(c.terminos || []), 24);
    const raiz = clave.split(' ')[0].slice(0, 6);
    alias = [claveBuscada, clave].concat(terminos.map(claveDe_).filter(t => raiz.length >= 4 && t.indexOf(raiz) === 0 && t.indexOf(' ') === -1))
      .filter((x, i, l) => x && l.indexOf(x) === i).slice(0, 20);
    entrada = {
      clave: clave, nombre: nombre.charAt(0).toUpperCase() + nombre.slice(1),
      descripcion: String(c.descripcion || '').trim().slice(0, 400),
      terminos: terminos, latin: listaTextos_(c.latin, 10), relacionados: listaTextos_(c.relacionados, 8)
    };
  }

  // 2. Párrafos: por palabras (todos los términos) y, si ya hay vectores de casi todo, también por significado.
  const conVectores = usarVectores_();
  let filas;
  if (conVectores) {
    const vector = embeddingConsulta_(entrada.nombre + ': ' + entrada.descripcion);
    filas = sqlUno_(SQL_.MIXTA, [consultaTexto_(entrada.terminos), '[' + vector.join(',') + ']',
      AUGUSTINUS.CANDIDATOS, AUGUSTINUS.MAX_POR_OBRA, AUGUSTINUS.PASAJES_FICHA, 2000]) || [];
  } else {
    filas = ((sqlUno_(SQL_.TEXTO, [consultaTexto_(entrada.terminos), 400, AUGUSTINUS.MAX_POR_OBRA,
      AUGUSTINUS.PASAJES_FICHA, 2000]) || {}).filas) || [];
  }
  if (!filas.length) throw new Error('No he encontrado párrafos sobre «' + consulta + '». Prueba con otra palabra.');

  // 3. La síntesis, citando los párrafos [n].
  const paraGemini = filas.slice(0, AUGUSTINUS.PASAJES_PROMPT);
  const modelo = PropertiesService.getScriptProperties().getProperty('AUGUSTINUS_MODELO_FICHA') || AUGUSTINUS.MODELO_TEXTO;
  let bruta;
  try {
    bruta = llamarGemini_(promptFicha_(entrada, paraGemini), { json: true, maxTokens: 6000, temperatura: 0.3, modelo: modelo });
  } catch (e) {
    if (!e.recitacion) throw e;
    bruta = llamarGemini_(promptFicha_(entrada, paraGemini) + '\n\nIMPORTANTE: no copies frases de los pasajes; explica con tus palabras.',
      { json: true, maxTokens: 6000, temperatura: 0.4, modelo: modelo });
  }
  const sintesis = limpiarSintesis_(bruta, paraGemini.length);

  // 4. Guardar: concepto (si es nuevo), ficha y fuera de pendientes.
  const guardar = [[SQL_.GUARDAR_FICHA, [entrada.clave, JSON.stringify(sintesis), '{' + filas.map(f => Number(f.id)).join(',') + '}', modelo, conVectores]]];
  if (alias) {
    sql_(SQL_.GUARDAR_CONCEPTO, [entrada.clave, entrada.nombre, entrada.descripcion, JSON.stringify(entrada.terminos),
      JSON.stringify(alias), JSON.stringify(entrada.latin), JSON.stringify(entrada.relacionados)]);
    guardar.push([SQL_.QUITAR_PENDIENTES, ['{' + alias.map(a => '"' + a + '"').join(',') + '}']]);
  }
  sqlVarias_(guardar);
  olvidarCache_([CLAVE_ENTRADAS_]);

  console.log('Ficha «' + entrada.nombre + '»: ' + filas.length + ' párrafos' + (conVectores ? ' (palabras + significado)' : ' (solo palabras)') +
    ' · Gemini ' + USO_GEMINI_.texto + ' texto, ' + USO_GEMINI_.embeddings + ' vector');

  const r = sqlUno_(SQL_.ENTRADA, [entrada.clave, 'no', 1600]) || {};
  if (!r.ficha) throw new Error('La ficha no se guardó bien. Inténtalo otra vez.');
  return respuestaFicha_(consulta, r.concepto, r.ficha, true, r.estudio);
}


// ============================================================
// ENTRADAS, OBRAS Y LECTURA
// ============================================================

function entradas_() {
  const guardadas = leerDeCache_(CLAVE_ENTRADAS_);
  if (guardadas) return guardadas;
  const lista = (sqlUno_(SQL_.ENTRADAS, []) || []).map(e => ({
    clave: e.clave, nombre: e.nombre, descripcion: e.descripcion || '', pasajes: Number(e.pasajes || 0),
    creada: e.creada ? new Date(e.creada).getTime() : 0, consultas: Number(e.consultas || 0)
  }));
  guardarEnCache_(CLAVE_ENTRADAS_, lista, 600);
  return lista;
}


function obras_() {
  const guardadas = leerDeCache_(CLAVE_OBRAS_);
  if (guardadas) return guardadas;
  const lista = (sqlUno_(SQL_.OBRAS, []) || []).map(o => ({
    id: Number(o.id), slug: o.slug, titulo: o.titulo, categoria: o.categoria || 'Otras', tomo: o.tomo || '', parrafos: Number(o.parrafos || 0)
  }));
  guardarEnCache_(CLAVE_OBRAS_, lista, 1800);
  return lista;
}


function leer_(obraId, desde, cuantos) {
  obraId = Math.max(1, Math.floor(Number(obraId) || 0));
  desde = Math.max(1, Math.floor(Number(desde) || 1));
  cuantos = Math.min(AUGUSTINUS.PARRAFOS_PAGINA, Math.max(1, Math.floor(Number(cuantos) || AUGUSTINUS.PARRAFOS_LECTOR)));

  const r = sqlUno_(SQL_.LEER, [obraId, desde, cuantos]) || {};
  if (!r.obra) throw new Error('No se pudo abrir la obra.');
  return {
    obra: { id: Number(r.obra.id), slug: r.obra.slug, titulo: r.obra.titulo, categoria: r.obra.categoria || '', tomo: r.obra.tomo || '' },
    total: Number(r.total || 0), desde: desde,
    parrafos: (r.parrafos || []).map(p => ({ id: Number(p.id), orden: Number(p.orden), seccion: p.seccion || '', numero: p.numero || '', texto: p.texto }))
  };
}


function indiceObra_(obraId) {
  obraId = Math.max(1, Math.floor(Number(obraId) || 0));
  const clave = 'aug_indice_' + obraId;
  const guardado = leerDeCache_(clave);
  if (guardado) return guardado;
  const lista = (sqlUno_(SQL_.INDICE_OBRA, [obraId]) || []).slice(0, 3000).map(x => ({ s: x.s, o: Number(x.o) }));
  guardarEnCache_(clave, lista, 21600);
  return lista;
}
