/**
 * ============================================================
 * AUGUSTINUS · ESTUDIO A FONDO (solo lo pide el propietario; lo leen todos)
 * ============================================================
 *
 * Desarrolla al máximo una entrada que ya tiene ficha. Va por pasos (cada paso es UNA llamada
 * a Gemini y se guarda en «borrador»), para no chocar con el límite de 6 minutos de Apps Script
 * y para que, si se acaba la cuota de Gemini, siga después donde lo dejó:
 *
 *   1. Mapa: Gemini lee unos 150 párrafos del concepto y anota lo que hay de verdad en ellos
 *      (definiciones, distinciones, vocabulario latino, textos bíblicos, adversarios, tensiones…).
 *   2. Índice: a partir del mapa, una tesis que hace de hilo conductor y 5–10 capítulos,
 *      cada uno con sus subapartados. Ni la extensión ni el número de capítulos son fijos:
 *      dependen del material.
 *   3. Por cada capítulo: se buscan sus párrafos (unos 70) y se escribe UN subapartado por paso,
 *      sabiendo la tesis y lo ya escrito (para no repetir y poder enlazar).
 *      Después, la «lectura atenta» de los 2–4 textos clave del capítulo.
 *   4. Relaciones con otras entradas del diccionario.
 *   5. Revisión del conjunto: puentes entre capítulos y arreglo de repeticiones o contradicciones.
 *   6. Cierre: introducción, conclusión y glosario. Entonces se publica.
 *
 * Lo hace procesarCola (activador cada 5 minutos) antes que las fichas del lote.
 * Mientras se rehace, los lectores siguen viendo la versión publicada anterior.
 */

