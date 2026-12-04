// El diccionario completo contra un Postgres de verdad (PGlite + pgvector), con Gemini simulado:
// lectores sin Gemini, propietario con Gemini, pendientes, alias, tope diario, lectura y panel.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cargarProyecto } from './apps-script.mjs';
import { crearPostgres, ESQUEMA } from './pg-sincrono.mjs';
import { OBRAS, vectorFalso, geminiFalso } from './corpus.mjs';

let pg;
const igual = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m); // los arrays vienen de otro «mundo» (vm)
const INVITADOS = JSON.stringify({
  ana123: { nombre: 'Ana', correo: 'ana@correo.es', alta: '2026-12-01' },
  pyo456: { nombre: 'Yo (propietario)', rol: 'propietario', alta: '2026-12-01' }
});

before(() => {
  pg = crearPostgres();
  pg.ejecutar(ESQUEMA);
  for (const o of OBRAS) {
    const id = pg.consulta('insert into obras (slug, titulo, categoria, tomo, url, orden, parrafos) values ($1,$2,$3,$4,$5,$6,$7) returning id',
      [o.slug, o.titulo, o.categoria, o.tomo, o.url, o.orden, o.parrafos.length])[0].id;
    o.parrafos.forEach((p, i) => {
      const v = vectorFalso('title: ' + o.titulo + ' · ' + p.seccion + ' | text: ' + p.texto);
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      pg.consulta('insert into parrafos (obra_id, orden, seccion, numero, texto, embedding) values ($1,$2,$3,$4,$5,$6::halfvec)',
        [Number(id), i + 1, p.seccion, p.numero || null, p.texto, '[' + v.map(x => x / n).join(',') + ']']);
    });
  }
});

after(() => pg && pg.cerrar());

function proyecto(extra = {}) {
  const gemini = [];
  const peticionesNeon = [];
  const p = cargarProyecto('app', {
    propiedades: { LECTURA_INVITADOS: INVITADOS, ...(extra.propiedades || {}) },
    responder: peticion => {
      if (/\/sql$/.test(peticion.url)) { peticionesNeon.push(peticion); return pg.responderNeon(peticion); }
      if (/generativelanguage/.test(peticion.url)) return geminiFalso(gemini)(peticion);
      throw new Error('Petición inesperada: ' + peticion.url);
    }
  });
  return { p, gemini, peticionesNeon };
}

const LECTORA = 'ana123|iPhone';
const DUENO = 'pyo456|Mac';

test('conexión: Neon por HTTPS al host directo, con la cadena en la cabecera', () => {
  const { p, peticionesNeon } = proyecto();
  p.ctx.webObras(LECTORA);
  const r = peticionesNeon[0];
  assert.equal(r.url, 'https://ep-prueba-123.eu-central-1.aws.neon.tech/sql', 'sin «-pooler»');
  assert.match(r.headers['Neon-Connection-String'], /^postgresql:\/\/yo:secreto@ep-prueba-123\.eu-central-1/);
  assert.ok(!JSON.stringify(p.ctx.webObras(LECTORA)).includes('secreto'), 'la clave nunca sale a la web');
});

test('lectora sin ficha: párrafos por palabras, queda pendiente y NO se usa Gemini', () => {
  const { p, gemini } = proyecto();
  const r = p.ctx.webDiccionario(LECTORA, 'Sacerdocio', 'diccionario');
  assert.equal(r.tipo, 'resultados');
  assert.equal(r.puedeGenerar, false);
  assert.equal(r.pendiente, true);
  assert.ok(r.pasajes.length >= 1);
  assert.ok(r.pasajes.every(x => /sacerdoci/i.test(x.texto)));
  assert.equal(gemini.length, 0, 'ni una llamada a Gemini');

  p.ctx.webDiccionario('ana123|Android', 'sacerdocio', 'diccionario');
  const pend = pg.consulta("select veces, lectores from pendientes where clave = 'sacerdocio'")[0];
  assert.equal(pend.veces, '2');
  assert.equal(pend.lectores, '{"Ana"}');

  assert.throws(() => p.ctx.webGenerarFicha(LECTORA, 'sacerdocio'), /Solo el propietario/);
  assert.equal(gemini.length, 0);
  assert.throws(() => p.ctx.webDiccionario('falso|x', 'gracia'), /incorrecto/);
});

