/**
 * ============================================================
 * AUGUSTINUS · ESTUDIO A FONDO (solo lo pide el propietario; lo leen todos)
 * ============================================================
 *
 * Desarrolla al máximo una entrada que ya tiene ficha, por pasos (cada paso es una
 * llamada a Gemini y se guarda, para no chocar con el límite de 6 minutos de Apps Script):
 *   1. Índice: Gemini propone 5–8 capítulos (aspectos) con sus propios términos.
 *   2. Un capítulo por paso: búsqueda de párrafos para ESE aspecto y Gemini lo escribe citando [n].
 *   3. Cierre: introducción y conclusión. Entonces se publica.
 * Lo hace procesarCola (activador cada 5 minutos) antes que las fichas del lote.
 * Mientras se rehace, los lectores siguen viendo la versión publicada anterior.
 */

const SQL_EST_ = {
  SIGUIENTE: `select jsonb_build_object('clave', clave, 'estado', estado, 'intentos', intentos) as j
    from estudios where estado in ('pendiente', 'trabajando') order by pedido limit 1`,

  PEDIR: `insert into estudios (clave, estado) values ($1, 'pendiente')
    on conflict (clave) do update set estado = 'pendiente', borrador = null, error = null, intentos = 0, pedido = now()
    returning jsonb_build_object('clave', clave) as j`,

  CONTEXTO: `select jsonb_build_object(
      'concepto', (select jsonb_build_object('clave', clave, 'nombre', nombre, 'descripcion', descripcion,
                     'terminos', to_jsonb(terminos), 'relacionados', to_jsonb(relacionados)) from conceptos where clave = $1),
      'sintesis', (select sintesis from fichas where clave = $1),
      'borrador', (select borrador from estudios where clave = $1)) as j`,

  GUARDAR_BORRADOR: `update estudios set borrador = $2::jsonb, estado = 'trabajando'
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  PUBLICAR: `update estudios set publicado = $2::jsonb, borrador = null, estado = 'hecho', hecho = now(), error = null, intentos = 0
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

  FALLO: `update estudios set intentos = intentos + 1, estado = $2, error = $3
    where clave = $1 returning jsonb_build_object('clave', clave) as j`,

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
      'paso', coalesce(jsonb_array_length(e.borrador->'capitulos'), 0), 'pasos', coalesce(jsonb_array_length(e.borrador->'plan'), 0))
      order by e.pedido desc), '[]'::jsonb) as j
    from (select * from estudios order by pedido desc limit 50) e join conceptos c on c.clave = e.clave`,

  // Párrafos de UN aspecto: deben contener el concepto Y el aspecto (con variedad de obras).
  ASPECTO_TEXTO: `
    with q as (select websearch_to_tsquery('aug_es', $1) && websearch_to_tsquery('aug_es', $2) as tq),
    c as (select p.id, p.obra_id, ts_rank_cd(p.tsv, q.tq, 32) as s
          from parrafos p, q where p.tsv @@ q.tq order by s desc limit 300),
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
              where p.tsv @@ q.tq order by s desc limit 150) x),
    vec as (select id, row_number() over (order by dist) as r from (
              select p.id, p.embedding <=> $3::halfvec as dist from parrafos p
              where p.embedding is not null order by dist limit 150) y),
    fus as (select id, sum(1.0 / (60 + r)) as s from (select id, r from lex union all select id, r from vec) z group by id),
    d as (select f.id, f.s, row_number() over (partition by p.obra_id order by f.s desc) as k
          from fus f join parrafos p on p.id = f.id),
    e as (select * from d where k <= $4 order by s desc limit $5)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'obra', o.id, 'titulo', o.titulo, 'seccion', p.seccion, 'numero', p.numero, 'texto', left(p.texto, $6))
        order by e.s desc), '[]'::jsonb) as j
    from e join parrafos p on p.id = e.id join obras o on o.id = p.obra_id`
};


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
  const r = sqlUno_(SQL_EST_.LEER, [claveDe_(clave), 2000]);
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

  return {
    estado: r.estado, hecho: r.hecho ? new Date(r.hecho).getTime() : 0,
    nombre: r.nombre, descripcion: r.descripcion || '', terminos: r.terminos || [],
    estudio: {
      introduccion: r.estudio.introduccion || '', conclusion: r.estudio.conclusion || '',
      capitulos: r.estudio.capitulos || [], vectores: !!r.estudio.vectores, modelo: r.estudio.modelo || ''
    },
    pasajes: pasajes
  };
}


// ============================================================
// PREPARARLO PASO A PASO (lo llama procesarCola)
// ============================================================

function promptPlanEstudio_(concepto, sintesis) {
  const ficha = sintesis ? ('Ficha breve ya escrita (contexto):\n' + (sintesis.resumen || '') + '\nApartados: ' +
    (sintesis.apartados || []).map(a => a.titulo).filter(Boolean).join(' · ') + '\n\n') : '';
  return 'Eres especialista en san Agustín. Vas a escribir un ESTUDIO A FONDO (8–15 páginas) sobre «' + concepto.nombre +
    '» en su pensamiento, para un estudiante de teología.\nDescripción: ' + (concepto.descripcion || '') + '\n\n' + ficha +
    'Propón el índice: entre 5 y 8 capítulos que, juntos, desarrollen el concepto al máximo. Por ejemplo (solo los que tengan sentido ' +
    'para ESTE concepto): vocabulario y definiciones; fundamento bíblico y exégesis; dimensión cristológica; eclesial y sacramental; ' +
    'moral y espiritual; frente a maniqueos, donatistas o pelagianos; evolución de su pensamiento.\n\n' +
    'Devuelve SOLO un JSON:\n{"aspectos": [{"titulo": "título del capítulo", "descripcion": "una frase: qué trata", ' +
    '"terminos": ["entre 5 y 12 palabras o expresiones en español que aparecerían en los párrafos sobre ESTE aspecto; no repitas el nombre del concepto"]}]}';
}


function promptCapitulo_(concepto, b, aspecto, filas, numeros) {
  const k = b.capitulos.length + 1;
  const recorte = t => (t.length > 1000 ? t.slice(0, 1000).replace(/\s+\S*$/, '') + ' […]' : t);
  const lista = filas.map((p, i) => '[' + numeros[i] + '] ' + p.titulo + (p.seccion ? ' — ' + p.seccion : '') +
    (p.numero ? ', n. ' + p.numero : '') + '\n' + recorte(String(p.texto || ''))).join('\n\n');

  return 'Eres especialista en san Agustín. Escribes el capítulo ' + k + ' de ' + b.plan.length + ', «' + aspecto.titulo +
    '», de un estudio a fondo sobre «' + concepto.nombre + '» en su pensamiento, para un estudiante de teología.\n' +
    'Qué trata este capítulo: ' + (aspecto.descripcion || '') + '\n' +
    'Índice completo (no repitas lo que toca a otros capítulos): ' + b.plan.map((a, i) => (i + 1) + '. ' + a.titulo).join(' · ') + '\n\n' +
    'Usa SOLO los pasajes numerados de abajo (traducción española de sus obras). No añadas obras, citas ni datos que no estén en ellos.\n\n' +
    'Devuelve SOLO un JSON:\n{"texto": "entre 4 y 8 párrafos, separados por una línea en blanco", "claves": [números de los 2 a 4 pasajes más importantes]}\n\n' +
    'Reglas:\n- Cada afirmación lleva cita con el número del pasaje entre corchetes, tal como aparece abajo: [' + numeros[0] + '] o [' +
    numeros.slice(0, 2).join(', ') + '].\n- Comenta con detalle 2 o 3 textos clave: qué dice Agustín, en qué contexto y por qué importa.\n' +
    '- Señala distinciones, matices y tensiones; si los pasajes muestran cambios a lo largo de su vida, dilo.\n' +
    '- Citas literales solo breves (menos de 15 palabras) entre «».\n- Español claro y sobrio, en tercera persona («Agustín sostiene…»).\n\n' +
    'PASAJES\n\n' + lista;
}


function promptCierreEstudio_(concepto, b) {
  const caps = b.capitulos.map((c, i) => (i + 1) + '. ' + c.titulo + ': ' + String(c.texto || '').replace(/\[[\d,\s]+\]/g, '').slice(0, 700)).join('\n\n');
  return 'Has escrito un estudio a fondo sobre «' + concepto.nombre + '» en san Agustín, con estos capítulos (inicio de cada uno):\n\n' + caps + '\n\n' +
    'Devuelve SOLO un JSON:\n{"introduccion": "2 o 3 párrafos: qué es este concepto para Agustín, por qué es importante y cómo se organiza el estudio",\n' +
    ' "conclusion": "2 o 3 párrafos: síntesis, lo más característico de Agustín y su relación con otros conceptos"}\n' +
    'Sin citas entre corchetes. Español claro y sobrio, separando los párrafos con una línea en blanco.';
}


/** Párrafos para un aspecto: concepto Y aspecto; si salen pocos, solo el aspecto. */
function buscarAspecto_(concepto, aspecto, conVectores) {
  const n = AUGUSTINUS.PASAJES_CAPITULO;
  const tc = consultaTexto_(concepto.terminos || [concepto.nombre]);
  const ta = consultaTexto_(aspecto.terminos && aspecto.terminos.length ? aspecto.terminos : [aspecto.titulo]);

  let filas;
  if (conVectores) {
    const v = embeddingConsulta_(concepto.nombre + ' — ' + aspecto.titulo + ': ' + (aspecto.descripcion || ''));
    filas = sqlUno_(SQL_EST_.ASPECTO_MIXTA, [tc, ta, '[' + v.join(',') + ']', 4, n, 1600]) || [];
  } else {
    filas = sqlUno_(SQL_EST_.ASPECTO_TEXTO, [tc, ta, 4, n, 1600]) || [];
  }

  if (filas.length < 12) {
    const vistos = {};
    filas.forEach(f => { vistos[f.id] = true; });
    const mas = ((sqlUno_(SQL_.TEXTO, [ta, 300, 4, n, 1600]) || {}).filas || []).filter(f => !vistos[f.id]);
    filas = filas.concat(mas).slice(0, n);
  }
  return filas;
}


/** Solo citas [n] de la lista permitida. */
function citasPermitidas_(texto, permitidos) {
  const ok = {};
  permitidos.forEach(n => { ok[n] = true; });
  return String(texto || '').replace(/\[(\d+(?:\s*[,;–-]\s*\d+)*)\]/g, (m, g) => {
    const buenas = g.split(/[,;–-]/).map(x => Number(x.trim())).filter(x => ok[x]);
    return buenas.length ? '[' + buenas.join(', ') + ']' : '';
  }).replace(/[ \t]+\./g, '.').trim();
}


/** Da UN paso del estudio de una entrada. Devuelve 'plan', 'capitulo' o 'hecho'. */
function avanzarEstudio_(clave) {
  const ctx = sqlUno_(SQL_EST_.CONTEXTO, [clave]) || {};
  const concepto = ctx.concepto;
  if (!concepto) throw new Error('La entrada ya no existe.');
  let b = ctx.borrador;
  const modelo = PropertiesService.getScriptProperties().getProperty('AUGUSTINUS_MODELO_FICHA') || AUGUSTINUS.MODELO_TEXTO;

  // 1. Índice
  if (!b || !b.plan) {
    contarFichaHoy_('estudio');
    const bruta = llamarGemini_(promptPlanEstudio_(concepto, ctx.sintesis), { json: true, maxTokens: 3000, temperatura: 0.3, modelo: modelo }) || {};
    const aspectos = (Array.isArray(bruta) ? bruta : bruta.aspectos || [])
      .filter(a => a && String(a.titulo || '').trim())
      .slice(0, 8)
      .map(a => ({ titulo: String(a.titulo).trim().slice(0, 120), descripcion: String(a.descripcion || '').trim().slice(0, 300),
        terminos: listaTextos_(a.terminos, 12) }));
    if (aspectos.length < 3) throw new Error('Gemini no propuso un índice utilizable.');
    b = { plan: aspectos, capitulos: [], pasajes: [], vectores: usarVectores_(), modelo: modelo };
    sql_(SQL_EST_.GUARDAR_BORRADOR, [clave, JSON.stringify(b)]);
    return 'plan';
  }

  // 2. Un capítulo
  if (b.capitulos.length < b.plan.length) {
    const aspecto = b.plan[b.capitulos.length];
    const filas = buscarAspecto_(concepto, aspecto, b.vectores);
    if (!filas.length) {
      b.capitulos.push({ titulo: aspecto.titulo, texto: '', claves: [] }); // sin párrafos: el capítulo se omite al publicar
      sql_(SQL_EST_.GUARDAR_BORRADOR, [clave, JSON.stringify(b)]);
      return 'capitulo';
    }

    // Numeración única en todo el estudio: un mismo párrafo lleva siempre el mismo [n].
    const numeros = filas.map(f => {
      let i = b.pasajes.indexOf(Number(f.id));
      if (i === -1) { b.pasajes.push(Number(f.id)); i = b.pasajes.length - 1; }
      return i + 1;
    });

    let bruta;
    try {
      bruta = llamarGemini_(promptCapitulo_(concepto, b, aspecto, filas, numeros), { json: true, maxTokens: 7000, temperatura: 0.3, modelo: modelo });
    } catch (e) {
      if (!e.recitacion) throw e;
      bruta = llamarGemini_(promptCapitulo_(concepto, b, aspecto, filas, numeros) + '\n\nIMPORTANTE: no copies frases de los pasajes; explica con tus palabras.',
        { json: true, maxTokens: 7000, temperatura: 0.4, modelo: modelo });
    }
    const texto = citasPermitidas_(bruta && bruta.texto, numeros).slice(0, 14000);
    if (!texto) throw new Error('Gemini no escribió el capítulo «' + aspecto.titulo + '».');
    b.capitulos.push({
      titulo: aspecto.titulo, texto: texto,
      claves: (Array.isArray(bruta.claves) ? bruta.claves : []).map(Number).filter(x => numeros.indexOf(x) !== -1).slice(0, 6)
    });
    sql_(SQL_EST_.GUARDAR_BORRADOR, [clave, JSON.stringify(b)]);
    return 'capitulo';
  }

  // 3. Cierre y publicación
  const capitulos = b.capitulos.filter(c => c.texto);
  if (!capitulos.length) throw new Error('No hay párrafos suficientes para un estudio de esta entrada.');
  const cierre = llamarGemini_(promptCierreEstudio_(concepto, { capitulos: capitulos }), { json: true, maxTokens: 3000, temperatura: 0.3, modelo: modelo }) || {};

  const citados = {};
  capitulos.forEach(c => String(c.texto).replace(/\[([\d,\s]+)\]/g, (m, g) => { g.split(',').forEach(n => { citados[Number(n)] = true; }); return m; }));
  const refs = b.pasajes.map((id, i) => ({ n: i + 1, id: id })).filter(r => citados[r.n]);

  const publicado = {
    introduccion: String(cierre.introduccion || '').replace(/\[[\d,\s]+\]/g, '').trim().slice(0, 5000),
    capitulos: capitulos,
    conclusion: String(cierre.conclusion || '').replace(/\[[\d,\s]+\]/g, '').trim().slice(0, 5000),
    refs: refs, vectores: !!b.vectores, modelo: b.modelo || modelo
  };
  sql_(SQL_EST_.PUBLICAR, [clave, JSON.stringify(publicado)]);
  console.log('Estudio «' + concepto.nombre + '»: ' + capitulos.length + ' capítulos, ' + refs.length + ' párrafos citados');
  return 'hecho';
}