const SQL_EST_ = {
  SIGUIENTE: `select jsonb_build_object('clave', clave, 'estado', estado, 'intentos', intentos) as j
    from estudios where estado in ('pendiente', 'trabajando') order by pedido limit 1`,

  // Si el anterior acabó en error, se sigue desde su borrador; si no, se empieza de cero.
  PEDIR: `insert into estudios (clave, estado) values ($1, 'pendiente')
    on conflict (clave) do update set estado = 'pendiente', error = null, intentos = 0, pedido = now(),
      borrador = case when estudios.estado = 'error' then estudios.borrador else null end
    returning jsonb_build_object('clave', clave) as j`,

  CONTEXTO: `select jsonb_build_object(
      'concepto', (select jsonb_build_object('clave', clave, 'nombre', nombre, 'descripcion', descripcion,
                     'terminos', to_jsonb(terminos), 'latin', to_jsonb(latin), 'relacionados', to_jsonb(relacionados)) from conceptos where clave = $1),
      'sintesis', (select sintesis from fichas where clave = $1),
      'borrador', (select borrador from estudios where clave = $1)) as j`,

  // Cada paso bien dado pone los intentos a cero: solo se rinde tras 3 fallos SEGUIDOS.
  GUARDAR_BORRADOR: `update estudios set borrador = $2::jsonb, estado = 'trabajando', intentos = 0, error = null
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  PUBLICAR: `update estudios set publicado = $2::jsonb, borrador = null, estado = 'hecho', hecho = now(), error = null, intentos = 0
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  FALLO: `update estudios set intentos = intentos + 1, estado = $2, error = $3
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  // Párrafos por su id, en el orden pedido (para volver a leer los de un capítulo).
  POR_IDS: `select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'seccion', p.seccion, 'numero', p.numero, 'texto', left(p.texto, $2))
      order by array_position($1::bigint[], p.id)), '[]'::jsonb) as j
    from parrafos p join obras o on o.id = p.obra_id where p.id = any($1::bigint[])`,

  // El estudio publicado y el texto de los párrafos que cita (con su número).
  LEER: `select jsonb_build_object('estado', e.estado, 'hecho', e.hecho, 'estudio', e.publicado,
      'nombre', c.nombre, 'descripcion', c.descripcion, 'terminos', to_jsonb(c.terminos),
      'pasajes', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'slug', o.slug, 'categoria', o.categoria,
          'seccion', p.seccion, 'numero', p.numero, 'orden', p.orden, 'texto', left(p.texto, $2)))
        from parrafos p join obras o on o.id = p.obra_id where p.id = any(x.ids)), '[]'::jsonb)) as j
    from estudios e join conceptos c on c.clave = e.clave
    cross join lateral (select array(select (r->>'id')::bigint from jsonb_array_elements(coalesce(e.publicado->'refs', '[]'::jsonb)) r) as ids) x
    where e.clave = $1`,

  RESUMEN: `select coalesce(jsonb_agg(jsonb_build_object('clave', e.clave, 'nombre', c.nombre, 'estado', e.estado, 'error', e.error,
      'publicado', e.publicado is not null,
      'paso', coalesce((e.borrador->>'paso')::int, 0), 'pasos', coalesce((e.borrador->>'pasos')::int, 0))
      order by e.pedido desc), '[]'::jsonb) as j
    from (select * from estudios order by pedido desc limit 50) e join conceptos c on c.clave = e.clave`,

  // Párrafos de UN aspecto: deben contener el concepto Y el aspecto (con variedad de obras).
  ASPECTO_TEXTO: `
    with q as (select websearch_to_tsquery('aug_es', $1) && websearch_to_tsquery('aug_es', $2) as tq),
    c as (select p.id, p.obra_id, ts_rank_cd(p.tsv, q.tq, 32) as s
          from parrafos p, q where p.tsv @@ q.tq order by s desc limit 400),
    d as (select c.*, row_number() over (partition by c.obra_id order by c.s desc) as k from c),
    e as (select * from d where k <= $3 order by s desc limit $4)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'seccion', p.seccion, 'numero', p.numero, 'texto', left(p.texto, $5))
        order by e.s desc), '[]'::jsonb) as j
    from e join parrafos p on p.id = e.id join obras o on o.id = p.obra_id`,

  // Lo mismo, mezclado con la búsqueda por significado del aspecto (cuando hay vectores).
  ASPECTO_MIXTA: `
    with q as (select websearch_to_tsquery('aug_es', $1) && websearch_to_tsquery('aug_es', $2) as tq),
    lex as (select id, row_number() over (order by s desc) as r from (
              select p.id, ts_rank_cd(p.tsv, q.tq, 32) as s from parrafos p, q
              where p.tsv @@ q.tq order by s desc limit 200) x),
    vec as (select id, row_number() over (order by dist) as r from (
              select p.id, p.embedding <=> $3::halfvec as dist from parrafos p
              where p.embedding is not null order by dist limit 200) y),
    fus as (select id, sum(1.0 / (60 + r)) as s from (select id, r from lex union all select id, r from vec) z group by id),
    d as (select f.id, f.s, row_number() over (partition by p.obra_id order by f.s desc) as k
          from fus f join parrafos p on p.id = f.id),
    e as (select * from d where k <= $4 order by s desc limit $5)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'seccion', p.seccion, 'numero', p.numero, 'texto', left(p.texto, $6))
        order by e.s desc), '[]'::jsonb) as j
    from e join parrafos p on p.id = e.id join obras o on o.id = p.obra_id`
};

const CITA_RE_ = /\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/g;


// ============================================================
// PEDIR Y LEER
// ============================================================

/** Pone en marcha (o rehace) el estudio de una entrada que ya tiene ficha. Solo propietario. */
function pedirEstudio_(clave) {
  if (!puedeUsarGemini_()) throw new Error('Solo el propietario puede preparar estudios.');
  asegurarCola_();
  clave = claveDe_(clave);
  const r = sqlUno_(SQL_.ENTRADA, [clave, 'no', 10]) || {};
  if (!r.ficha || !r.concepto) throw new Error('Primero hace falta la ficha de esa entrada.');
  sql_(SQL_EST_.PEDIR, [r.concepto.clave]);
  instalarProcesador_();
  return { clave: r.concepto.clave, estado: 'pendiente' };
}


/** El estudio publicado de una entrada, con los párrafos que cita. */
function leerEstudio_(clave) {
  asegurarCola_();
  const r = sqlUno_(SQL_EST_.LEER, [claveDe_(clave), 2500]);
  if (!r || !r.estudio) return { estado: r ? r.estado : 'ninguno', estudio: null, pasajes: [] };

  const porId = {};
  (r.pasajes || []).forEach(p => { porId[Number(p.id)] = p; });
  const pasajes = (r.estudio.refs || []).map(ref => {
    const p = porId[Number(ref.id)];
    return p ? {
      n: Number(ref.n), id: Number(p.id), obra: Number(p.obra), orden: Number(p.orden),
      titulo: p.titulo, slug: p.slug, categoria: p.categoria || '', seccion: p.seccion || '', numero: p.numero || '', texto: p.texto
    } : null;
  }).filter(Boolean).sort((a, b) => a.n - b.n);

  const d = r.estudio;
  return {
    estado: r.estado, hecho: r.hecho ? new Date(r.hecho).getTime() : 0,
    nombre: r.nombre, descripcion: r.descripcion || '', terminos: r.terminos || [],
    estudio: {
      version: Number(d.version || 1), tesis: d.tesis || '',
      introduccion: d.introduccion || '', conclusion: d.conclusion || '',
      capitulos: d.capitulos || [], relaciones: d.relaciones || null,
      glosario: d.glosario || [], biblia: d.biblia || [],
      vectores: !!d.vectores, modelo: d.modelo || '', uso: d.uso || null
    },
    pasajes: pasajes
  };
}


// ============================================================
// AYUDAS
// ============================================================

function modeloEstudio_() {
  const props = PropertiesService.getScriptProperties();
  return props.getProperty('AUGUSTINUS_MODELO_ESTUDIO') || AUGUSTINUS.MODELO_ESTUDIO;
}

function recortar_(t, n) {
  t = String(t || '');
  return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + ' […]' : t;
}

/** Lista numerada de pasajes para el prompt: [n] Obra — sección, n. X \n texto. */
function listaPasajes_(filas, numeros, largo) {
  return filas.map((p, i) => '[' + numeros[i] + '] ' + p.titulo + (p.seccion ? ' — ' + p.seccion : '') +
    (p.numero ? ', n. ' + p.numero : '') + '\n' + recortar_(p.texto, largo)).join('\n\n');
}

/** Solo citas [n] de la lista permitida. */
function citasPermitidas_(texto, permitidos) {
  const ok = {};
  permitidos.forEach(n => { ok[n] = true; });
  return String(texto || '').replace(CITA_RE_, (m, g) => {
    const buenas = g.split(/[,;–-]/).map(x => Number(x.trim())).filter(x => ok[x]);
    return buenas.length ? '[' + buenas.join(', ') + ']' : '';
  }).replace(/[ \t]+([.,;:])/g, '$1').trim();
}

function sinCitas_(texto) {
  return String(texto || '').replace(CITA_RE_, '').replace(/[ \t]+([.,;:])/g, '$1').trim();
}

function numerosCitados_(texto) {
  const n = [];
  String(texto || '').replace(CITA_RE_, (m, g) => { g.split(/[,;–-]/).forEach(x => n.push(Number(x.trim()))); return m; });
  return n;
}

/** Llamada a Gemini para el estudio: suma los tokens al borrador y, si recita, reintenta pidiendo paráfrasis. */
function llamarEstudio_(b, prompt, maxTokens) {
  const opciones = { json: true, maxTokens: maxTokens, temperatura: 0.35, modelo: b.modelo };
  const antes = { e: USO_GEMINI_.tokensEntrada, s: USO_GEMINI_.tokensSalida };
  let r;
  try {
    r = llamarGemini_(prompt, opciones);
  } catch (e) {
    if (!e.recitacion) throw e;
    r = llamarGemini_(prompt + '\n\nIMPORTANTE: no copies frases de los pasajes; explica con tus palabras y cita solo con [n].',
      Object.assign({}, opciones, { temperatura: 0.5 }));
  }
  b.uso = b.uso || { entrada: 0, salida: 0, llamadas: 0 };
  b.uso.entrada += USO_GEMINI_.tokensEntrada - antes.e;
  b.uso.salida += USO_GEMINI_.tokensSalida - antes.s;
  b.uso.llamadas++;
  return r || {};
}

/** Pasos que faltan, para el «paso X de Y» de la web y el Panel. */
function contarPasos_(b) {
  let total = 2; // mapa e índice
  (b.plan || []).forEach(c => { total += (c.subapartados || []).length + 1; });
  return total + 3; // relaciones, revisión y cierre
}

function guardarBorrador_(clave, b) {
  b.paso = (b.paso || 0) + 1;
  b.pasos = Math.max(b.paso, b.plan ? contarPasos_(b) : 0);
  sql_(SQL_EST_.GUARDAR_BORRADOR, [clave, JSON.stringify(b)]);
}

/** Lo ya escrito, resumido, para que cada paso sepa qué hay antes y no lo repita. */
function yaEscrito_(b) {
  const lineas = [];
  b.caps.forEach((c, i) => (c.apartados || []).forEach((a, j) => {
    lineas.push((i + 1) + '.' + (j + 1) + ' ' + a.titulo + ': ' + (a.resumen || recortar_(sinCitas_(a.texto), 240)));
  }));
  return lineas.length ? lineas.join('\n') : '(todavía nada)';
}

function indiceTexto_(b) {
  return b.plan.map((c, i) => (i + 1) + '. ' + c.titulo + ' — ' + (c.descripcion || '') + '\n' +
    (c.subapartados || []).map((s, j) => '   ' + (i + 1) + '.' + (j + 1) + ' ' + s.titulo).join('\n')).join('\n');
}

function mapaTexto_(m) {
  if (!m) return '';
  const l = (t, x) => (x && x.length ? t + ': ' + x.map(y => typeof y === 'string' ? y : (y.termino || y.cita || y.texto || '') +
    (y.sentido ? ' (' + y.sentido + ')' : '')).join('; ') + '\n' : '');
  return l('Definiciones', m.definiciones) + l('Distinciones propias', m.distinciones) + l('Vocabulario latino', m.latin) +
    l('Textos bíblicos', m.biblia) + l('Frente a', m.adversarios) + l('Tensiones', m.tensiones) +
    (m.evolucion ? 'Evolución: ' + m.evolucion + '\n' : '');
}


// ============================================================
// PROMPTS
// ============================================================

const ESTILO_ESTUDIO_ = 'Español claro y sobrio, en tercera persona («Agustín sostiene…»), para un estudiante de teología. ' +
  'Citas literales solo breves (menos de 15 palabras) entre «». Sin relleno: si el material da para poco, escribe poco; ' +
  'si da para mucho, desarróllalo entero.';

function promptMapa_(concepto, sintesis, lista) {
  return 'Eres especialista en san Agustín. Antes de escribir un ESTUDIO A FONDO sobre «' + concepto.nombre + '», lee estos ' +
    'párrafos de sus obras (traducción española) y haz el MAPA del concepto: lo que de verdad aparece en ellos, no lo que se suele decir.\n' +
    'Descripción: ' + (concepto.descripcion || '') + '\n' +
    (sintesis && sintesis.resumen ? 'Ficha breve ya escrita: ' + sintesis.resumen + '\n' : '') + '\n' +
    'Devuelve SOLO un JSON:\n{"definiciones": ["cómo lo define o describe Agustín, con sus palabras clave"],\n' +
    ' "distinciones": ["distinciones o pares de conceptos que usa (p. ej. uti/frui, signum/res), si aparecen"],\n' +
    ' "latin": [{"termino": "palabra latina que se adivina detrás de la traducción", "sentido": "qué matiz aporta"}],\n' +
    ' "biblia": ["textos bíblicos que comenta a propósito de esto (libro cap,vers)"],\n' +
    ' "adversarios": ["frente a quién lo desarrolla (maniqueos, donatistas, pelagianos, paganos…) y qué está en juego"],\n' +
    ' "tensiones": ["matices, tensiones o problemas abiertos"],\n' +
    ' "evolucion": "si los párrafos muestran cambios a lo largo de su vida, cuáles (o cadena vacía)",\n' +
    ' "relacionados": ["otros conceptos con los que lo conecta"],\n' +
    ' "aspectos": ["temas o dimensiones que aparecen y merecerían un capítulo"]}\n' +
    'Sé concreto y fiel a los párrafos. Listas de 3 a 12 elementos (o vacías si no hay nada).\n\nPÁRRAFOS\n\n' + lista;
}

function promptIndice_(concepto, sintesis, mapa) {
  return 'Eres especialista en san Agustín. Vas a dirigir un ESTUDIO A FONDO sobre «' + concepto.nombre + '» en su pensamiento, ' +
    'sin límite de páginas pero coherente: cada capítulo tiene que aportar algo y todos tienen que servir a una misma idea.\n' +
    'Descripción: ' + (concepto.descripcion || '') + '\n' +
    (sintesis && sintesis.resumen ? 'Ficha breve: ' + sintesis.resumen + '\n' : '') +
    '\nMAPA (lo que hay en sus obras):\n' + mapaTexto_(mapa) +
    (mapa && mapa.aspectos && mapa.aspectos.length ? 'Aspectos posibles: ' + mapa.aspectos.join('; ') + '\n' : '') + '\n' +
    'Devuelve SOLO un JSON:\n{"tesis": "2 o 3 frases: la idea de fondo de Agustín sobre este concepto, que hará de hilo conductor",\n' +
    ' "capitulos": [{"titulo": "título del capítulo", "descripcion": "una frase: qué aporta a la tesis",\n' +
    '   "subapartados": [{"titulo": "título", "foco": "una frase: qué se trata exactamente"}],\n' +
    '   "terminos": ["entre 5 y 12 palabras o expresiones en español que aparecerían en los párrafos sobre ESTE capítulo; no repitas el nombre del concepto"]}]}\n' +
    'Reglas:\n- Entre 5 y 10 capítulos, cada uno con 2 a 4 subapartados, según lo que dé el mapa. No inventes capítulos sin base en él.\n' +
    '- Orden lógico: del vocabulario y la definición a sus fundamentos, sus dimensiones, sus polémicas y su alcance.\n' +
    '- Nada de un capítulo final de «relaciones con otros conceptos» ni de conclusión: se añaden aparte.';
}

function promptApartado_(concepto, b, k, j, filas, numeros) {
  const cap = b.plan[k], sub = cap.subapartados[j];
  return 'Eres especialista en san Agustín y escribes un ESTUDIO A FONDO sobre «' + concepto.nombre + '».\n' +
    'Tesis del estudio (hilo conductor): ' + b.tesis + '\n\nÍNDICE\n' + indiceTexto_(b) + '\n\n' +
    'LO YA ESCRITO (no lo repitas; si hace falta, remite a ello: «como se vio en el capítulo 2»)\n' + yaEscrito_(b) + '\n\n' +
    (b.mapa ? 'MAPA DEL CONCEPTO\n' + mapaTexto_(b.mapa) + '\n' : '') +
    'AHORA escribes el subapartado ' + (k + 1) + '.' + (j + 1) + ' «' + sub.titulo + '» del capítulo ' + (k + 1) + ' «' + cap.titulo + '».\n' +
    'Qué trata: ' + (sub.foco || cap.descripcion || '') + '\n\n' +
    'Usa SOLO los pasajes numerados de abajo. No añadas obras, citas ni datos que no estén en ellos.\n\n' +
    'Devuelve SOLO un JSON:\n{"texto": "los párrafos del subapartado, separados por una línea en blanco",\n' +
    ' "resumen": "1 o 2 frases: qué has dicho (para los pasos siguientes)",\n' +
    ' "claves": [números de los 1 a 3 pasajes más importantes de este subapartado],\n' +
    ' "biblia": [{"cita": "Rom 5,5", "n": [números de los pasajes donde Agustín lo comenta]}]}\n\n' +
    'Reglas:\n- Cada afirmación lleva cita con el número del pasaje entre corchetes, tal como aparece abajo: [' + numeros[0] + '] o [' +
    numeros.slice(0, 2).join(', ') + '].\n' +
    '- Exprime cada palabra: qué término usa Agustín, qué matiz tiene (y la palabra latina que hay detrás si la traducción lo deja ver), ' +
    'qué distingue y por qué elige esa palabra y no otra.\n' +
    '- Di en qué obra y contexto lo dice y, si polemiza, contra quién y qué está en juego.\n' +
    '- Relaciona: con la tesis, con lo ya escrito y con otros conceptos de su teología. Señala matices, tensiones y cambios.\n' +
    '- Empieza enlazando con lo anterior cuando tenga sentido; no repitas definiciones ya dadas.\n' +
    '- «biblia» solo con textos bíblicos que aparezcan en estos pasajes (o vacío).\n- ' + ESTILO_ESTUDIO_ + '\n\n' +
    'PASAJES\n\n' + listaPasajes_(filas, numeros, 1000);
}

function promptLecturas_(concepto, b, k, filas, numeros) {
  const cap = b.plan[k], c = b.caps[k];
  return 'Eres especialista en san Agustín. En un ESTUDIO A FONDO sobre «' + concepto.nombre + '» acabas de escribir el capítulo ' +
    (k + 1) + ' «' + cap.titulo + '»:\n' + c.apartados.map(a => '- ' + a.titulo + ': ' + (a.resumen || '')).join('\n') + '\n\n' +
    'Tesis del estudio: ' + b.tesis + '\n\n' +
    'Haz ahora la LECTURA ATENTA de los textos clave del capítulo (abajo): uno a uno, como en un comentario de texto.\n' +
    'Devuelve SOLO un JSON:\n{"lecturas": [{"n": número del pasaje, "titulo": "título breve de la lectura", ' +
    '"texto": "2 o 3 párrafos separados por una línea en blanco"}]}\n\n' +
    'En cada lectura:\n- Qué dice exactamente y cómo lo dice: palabras clave, imágenes, el orden del argumento.\n' +
    '- El término latino que hay detrás de las palabras decisivas, si la traducción lo deja ver, y su matiz.\n' +
    '- La obra, el momento y el destinatario o adversario; qué está en juego.\n' +
    '- Qué aporta al capítulo y a la tesis, y con qué otros textos o conceptos se relaciona.\n' +
    '- Cita el pasaje comentado como [n] y, si te apoyas en otro de la lista, también con su número.\n- ' + ESTILO_ESTUDIO_ + '\n\n' +
    'TEXTOS CLAVE\n\n' + listaPasajes_(filas, numeros, 2500);
}

function promptRelaciones_(concepto, b, otras) {
  return 'Eres especialista en san Agustín. Has escrito un ESTUDIO A FONDO sobre «' + concepto.nombre + '».\n' +
    'Tesis: ' + b.tesis + '\n\nCONTENIDO\n' + yaEscrito_(b) + '\n\n' +
    (b.mapa && b.mapa.relacionados && b.mapa.relacionados.length ? 'Conceptos con los que lo conecta en sus obras: ' + b.mapa.relacionados.join(', ') + '\n\n' : '') +
    'Escribe el capítulo «Relaciones con otros conceptos»: cómo se enlaza este concepto con el resto de su teología ' +
    '(qué presupone, qué funda, con qué está en tensión), apoyándote en lo que ya ha salido en el estudio.\n\n' +
    'Devuelve SOLO un JSON:\n{"texto": "entre 3 y 6 párrafos separados por una línea en blanco", ' +
    '"entradas": [hasta 12 nombres EXACTOS de la lista de abajo con los que tiene relación de verdad]}\n' +
    'Sin citas entre corchetes. ' + ESTILO_ESTUDIO_ + '\n\nENTRADAS DEL DICCIONARIO\n' + (otras.length ? otras.join(' · ') : '(ninguna)');
}

function promptRevision_(concepto, b) {
  const borrador = b.caps.map((c, i) => '### Capítulo ' + (i + 1) + ': ' + b.plan[i].titulo + '\n' +
    (c.apartados || []).map((a, j) => '[C' + (i + 1) + '.' + (j + 1) + '] ' + a.titulo + '\n' + a.texto).join('\n\n')).join('\n\n');
  return 'Eres el editor de un ESTUDIO A FONDO sobre «' + concepto.nombre + '» en san Agustín. Tesis: ' + b.tesis + '\n\n' +
    'Lee el borrador entero y mejora su coherencia SIN reescribirlo:\n' +
    '1. «puentes»: para cada capítulo, un párrafo breve de entrada que lo sitúe respecto a la tesis y a lo anterior.\n' +
    '2. «cambios»: arreglos puntuales (como mucho 20) para quitar repeticiones entre apartados, corregir contradicciones ' +
    'o añadir una remisión («como se vio en 2.1»). «buscar» debe ser un fragmento COPIADO EXACTAMENTE del borrador (de 5 a 40 palabras) ' +
    'y «reemplazar», el texto nuevo. Conserva las citas [n] del fragmento; no añadas citas nuevas. Para borrar, reemplazar = "".\n\n' +
    'Devuelve SOLO un JSON:\n{"puentes": [{"capitulo": 1, "texto": "…"}], "cambios": [{"donde": "C2.1", "buscar": "…", "reemplazar": "…"}]}\n' +
    'Puentes sin citas. ' + ESTILO_ESTUDIO_ + '\n\nBORRADOR\n\n' + borrador;
}

function promptCierre_(concepto, b) {
  return 'Has escrito un ESTUDIO A FONDO sobre «' + concepto.nombre + '» en san Agustín.\nTesis: ' + b.tesis + '\n\nCONTENIDO\n' + yaEscrito_(b) + '\n' +
    (b.relaciones && b.relaciones.texto ? '\nRelaciones: ' + recortar_(b.relaciones.texto, 800) + '\n' : '') +
    (b.mapa && b.mapa.latin && b.mapa.latin.length ? '\nVocabulario latino del mapa: ' + mapaTexto_({ latin: b.mapa.latin }) : '') + '\n' +
    'Devuelve SOLO un JSON:\n{"introduccion": "2 a 4 párrafos: qué es este concepto para Agustín, por qué importa, la tesis y el recorrido del estudio",\n' +
    ' "conclusion": "3 a 5 párrafos: síntesis, lo más característico de Agustín, lo que queda abierto",\n' +
    ' "glosario": [{"termino": "palabra clave (o latina)", "sentido": "una o dos frases: qué significa en Agustín"}]}\n' +
    'Glosario de 8 a 20 términos que hayan salido en el estudio. Sin citas entre corchetes. Párrafos separados por una línea en blanco. ' +
    ESTILO_ESTUDIO_;
}


// ============================================================
// BÚSQUEDA
// ============================================================

/** Párrafos para un capítulo: concepto Y aspecto; si salen pocos, se completan con solo el aspecto. */
function buscarAspecto_(concepto, aspecto, conVectores) {
  const n = AUGUSTINUS.PASAJES_CAPITULO, porObra = AUGUSTINUS.POR_OBRA_CAPITULO;
  const tc = consultaTexto_(concepto.terminos || [concepto.nombre]);
  const ta = consultaTexto_(aspecto.terminos && aspecto.terminos.length ? aspecto.terminos : [aspecto.titulo]);

  let filas;
  if (conVectores) {
    const v = embeddingConsulta_(concepto.nombre + ' — ' + aspecto.titulo + ': ' + (aspecto.descripcion || ''));
    filas = sqlUno_(SQL_EST_.ASPECTO_MIXTA, [tc, ta, '[' + v.join(',') + ']', porObra, n, 1600]) || [];
  } else {
    filas = sqlUno_(SQL_EST_.ASPECTO_TEXTO, [tc, ta, porObra, n, 1600]) || [];
  }

  if (filas.length < 20) {
    const vistos = {};
    filas.forEach(f => { vistos[f.id] = true; });
    const mas = ((sqlUno_(SQL_.TEXTO, [ta, 400, porObra, n, 1600]) || {}).filas || []).filter(f => !vistos[f.id]);
    filas = filas.concat(mas).slice(0, n);
  }
  return filas;
}

/** Numeración única en todo el estudio: un mismo párrafo lleva siempre el mismo [n]. */
function numerar_(b, ids) {
  return ids.map(id => {
    let i = b.pasajes.indexOf(Number(id));
    if (i === -1) { b.pasajes.push(Number(id)); i = b.pasajes.length - 1; }
    return i + 1;
  });
}


// ============================================================
// PREPARARLO PASO A PASO (lo llama procesarCola)
// ============================================================

/** Da UN paso del estudio de una entrada. Devuelve el nombre del paso, o 'hecho' al publicarlo. */
function avanzarEstudio_(clave) {
  const ctx = sqlUno_(SQL_EST_.CONTEXTO, [clave]) || {};
  const concepto = ctx.concepto;
  if (!concepto) throw new Error('La entrada ya no existe.');
  let b = ctx.borrador;
  if (b && b.v !== 2) b = null; // borradores del formato anterior: se empieza de nuevo

  // 1. Mapa del concepto
  if (!b) {
    contarFichaHoy_('estudio');
    b = { v: 2, modelo: modeloEstudio_(), vectores: usarVectores_(), pasajes: [], paso: 0, pasos: 0 };
    const filas = ((sqlUno_(SQL_.TEXTO, [consultaTexto_(concepto.terminos || [concepto.nombre]), 1000, 4, AUGUSTINUS.PASAJES_MAPA, 900]) || {}).filas) || [];
    if (filas.length < 3) throw new Error('No hay párrafos suficientes para un estudio de esta entrada.');
    const m = llamarEstudio_(b, promptMapa_(concepto, ctx.sintesis, listaPasajes_(filas, filas.map((f, i) => i + 1), 700)), 16000);
    b.mapa = {
      definiciones: listaTextos_(m.definiciones, 12, 400), distinciones: listaTextos_(m.distinciones, 12, 300),
      latin: (Array.isArray(m.latin) ? m.latin : []).filter(x => x && x.termino).slice(0, 15)
        .map(x => ({ termino: String(x.termino).slice(0, 60), sentido: String(x.sentido || '').slice(0, 300) })),
      biblia: listaTextos_(m.biblia, 15, 120), adversarios: listaTextos_(m.adversarios, 10, 300),
      tensiones: listaTextos_(m.tensiones, 10, 300), evolucion: String(m.evolucion || '').slice(0, 800),
      relacionados: listaTextos_(m.relacionados, 15, 80), aspectos: listaTextos_(m.aspectos, 15, 200)
    };
    guardarBorrador_(clave, b);
    return 'mapa';
  }

  // 2. Tesis e índice
  if (!b.plan) {
    const r = llamarEstudio_(b, promptIndice_(concepto, ctx.sintesis, b.mapa), 12000);
    const plan = (Array.isArray(r.capitulos) ? r.capitulos : [])
      .filter(c => c && String(c.titulo || '').trim())
      .slice(0, 10)
      .map(c => ({
        titulo: String(c.titulo).trim().slice(0, 120), descripcion: String(c.descripcion || '').trim().slice(0, 300),
        terminos: listaTextos_(c.terminos, 12),
        subapartados: (Array.isArray(c.subapartados) ? c.subapartados : []).filter(s => s && String(s.titulo || '').trim()).slice(0, 4)
          .map(s => ({ titulo: String(s.titulo).trim().slice(0, 120), foco: String(s.foco || '').trim().slice(0, 300) }))
      }))
      .map(c => (c.subapartados.length ? c : Object.assign(c, { subapartados: [{ titulo: c.titulo, foco: c.descripcion }] })));
    if (plan.length < 3) throw new Error('Gemini no propuso un índice utilizable.');
    b.tesis = String(r.tesis || '').trim().slice(0, 1200);
    b.plan = plan;
    b.caps = plan.map(() => ({ ids: null, apartados: [], lecturas: null, claves: [], biblia: [] }));
    guardarBorrador_(clave, b);
    return 'indice';
  }

  // 3. Capítulos: un subapartado por paso y, al final de cada capítulo, la lectura atenta
  for (let k = 0; k < b.plan.length; k++) {
    const cap = b.plan[k], c = b.caps[k];
    if (c.vacio || c.lecturas) continue;

    if (!c.ids) {
      const filas = buscarAspecto_(concepto, cap, b.vectores);
      if (!filas.length) { c.vacio = true; guardarBorrador_(clave, b); return 'capitulo'; }
      c.ids = filas.map(f => Number(f.id));
      numerar_(b, c.ids);
    }
    const filas = sqlUno_(SQL_EST_.POR_IDS, ['{' + c.ids.join(',') + '}', 1600]) || [];
    const numeros = numerar_(b, filas.map(f => f.id));

    if (c.apartados.length < cap.subapartados.length) {
      const j = c.apartados.length;
      const r = llamarEstudio_(b, promptApartado_(concepto, b, k, j, filas, numeros), 24000);
      const texto = citasPermitidas_(r.texto, numeros).slice(0, 30000);
      if (!texto) throw new Error('Gemini no escribió «' + cap.subapartados[j].titulo + '».');
      c.apartados.push({ titulo: cap.subapartados[j].titulo, texto: texto, resumen: sinCitas_(r.resumen).slice(0, 400) });
      (Array.isArray(r.claves) ? r.claves : []).map(Number).forEach(n => { if (numeros.indexOf(n) !== -1 && c.claves.indexOf(n) === -1) c.claves.push(n); });
      (Array.isArray(r.biblia) ? r.biblia : []).forEach(x => {
        const ns = (Array.isArray(x && x.n) ? x.n : []).map(Number).filter(n => numeros.indexOf(n) !== -1);
        if (x && x.cita && ns.length) c.biblia.push({ cita: String(x.cita).trim().slice(0, 60), n: ns.slice(0, 6) });
      });
      guardarBorrador_(clave, b);
      return 'apartado';
    }

    // Lectura atenta de los textos clave del capítulo (2–4)
    let claves = c.claves.slice(0, 4);
    if (!claves.length) claves = numeros.slice(0, 2);
    const clavesFilas = claves.map(n => filas[numeros.indexOf(n)]).filter(Boolean);
    const r = llamarEstudio_(b, promptLecturas_(concepto, b, k, clavesFilas, claves), 16000);
    c.lecturas = (Array.isArray(r.lecturas) ? r.lecturas : [])
      .filter(l => l && claves.indexOf(Number(l.n)) !== -1 && String(l.texto || '').trim())
      .slice(0, 4)
      .map(l => ({ n: Number(l.n), titulo: String(l.titulo || '').trim().slice(0, 140),
        texto: citasPermitidas_(l.texto, numeros).slice(0, 8000) }));
    guardarBorrador_(clave, b);
    return 'lecturas';
  }

  const llenos = b.caps.filter(c => !c.vacio && c.apartados.length);
  if (!llenos.length) throw new Error('No hay párrafos suficientes para un estudio de esta entrada.');

  // 4. Relaciones con otras entradas del diccionario
  if (!b.relaciones) {
    let otras = [];
    try { otras = entradas_().map(e => e.nombre).filter(n => claveDe_(n) !== concepto.clave).slice(0, 600); } catch (e) { otras = []; }
    const r = llamarEstudio_(b, promptRelaciones_(concepto, b, otras), 12000);
    const porClave = {};
    otras.forEach(n => { porClave[claveDe_(n)] = n; });
    b.relaciones = {
      texto: sinCitas_(r.texto).slice(0, 10000),
      entradas: listaTextos_(r.entradas, 12).map(n => porClave[claveDe_(n)]).filter(Boolean)
    };
    guardarBorrador_(clave, b);
    return 'relaciones';
  }

  // 5. Revisión: puentes entre capítulos y arreglos puntuales
  if (!b.revisado) {
    const r = llamarEstudio_(b, promptRevision_(concepto, b), 16000);
    (Array.isArray(r.puentes) ? r.puentes : []).forEach(p => {
      const c = b.caps[Number(p && p.capitulo) - 1];
      if (c && !c.vacio) c.puente = sinCitas_(p.texto).slice(0, 1500);
    });
    let aplicados = 0;
    (Array.isArray(r.cambios) ? r.cambios : []).slice(0, 20).forEach(x => {
      const m = String((x && x.donde) || '').match(/C?(\d+)\.(\d+)/);
      const a = m && b.caps[Number(m[1]) - 1] && b.caps[Number(m[1]) - 1].apartados[Number(m[2]) - 1];
      const buscar = String((x && x.buscar) || '');
      if (!a || buscar.length < 20 || a.texto.split(buscar).length !== 2) return; // solo si aparece exactamente una vez
      const reemplazar = citasPermitidas_(String(x.reemplazar || ''), numerosCitados_(buscar));
      a.texto = a.texto.replace(buscar, () => reemplazar).replace(/\n{3,}/g, '\n\n').trim();
      aplicados++;
    });
    b.revisado = { cambios: aplicados };
    guardarBorrador_(clave, b);
    return 'revision';
  }

  // 6. Cierre y publicación
  const cierre = llamarEstudio_(b, promptCierre_(concepto, b), 12000);
  const capitulos = [];
  b.caps.forEach((c, k) => {
    if (c.vacio || !c.apartados.length) return;
    capitulos.push({
      titulo: b.plan[k].titulo, puente: c.puente || '',
      apartados: c.apartados.map(a => ({ titulo: a.titulo, texto: a.texto })),
      lecturas: c.lecturas || [], claves: c.claves.slice(0, 8)
    });
  });

  // Textos bíblicos: se juntan los de todos los capítulos (por cita).
  const biblia = [], porCita = {};
  b.caps.forEach(c => (c.biblia || []).forEach(x => {
    const k = x.cita.replace(/\s+/g, ' ').toLowerCase();
    if (!porCita[k]) { porCita[k] = { cita: x.cita, n: [] }; biblia.push(porCita[k]); }
    x.n.forEach(n => { if (porCita[k].n.indexOf(n) === -1) porCita[k].n.push(n); });
  }));

  const citados = {};
  capitulos.forEach(c => {
    c.apartados.forEach(a => numerosCitados_(a.texto).forEach(n => { citados[n] = true; }));
    c.lecturas.forEach(l => { citados[l.n] = true; numerosCitados_(l.texto).forEach(n => { citados[n] = true; }); });
  });
  biblia.forEach(x => { x.n = x.n.filter(n => citados[n]).sort((p, q) => p - q); });
  const refs = b.pasajes.map((id, i) => ({ n: i + 1, id: id })).filter(r => citados[r.n]);

  const publicado = {
    version: 2, tesis: sinCitas_(b.tesis),
    introduccion: sinCitas_(cierre.introduccion).slice(0, 8000),
    capitulos: capitulos,
    relaciones: b.relaciones,
    conclusion: sinCitas_(cierre.conclusion).slice(0, 10000),
    glosario: (Array.isArray(cierre.glosario) ? cierre.glosario : []).filter(g => g && g.termino && g.sentido).slice(0, 25)
      .map(g => ({ termino: String(g.termino).trim().slice(0, 60), sentido: sinCitas_(g.sentido).slice(0, 500) })),
    biblia: biblia.filter(x => x.n.length).sort((p, q) => p.cita.localeCompare(q.cita, 'es')),
    refs: refs, vectores: !!b.vectores, modelo: b.modelo,
    uso: b.uso || null
  };
  sql_(SQL_EST_.PUBLICAR, [clave, JSON.stringify(publicado)]);
  console.log('Estudio «' + concepto.nombre + '»: ' + capitulos.length + ' capítulos, ' + refs.length + ' párrafos citados, ' +
    (b.uso ? b.uso.llamadas + ' llamadas, ' + b.uso.entrada + ' tokens de entrada y ' + b.uso.salida + ' de salida' : ''));
  return 'hecho';
}