test('búsqueda por palabras exactas: sin tildes ni mayúsculas, y sin pendientes', () => {
  const { p } = proyecto();
  const r = p.ctx.webDiccionario(LECTORA, 'CORAZON inquieto', 'texto');
  assert.equal(r.modo, 'texto');
  assert.equal(r.total, 1);
  assert.match(r.pasajes[0].texto, /corazón está inquieto/);
  assert.equal(r.pasajes[0].titulo, 'Las Confesiones');
  assert.equal(pg.consulta("select count(*) as n from pendientes where clave like 'corazon%'")[0].n, '0');
});

test('propietario: prepara la ficha con Gemini, se guarda y la ven todos (también por un alias)', () => {
  const { p, gemini } = proyecto();

  const r0 = p.ctx.webDiccionario(DUENO, 'sacerdocio', 'diccionario');
  assert.equal(r0.tipo, 'resultados');
  assert.equal(r0.puedeGenerar, true);
  assert.equal(r0.pendiente, false, 'lo que buscas tú no queda pendiente');

  const f = p.ctx.webGenerarFicha(DUENO, 'sacerdocio');
  assert.equal(f.tipo, 'ficha');
  assert.equal(f.entrada.nombre, 'Sacerdocio');
  assert.ok(gemini.some(g => /:batchEmbedContents$/.test(g.url)), 'vector de la consulta');
  assert.equal(gemini.filter(g => /:generateContent$/.test(g.url)).length, 2, 'concepto + síntesis');

  // Párrafos: los de palabras y los de significado, con el más claro arriba.
  assert.ok(f.pasajes.length >= 4);
  assert.ok(f.pasajes.some(x => /Melquisedec/.test(x.texto)));
  assert.ok(f.pasajes.some(x => /ungidos/.test(x.texto)));
  igual(f.pasajes.map(x => x.n), f.pasajes.map((_, i) => i + 1));

  // Síntesis limpia: [99] no existe → fuera; apartado vacío → fuera; claves válidas.
  assert.match(f.sintesis.apartados[0].texto, /\[1\]\.$/);
  assert.equal(f.sintesis.apartados.length, 2);
  igual(f.sintesis.claves, [1, 2]);

  // Guardado y fuera de pendientes.
  assert.equal(pg.consulta("select count(*) as n from pendientes where clave = 'sacerdocio'")[0].n, '0');
  const alias = pg.consulta("select alias from conceptos where clave = 'sacerdocio'")[0].alias;
  assert.match(alias, /sacerdotal/);

  // Una lectora, ahora: ficha al momento, sin Gemini; y por «sacerdotal» llega a la misma entrada.
  const { p: p2, gemini: g2 } = proyecto();
  const l1 = p2.ctx.webDiccionario(LECTORA, 'sacerdocio', 'diccionario');
  assert.equal(l1.tipo, 'ficha');
  assert.equal(l1.puedeGenerar, false);
  const l2 = p2.ctx.webDiccionario(LECTORA, 'Sacerdotal', 'diccionario');
  assert.equal(l2.tipo, 'ficha');
  assert.equal(l2.alias, 'Sacerdotal');
  assert.equal(l2.pasajes.length, f.pasajes.length);
  assert.equal(g2.length, 0);
  assert.equal(pg.consulta("select consultas from fichas where clave = 'sacerdocio'")[0].consultas, '2');

  const entradas = p2.ctx.webEntradas(LECTORA);
  igual(entradas.map(e => e.nombre), ['Sacerdocio']);
  assert.equal(entradas[0].pasajes, f.pasajes.length);
});

test('tope diario de fichas y fallo de Gemini sin dejar nada a medias', () => {
  const { p } = proyecto({ propiedades: { AUGUSTINUS_FICHAS_DIA: '1' } });
  p.ctx.webGenerarFicha(DUENO, 'gracia');
  assert.throws(() => p.ctx.webGenerarFicha(DUENO, 'caridad'), /máximo de 1 fichas/);
  assert.equal(pg.consulta("select count(*) as n from fichas where clave = 'caridad'")[0].n, '0');
});

test('leer: párrafos de una obra en orden, con su sección, e índice de secciones', () => {
  const { p } = proyecto();
  const obras = p.ctx.webObras(LECTORA);
  igual(obras.map(o => o.slug), ['confessioni', 'cdd', 'discorsi'], 'en el orden de la web');
  const cdd = obras.find(o => o.slug === 'cdd');

  const r = p.ctx.webLeer(LECTORA, cdd.id, 2, 2);
  assert.equal(r.obra.titulo, 'La ciudad de Dios');
  assert.equal(r.total, 5);
  igual(r.parrafos.map(x => x.orden), [2, 3]);
  assert.equal(r.parrafos[1].seccion, 'Libro X · Capítulo 20');

  const indice = p.ctx.webIndiceObra(LECTORA, cdd.id);
  assert.equal(indice.length, 5);
  igual(indice[0], { s: 'Libro X · Capítulo 5', o: 1 });
  assert.throws(() => p.ctx.webLeer(LECTORA, 999, 1, 5), /No se pudo/);
});

test('panel: solo tú; cifras, pendientes, borrar ficha y código de propietario', () => {
  const { p } = proyecto();
  assert.throws(() => p.ctx.panelDiccionario(), /propietario/);
  assert.throws(() => p.ctx.panelGenerarFicha('fe'), /propietario/);

  p.ctx.webDiccionario(LECTORA, 'retórica', 'diccionario');
  p.ctx.__propietario = true;
  const d = p.ctx.panelDiccionario();
  assert.equal(d.estadisticas.obras, 3);
  assert.equal(d.estadisticas.parrafos, 12);
  assert.equal(d.estadisticas.vectores, 12);
  assert.ok(d.pendientes.some(x => x.clave === 'retorica'));
  assert.ok(d.fichas.length >= 1);

  p.ctx.panelDescartarPendiente('Retórica');
  assert.ok(!p.ctx.panelDiccionario().pendientes.some(x => x.clave === 'retorica'));

  const borradas = p.ctx.panelBorrarFicha('gracia');
  assert.equal(borradas.borradas, 1);

  const c = p.ctx.panelCrearMiCodigo();
  assert.match(c.codigo, /^p[0-9a-f]{17}$/);
  p.ctx.__propietario = false;
  assert.equal(p.ctx.webEntrar(c.codigo + '|x').propietario, true);
  assert.equal(p.ctx.webEntrar(LECTORA).propietario, false);
});

test('todas las funciones públicas están protegidas (como auditarFunciones)', () => {
  const { p } = proyecto();
  const libres = new Set(p.evaluar('FUNCIONES_LIBRES_'));
  const sinProteger = Object.keys(p.ctx).filter(k => {
    const f = p.ctx[k];
    return typeof f === 'function' && !/_$/.test(k) && !libres.has(k) && !f.protegida_;
  });
  igual(sinProteger, []);
  assert.throws(() => p.ctx.probarConexionGemini(), /propietario/, 'nadie puede gastar Gemini desde fuera');
  assert.throws(() => p.ctx.medirBusqueda(), /propietario/);
});

test('a un lector no se le enseñan errores internos; a ti sí', () => {
  const roto = cargarProyecto('app', {
    propiedades: { LECTURA_INVITADOS: INVITADOS },
    responder: () => ({ getResponseCode: () => 400, getContentText: () => JSON.stringify({ message: 'relation "obras" does not exist' }) })
  });
  assert.throws(() => roto.ctx.webObras(LECTORA), /^Error: No se pudo completar la operación/);
  assert.throws(() => roto.ctx.webObras(DUENO), /does not exist/);
});


test('sin vectores suficientes: la ficha elige párrafos solo por palabras (sin gastar el vector)', () => {
  const guardados = pg.consulta("select count(*) as n from parrafos where embedding is not null")[0].n;
  pg.consulta("update parrafos set embedding = null where id > 2"); // 2 de 12: muy por debajo del 95 %
  try {
    const { p, gemini } = proyecto();
    const f = p.ctx.webGenerarFicha(DUENO, 'misericordia');
    assert.equal(f.entrada.nombre, 'Misericordia');
    assert.ok(!gemini.some(g => /:batchEmbedContents$/.test(g.url)), 'sin vector de consulta');
    assert.ok(f.pasajes.every(x => /misericordia/i.test(x.texto)));
    assert.equal(pg.consulta("select vectores from fichas where clave = 'misericordia'")[0].vectores, 'f');
  } finally {
    // Volver a dejar los vectores para el resto de pruebas.
    for (const o of OBRAS) o.parrafos.forEach((pp, i) => {
      const v = vectorFalso('title: ' + o.titulo + ' · ' + pp.seccion + ' | text: ' + pp.texto);
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
      pg.consulta('update parrafos set embedding = $1::halfvec where texto = $2', ['[' + v.map(x => x / n).join(',') + ']', pp.texto]);
    });
    assert.equal(pg.consulta("select count(*) as n from parrafos where embedding is not null")[0].n, guardados);
  }
});

test('rehacer una ficha conserva su entrada y sus términos (no vuelve a ampliar el concepto)', () => {
  const { p, gemini } = proyecto();
  p.ctx.webGenerarFicha(DUENO, 'sacerdocio');
  const antes = pg.consulta("select terminos from conceptos where clave = 'sacerdocio'")[0].terminos;
  gemini.length = 0;
  const f = p.ctx.webGenerarFicha(DUENO, 'Sacerdocio', 'sacerdocio');
  assert.equal(f.entrada.clave, 'sacerdocio');
  assert.equal(gemini.filter(g => /:generateContent$/.test(g.url)).length, 1, 'solo la síntesis');
  assert.equal(pg.consulta("select terminos from conceptos where clave = 'sacerdocio'")[0].terminos, antes);
  assert.equal(pg.consulta("select vectores from fichas where clave = 'sacerdocio'")[0].vectores, 't');
});

test('lote: Gemini propone, se encola sin duplicados, procesarCola hace las fichas y se apaga sola', () => {
  proyecto().p.ctx.webGenerarFicha(DUENO, 'sacerdocio'); // que exista, aunque esta prueba se ejecute sola
  const { p } = proyecto(); // (en Apps Script cada llamada empieza de cero: aquí, un proyecto nuevo)
  pg.consulta("delete from conceptos where clave in ('gracia', 'caridad', 'tiempo')");
  assert.throws(() => p.ctx.panelEncolar('Gracia'), /propietario/);
  assert.throws(() => p.ctx.procesarCola({}), /propietario/, 'solo tú o tu activador');

  p.ctx.__propietario = true;
  const propuesta = p.ctx.panelProponerEntradas(100);
  igual(propuesta.lista, ['Caridad', 'Gracia', 'Tiempo'], 'sin Sacerdocio (ya tiene ficha) ni duplicados');

  const e = p.ctx.panelEncolar('1. Caridad\n- Sacerdotal\nTiempo, gracia\nFallo');
  assert.equal(e.anadidas, 4, 'Sacerdotal ya tiene ficha (es un alias de Sacerdocio)');
  assert.equal(p.ctx.__disparadores.length, 1);
  assert.equal(p.ctx.__disparadores[0].funcion, 'procesarCola');
  p.ctx.__propietario = false;

  // El activador (ya sin tu sesión) hace el trabajo.
  const r = p.ctx.procesarCola({ triggerUid: 'd0' });
  assert.equal(r.estado, 'terminado');
  assert.equal(r.hechas + r.saltadas, 3);
  assert.equal(r.fallos, 3, '«Fallo»: tres intentos y queda con error');
  assert.equal(p.ctx.__disparadores.length, 0, 'cola vacía: se quita el activador');
  for (const c of ['caridad', 'tiempo', 'gracia']) assert.equal(pg.consulta('select count(*) as n from fichas where clave = $1', [c])[0].n, '1', c);

  p.ctx.__propietario = true;
  const d = p.ctx.panelDiccionario();
  assert.equal(d.cola.errores, 1);
  assert.equal(d.cola.listaErrores[0].consulta, 'Fallo');
  assert.match(d.cola.listaErrores[0].error, /HTTP 500/);
  assert.equal(d.cola.pendientes, 0);
  assert.equal(d.cola.usaVectores, true);

  // Rehacer: solo las hechas sin vectores, o todas.
  pg.consulta("update fichas set vectores = (clave <> 'tiempo')");
  assert.equal(p.ctx.panelRehacerTodas('sin_vectores').encoladas, 1);
  assert.ok(p.ctx.panelRehacerTodas('todas').encoladas >= 4);
  p.ctx.panelCola('vaciar');
  assert.equal(p.ctx.panelDiccionario().cola.pendientes, 0);
});

test('lote: tope diario y pausa', () => {
  pg.consulta('delete from cola_fichas');
  pg.consulta("delete from conceptos where clave in ('fe', 'esperanza')");
  const { p } = proyecto({ propiedades: { AUGUSTINUS_LOTE_DIA: '1' } });
  p.ctx.__propietario = true;
  p.ctx.panelEncolar('Fe\nEsperanza');
  p.ctx.__propietario = false;

  const r = p.ctx.procesarCola({ triggerUid: 'd0' });
  assert.equal(r.estado, 'tope diario');
  assert.ok(r.hechas + r.saltadas <= 1);
  assert.equal(p.ctx.procesarCola({ triggerUid: 'd0' }).estado, 'esperando', 'no vuelve a intentarlo hasta dentro de 3 h');

  p.ctx.__propietario = true;
  const c = p.ctx.panelCola('pausar');
  assert.equal(c.pausa, true);
  assert.equal(c.pendientes, 1);
  assert.equal(p.ctx.procesarCola().estado, 'en pausa');
  p.ctx.panelCola('vaciar');
});


test('estudio a fondo: solo lo pides tú, se prepara por pasos, lo leen todos y al rehacerlo sigue visible', () => {
  pg.consulta('delete from cola_fichas');
  proyecto().p.ctx.webGenerarFicha(DUENO, 'sacerdocio');

  assert.throws(() => proyecto().p.ctx.webPedirEstudio(LECTORA, 'sacerdocio'), /Solo el propietario/);
  const pedido = proyecto().p;
  assert.equal(pedido.ctx.webPedirEstudio(DUENO, 'sacerdotal').clave, 'sacerdocio', 'por un alias también');
  assert.equal(pedido.ctx.__disparadores.length, 1);

  // Antes de prepararse: la ficha avisa de que está en marcha; el lector aún no tiene estudio.
  const f0 = proyecto().p.ctx.webDiccionario(LECTORA, 'sacerdocio', 'diccionario');
  assert.equal(f0.estudio.estado, 'pendiente');
  assert.equal(f0.estudio.publicado, false);
  assert.equal(proyecto().p.ctx.webEstudio(LECTORA, 'sacerdocio').estudio, null);

  // El activador (que instalaste al pedirlo): mapa, índice, 4 subapartados + 3 lecturas, relaciones, revisión y cierre.
  const { p: q, gemini: gq } = proyecto();
  q.ctx.__disparadores.push({ funcion: 'procesarCola', id: 'd0' });
  assert.throws(() => q.ctx.procesarCola({ triggerUid: 'otro' }), /propietario/, 'un activador que no es tuyo no pasa');
  const r2 = q.ctx.procesarCola({ triggerUid: 'd0' });
  assert.equal(r2.estudios, 1);
  const prompts = gq.filter(g => /:generateContent$/.test(g.url));
  assert.equal(prompts.length, 12, 'mapa + índice + 4 subapartados + 3 lecturas + relaciones + revisión + cierre');
  assert.ok(prompts.every(g => /gemini-3\.5-flash:generateContent$/.test(g.url)), 'el estudio usa su propio modelo');
  const segundo = prompts.find(g => /AHORA escribes el subapartado 1\.2/.test(g.cuerpo.contents[0].parts[0].text)).cuerpo.contents[0].parts[0].text;
  assert.match(segundo, /LO YA ESCRITO[\s\S]*1\.1 Sacerdote y víctima: Se explica el sentido/, 'cada paso sabe lo ya escrito');
  assert.match(segundo, /Tesis del estudio/);

  const e = proyecto().p.ctx.webEstudio(LECTORA, 'sacerdocio');
  assert.equal(e.estado, 'hecho');
  assert.equal(e.nombre, 'Sacerdocio');
  const d = e.estudio;
  assert.equal(d.version, 2);
  igual(d.capitulos.map(c => c.titulo), ['Cristo, único sacerdote', 'El pueblo sacerdotal', 'El ministerio']);
  igual(d.capitulos.map(c => c.apartados.length), [2, 1, 1], 'un capítulo sin subapartados lleva uno con su título');
  assert.ok(!/\[1\]/.test(d.tesis), 'la tesis va sin citas');
  assert.ok(!/999/.test(JSON.stringify(d)), 'las citas inventadas se quitan (texto, lecturas, biblia y revisión)');
  assert.ok(!/\[3\]/.test(d.introduccion), 'la introducción va sin citas');
  assert.match(d.capitulos[0].apartados[0].texto, /^Primer párrafo ya revisado/, 'la revisión se aplica');
  assert.equal(d.capitulos[0].puente, 'Puente del primer capítulo.');
  assert.equal(d.capitulos[0].lecturas.length, 1, 'la lectura de un pasaje que no es del capítulo se quita');
  igual(d.relaciones.entradas, ['Gracia'], 'solo entradas que existen');
  igual(d.glosario.map(g => g.termino), ['Sacerdos']);
  igual(d.biblia.map(x => x.cita), ['Heb 7,17']);
  assert.ok(d.uso.llamadas === 12 && d.uso.entrada > 0 && d.uso.salida === 12 * 150, 'cuenta los tokens');
  // Cada [n] citado tiene su párrafo, y los números no se repiten.
  const citados = new Set();
  const marcar = t => String(t).replace(/\[([\d,\s]+)\]/g, (m, g) => { g.split(',').forEach(n => citados.add(Number(n))); });
  d.capitulos.forEach(c => { c.apartados.forEach(a => marcar(a.texto)); c.lecturas.forEach(l => { citados.add(l.n); marcar(l.texto); }); });
  igual([...citados].sort((a, b) => a - b), e.pasajes.map(x => x.n));
  assert.equal(new Set(e.pasajes.map(x => x.id)).size, e.pasajes.length);

  const f1 = proyecto().p.ctx.webDiccionario(LECTORA, 'sacerdocio', 'diccionario');
  assert.equal(f1.estudio.publicado, true);

  // Rehacer: mientras se prepara, el lector sigue viendo el publicado.
  proyecto().p.ctx.webPedirEstudio(DUENO, 'sacerdocio');
  const e2 = proyecto().p.ctx.webEstudio(LECTORA, 'sacerdocio');
  assert.equal(e2.estado, 'pendiente');
  assert.equal(e2.estudio.capitulos.length, 3);
  pg.consulta("update estudios set estado = 'hecho', borrador = null");
});


test('estudio a fondo: si se acaba la cuota, espera y sigue donde lo dejó; tras un error, «Reintentar» no empieza de cero', () => {
  pg.consulta("delete from estudios");
  proyecto().p.ctx.webPedirEstudio(DUENO, 'sacerdocio');

  // Gemini corta por cuota diaria en la tercera llamada (el primer subapartado).
  let n = 0;
  const gem = [];
  const p = cargarProyecto('app', {
    propiedades: { LECTURA_INVITADOS: INVITADOS },
    responder: peticion => {
      if (/\/sql$/.test(peticion.url)) return pg.responderNeon(peticion);
      if (/:generateContent$/.test(peticion.url) && ++n === 3) {
        return { getResponseCode: () => 429, getContentText: () => '{"error":{"message":"Quota exceeded: GenerateRequestsPerDayPerProjectPerModel"}}' };
      }
      return geminiFalso(gem)(peticion);
    }
  });
  p.ctx.__disparadores.push({ funcion: 'procesarCola', id: 'd0' });
  const r = p.ctx.procesarCola({ triggerUid: 'd0' });
  assert.equal(r.estado, 'cuota diaria de Gemini');
  const b = pg.consulta("select borrador, estado from estudios where clave = 'sacerdocio'")[0];
  const borrador = typeof b.borrador === 'string' ? JSON.parse(b.borrador) : b.borrador;
  assert.equal(b.estado, 'trabajando');
  assert.ok(borrador.mapa && borrador.plan, 'el mapa y el índice ya están guardados');
  assert.equal(borrador.paso, 2);
  assert.ok(borrador.pasos >= 12);

  // Un error (no de cuota) lo deja en «error»; al pedirlo otra vez desde el Panel sigue desde el borrador.
  pg.consulta("update estudios set estado = 'error'");
  proyecto().p.ctx.webPedirEstudio(DUENO, 'sacerdocio');
  const c = pg.consulta("select borrador, estado from estudios where clave = 'sacerdocio'")[0];
  assert.equal(c.estado, 'pendiente');
  assert.ok(c.borrador, 'conserva lo hecho');

  const { p: q, gemini } = proyecto();
  q.ctx.__disparadores.push({ funcion: 'procesarCola', id: 'd0' });
  assert.equal(q.ctx.procesarCola({ triggerUid: 'd0' }).estudios, 1);
  assert.equal(gemini.filter(g => /:generateContent$/.test(g.url)).length, 10, 'no repite el mapa ni el índice');
  pg.consulta("update estudios set estado = 'hecho', borrador = null");
});
