// La web (Index.html) y el panel (Panel.html) en un navegador simulado (jsdom) con un google.script falso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'src');
const espera = (ms = 0) => new Promise(r => setTimeout(r, ms));

const PASAJES = [
  { n: 1, id: 11, obra: 1, orden: 1, titulo: 'La ciudad de Dios', slug: 'cdd', categoria: 'Dogmáticas', seccion: 'Libro X · Capítulo 5', numero: '1', texto: 'Cristo es a la vez sacerdote y sacrificio.' },
  { n: 2, id: 13, obra: 1, orden: 3, titulo: 'La ciudad de Dios', slug: 'cdd', categoria: 'Dogmáticas', seccion: 'Libro X · Capítulo 20', numero: '', texto: 'El sacerdocio de Cristo según el orden de Melquisedec.' },
  { n: 3, id: 31, obra: 3, orden: 3, titulo: 'Sermones', slug: 'discorsi', categoria: 'Homiléticas', seccion: 'Sermón 340', numero: '1', texto: 'Para vosotros soy obispo, oficio sacerdotal.' }
];

function ficha(nombre, alias, propietario = false) {
  return {
    tipo: 'ficha', consulta: alias || nombre, alias: alias || '',
    entrada: { clave: nombre.toLowerCase(), nombre, descripcion: 'Mediación de Cristo.', terminos: ['sacerdocio', 'sacerdote', 'sacerdotal'], latin: ['sacerdotium'],
      relacionados: [{ nombre: 'Sacrificio', ficha: true }, { nombre: 'Obispo', ficha: false }] },
    sintesis: { resumen: 'Cristo es el único sacerdote [1].', apartados: [{ titulo: 'Cristo', texto: 'Sacerdote y víctima [1, 2].\n\nY los fieles [3].' }], claves: [1], limites: 'Faltan pasajes sobre el sacerdocio de los obispos.' },
    pasajes: PASAJES, creada: Date.now(), modelo: 'm', puedeGenerar: propietario,
    estudio: nombre === 'Sacerdocio' ? { estado: 'hecho', publicado: true, paso: 0, pasos: 0, hecho: Date.now() } : null
  };
}

function resultados(consulta, { propietario = false, modo = 'diccionario' } = {}) {
  return { tipo: 'resultados', modo, consulta, clave: consulta.toLowerCase(), concepto: null, terminos: [consulta], total: 7,
    pasajes: PASAJES.map(p => ({ ...p, texto: p.texto + ' ' + consulta })), pendiente: !propietario && modo === 'diccionario', puedeGenerar: propietario };
}

async function abrirWeb({ codigo = 'ana123', propietario = false, ubicacion = {}, estudio = null } = {}) {
  const html = readFileSync(join(SRC, 'Index.html'), 'utf8')
    .replace("<?!= incluir_('Comun') ?>", readFileSync(join(SRC, 'Comun.html'), 'utf8'))
    .replace("<?!= incluir_('Docx') ?>", readFileSync(join(SRC, 'Docx.html'), 'utf8'))
    .replace('<?!= urlPublica ?>', JSON.stringify('https://script.google.com/macros/s/X/exec'));
  const llamadas = [];

  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://n-x.googleusercontent.com/userCodeAppPanel',
    beforeParse(w) {
      if (codigo) w.localStorage.setItem('augustinus_codigo', JSON.stringify(codigo));
      w.scrollTo = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.URL.createObjectURL = b => { w.__blob = b; return 'blob:x'; };
      if (!w.TextEncoder) w.TextEncoder = TextEncoder; // jsdom no lo trae; los navegadores sí
      w.URL.revokeObjectURL = () => {};
      w.navigator.clipboard = { writeText: async t => { w.__copiado = t; } };
      w.history.back = () => {};
      w.google = { script: {
        get run() {
          let ok = () => {}, ko = () => {};
          const cadena = new Proxy({}, { get(_, prop) {
            if (prop === 'withSuccessHandler') return f => { ok = f; return cadena; };
            if (prop === 'withFailureHandler') return f => { ko = f; return cadena; };
            return (...args) => {
              llamadas.push([prop, ...args]);
              setTimeout(() => {
                if (prop === 'webEntrar') ok({ respuestasNuevas: 0, propietario, nombre: 'X' });
                else if (prop === 'webEntradas') ok([{ clave: 'sacerdocio', nombre: 'Sacerdocio', descripcion: 'd', pasajes: 3 }, { clave: 'gracia', nombre: 'Gracia', descripcion: 'd', pasajes: 9 }]);
                else if (prop === 'webDiccionario') {
                  const q = args[1];
                  if (/^sacerd/i.test(q) && args[2] !== 'texto') ok(ficha('Sacerdocio', /sacerdotal/i.test(q) ? q : '', propietario));
                  else ok(resultados(q, { propietario, modo: args[2] }));
                }
                else if (prop === 'webGenerarFicha') propietario ? ok(ficha('Gracia', '', true)) : ko(new Error('Solo el propietario puede preparar fichas.'));
                else if (prop === 'webLeer') ok({ obra: { id: args[1], titulo: 'La ciudad de Dios', categoria: 'Dogmáticas', tomo: '16' }, total: 40, desde: args[2],
                  parrafos: Array.from({ length: args[3] }, (_, i) => ({ id: i, orden: args[2] + i, seccion: 'Libro X', numero: '', texto: 'Texto del párrafo ' + (args[2] + i) + ' sobre el sacerdote.' })) });
                else if (prop === 'webObras') ok([{ id: 1, slug: 'cdd', titulo: 'La ciudad de Dios', categoria: 'Dogmáticas', tomo: '16, 17', parrafos: 2000 },
                  { id: 2, slug: 'confessioni', titulo: 'Las Confesiones', categoria: 'Autobiográficas', tomo: '2', parrafos: 500 }]);
                else if (prop === 'webIndiceObra') ok(Array.from({ length: 20 }, (_, i) => ({ s: 'Libro ' + (i + 1), o: i * 10 + 1 })));
                else if (prop === 'webMisSugerencias') ok([]);
                else if (prop === 'webEstudio' && estudio) ok(estudio);
                else if (prop === 'webEstudio') ok({ estado: 'hecho', hecho: Date.now(), nombre: 'Sacerdocio', descripcion: 'd', terminos: ['sacerdocio'],
                  estudio: { introduccion: 'Introducción del estudio.', conclusion: 'Conclusión.', vectores: false, modelo: 'm', capitulos: [
                    { titulo: 'Cristo, único sacerdote', texto: 'Primer párrafo [7].\n\nSegundo [7, 9].', claves: [7] },
                    { titulo: 'El pueblo sacerdotal', texto: 'Los fieles [9].', claves: [] }] },
                  pasajes: [{ n: 7, id: 70, obra: 2, orden: 40, titulo: 'Sermones', categoria: 'Homiléticas', seccion: 'Sermón 1', numero: '', texto: 'Texto siete sobre el sacerdocio.' },
                    { n: 9, id: 90, obra: 2, orden: 41, titulo: 'Sermones', categoria: 'Homiléticas', seccion: 'Sermón 2', numero: '', texto: 'Texto nueve.' }] });
                else if (prop === 'webPedirEstudio') propietario ? ok({ clave: args[1], estado: 'pendiente' }) : ko(new Error('Solo el propietario puede preparar estudios.'));
                else ko(new Error('sin simular: ' + prop));
              }, 3);
            };
          } });
          return cadena;
        },
        history: { push() {}, replace() {}, setChangeHandler() {} },
        url: { getLocation(f) { f({ parameter: ubicacion, parameters: {}, hash: '' }); } }
      } };
    }
  });
  await espera(40);
  const w = dom.window;
  return { w, d: w.document, llamadas, buscar: async (q) => { w.document.getElementById('q').value = q; w.document.getElementById('btn-buscar').click(); await espera(60); } };
}

test('lectora: portada con el índice, búsqueda sin ficha anotada como pendiente y nunca prepara fichas', async () => {
  const { d, llamadas, buscar } = await abrirWeb();
  assert.match(d.querySelector('h1').textContent, /Diccionario/);
  assert.deepEqual([...d.querySelectorAll('.entrada-chip')].map(b => b.firstChild.textContent), ['Gracia', 'Sacerdocio']);

  await buscar('gracia');
  assert.match(d.getElementById('resultado').textContent, /Ha quedado anotada/);
  assert.match(d.getElementById('resultado').textContent, /7 párrafos con «gracia»/);
  assert.equal(d.querySelectorAll('.obra-grupo').length, 2, 'agrupados por obra');
  assert.ok(!llamadas.some(l => l[0] === 'webGenerarFicha'));
  assert.ok(d.querySelector('mark'), 'resalta los términos');
});

test('ficha: síntesis con citas que abren el párrafo en su contexto, alias y entradas relacionadas', async () => {
  const { w, d, llamadas, buscar } = await abrirWeb();
  await buscar('sacerdotal');
  const r = d.getElementById('resultado');
  assert.equal(r.querySelector('h1').textContent, 'Sacerdocio');
  assert.match(r.querySelector('.alias').textContent, /Has buscado «sacerdotal»/);
  assert.equal(r.querySelectorAll('.sintesis button.cita').length, 4, '[1] + [1, 2] + [3]');
  assert.equal(r.querySelectorAll('.sintesis p').length, 3, 'los párrafos del apartado se respetan');
  assert.match(r.querySelector('.limites').textContent, /obispos/);
  assert.ok(r.querySelector('.relacionados .chip.con-ficha'));
  assert.equal(r.querySelectorAll('.pasaje.clave').length, 1);

  r.querySelectorAll('.sintesis button.cita')[2].click(); // [2] → orden 3 de la obra 1
  await espera(40);
  const leer = llamadas.filter(l => l[0] === 'webLeer').pop();
  assert.deepEqual(leer.slice(2), [1, 1, 5], 'abre dos párrafos antes');
  assert.equal(d.querySelector('#lector-texto p.destacado').dataset.orden, '3');
  assert.ok(d.querySelector('#lector-texto mark'));

  d.querySelector('.lector-herr .btn.sec.peq').click(); // Copiar cita
  await espera(10);
  assert.match(w.__copiado, /^«Texto del párrafo 3 sobre el sacerdote\.» \(San Agustín, La ciudad de Dios, Libro X\)$/);

  w.cerrarHoja();
  w.descargarFicha();
  assert.match(d.getElementById('barra-descarga').textContent, /Descargar en Word/);
  w.copiarFicha();
  await espera(10);
  assert.match(w.__copiado, /^SACERDOCIO/);
  assert.match(w.__copiado, /PASAJES CITADOS\n\[1\] San Agustín, La ciudad de Dios, Libro X · Capítulo 5, n\. 1/);
});

test('propietario: la ficha se prepara sola la primera vez y luego se muestra', async () => {
  const { d, llamadas, buscar } = await abrirWeb({ codigo: 'pyo456', propietario: true });
  assert.match(d.getElementById('cab-estado').textContent, /propietario/);
  await buscar('gracia');
  assert.ok(llamadas.some(l => l[0] === 'webGenerarFicha' && l[2] === 'gracia'));
  await espera(40);
  assert.equal(d.querySelector('#resultado h1').textContent, 'Gracia');
  assert.ok([...d.querySelectorAll('#resultado .btn')].some(b => /Rehacer con Gemini/.test(b.textContent)));
  assert.match(d.querySelector('.tostada').textContent, /Ficha preparada/);

  // Repetir la búsqueda no vuelve a pedir nada (ni al servidor ni a Gemini).
  const antes = llamadas.length;
  await buscar('Gracia');
  assert.equal(llamadas.length, antes);
});

test('palabras exactas y enlace directo …?q=', async () => {
  const { d, llamadas } = await abrirWeb({ ubicacion: { q: 'corazón inquieto', modo: 'texto' } });
  await espera(60);
  const ultima = llamadas.filter(l => l[0] === 'webDiccionario').pop();
  assert.deepEqual(ultima.slice(2), ['corazón inquieto', 'texto']);
  assert.ok(!/anotada/.test(d.getElementById('resultado').textContent));
  assert.equal(d.querySelectorAll('.segmentos button')[1].getAttribute('aria-pressed'), 'true');
});

test('obras: por categorías, índice con filtro y lectura desde una sección', async () => {
  const { w, d, llamadas } = await abrirWeb();
  w.ir('obras');
  await espera(40);
  assert.deepEqual([...d.querySelectorAll('h2.seccion')].map(h => h.firstChild.textContent), ['Autobiográficas', 'Dogmáticas']);
  d.getElementById('filtro-obras').value = 'ciudad';
  d.getElementById('filtro-obras').dispatchEvent(new w.Event('input'));
  assert.equal(d.querySelectorAll('.obra-fila').length, 1);

  d.querySelector('.obra-fila').click();
  await espera(40);
  assert.equal(d.querySelectorAll('.indice-sec').length, 20);
  d.getElementById('filtro-indice').value = 'libro 1';
  d.getElementById('filtro-indice').dispatchEvent(new w.Event('input'));
  assert.equal(d.querySelectorAll('.indice-sec').length, 11, 'Libro 1 y Libro 10-19');
  d.querySelectorAll('.indice-sec')[1].click(); // «Libro 10», que empieza en el párrafo 91
  await espera(40);
  assert.deepEqual(llamadas.filter(l => l[0] === 'webLeer').pop().slice(2), [1, 89, 5]);
  assert.equal(d.querySelector('#lector-texto p.destacado').dataset.orden, '91');
});

test('sin código: pide el código y no muestra la barra', async () => {
  const { d } = await abrirWeb({ codigo: '' });
  assert.match(d.querySelector('h1').textContent, /Acceso/);
  assert.ok(d.getElementById('nav').classList.contains('oculto'));
});

test('panel: pestaña Diccionario con pendientes, fichas y preparar', async () => {
  const html = readFileSync(join(SRC, 'Panel.html'), 'utf8').replace("<?!= incluir_('Comun') ?>", readFileSync(join(SRC, 'Comun.html'), 'utf8'));
  const llamadas = [];
  const DATOS = { dias: 30, generado: Date.now(), lectores: [{ nombre: 'Yo (propietario)', rol: 'propietario', correo: '', alta: '', codigo: 'p1', entradas: 1, busquedas: 2, lecturas: 3, fichas: 4, acciones: 10, dispositivos: [], ultima: Date.now() }],
    totales: { lectores: 1, activos: 1, acciones: 10, busquedas: 2, lecturas: 3, fichas: 4 }, serie: [{ dia: '2026-12-01', n: 3 }], topBusquedas: [], topObras: [], eventos: [], pendientes: [], resueltas: [], sugerencias: [], correoDisponible: 90 };
  const DICC = { generado: Date.now(), avisos: ['Faltan 10 vectores'], config: { neon: true, gemini: true, fichasDia: 30, modeloFicha: 'm', propietarios: 1 },
    estadisticas: { obras: 120, parrafos: 50000, vectores: 49990, conceptos: 3, fichas: 2, pendientes: 1, bytes: 400e6 },
    pendientes: [{ clave: 'gracia', consulta: 'Gracia', veces: 3, lectores: ['Ana'], ultima: Date.now() }],
    fichas: [{ clave: 'sacerdocio', nombre: 'Sacerdocio', pasajes: 80, consultas: 5, creada: Date.now() }] };
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, beforeParse(w) {
    w.scrollTo = () => {};
    w.google = { script: { get run() {
      let ok = () => {};
      const c = new Proxy({}, { get(_, prop) {
        if (prop === 'withSuccessHandler') return f => { ok = f; return c; };
        if (prop === 'withFailureHandler') return () => c;
        return (...args) => { llamadas.push([prop, ...args]); setTimeout(() => ok(prop === 'panelDatos' ? DATOS : prop === 'panelDiccionario' ? DICC : { entrada: { nombre: 'Gracia' }, pasajes: [1, 2] }), 3); };
      } });
      return c;
    } } };
  } });
  await espera(40);
  const { window: w } = dom, d = w.document;
  assert.match(d.querySelector('.rejilla').textContent, /fichas preparadas/);
  assert.equal(d.getElementById('insignia-dicc').textContent, '1');

  d.querySelector('button[data-vista="diccionario"]').click();
  await espera(20);
  assert.match(d.getElementById('vista').textContent, /Faltan 10 vectores/);
  assert.match(d.getElementById('vista').textContent, /Pendientes/);
  d.querySelector('button[data-accion="generarFicha"][data-q="Gracia"]').click();
  await espera(40);
  assert.ok(llamadas.some(l => l[0] === 'panelGenerarFicha' && l[1] === 'Gracia'));
});


test('estudio a fondo: pestaña en la ficha, capítulos con citas que abren su párrafo y Word', async () => {
  const { w, d, llamadas, buscar } = await abrirWeb();
  await buscar('sacerdocio');
  const pestanas = [...d.querySelectorAll('#resultado .segmentos button')];
  assert.deepEqual(pestanas.map(b => b.textContent), ['Ficha', 'Estudio a fondo']);
  assert.ok(![...d.querySelectorAll('#resultado .btn')].some(b => /Estudio a fondo|Rehacer el estudio/.test(b.textContent)), 'un lector no lo pide');

  pestanas[1].click();
  await espera(40);
  assert.ok(llamadas.some(l => l[0] === 'webEstudio' && l[2] === 'sacerdocio'));
  const r = d.getElementById('resultado');
  assert.deepEqual([...r.querySelectorAll('.sintesis h2')].map(h => h.textContent), ['Introducción', '1. Cristo, único sacerdote', '2. El pueblo sacerdotal', 'Conclusión']);
  assert.equal(r.querySelectorAll('.sintesis button.cita').length, 4);
  assert.match(r.textContent, /Textos citados/);

  r.querySelector('.sintesis button.cita').click(); // [7] → obra 2, orden 40
  await espera(40);
  assert.deepEqual(llamadas.filter(l => l[0] === 'webLeer').pop().slice(2), [2, 38, 5]);
  w.cerrarHoja();

  w.descargarEstudio();
  assert.match(d.getElementById('barra-descarga').textContent, /Descargar en Word/);

  // Volver a la ficha y buscar otra cosa deja la vista en «Ficha».
  d.querySelectorAll('#resultado .segmentos button')[0].click();
  await espera(10);
  assert.ok(d.querySelector('#resultado .sintesis .resumen'));
});

test('estudio a fondo: el propietario lo pide y ve el aviso de que se está preparando', async () => {
  const { d, llamadas, buscar } = await abrirWeb({ codigo: 'pyo456', propietario: true });
  await buscar('sacerdocio');
  const boton = [...d.querySelectorAll('#resultado .btn')].find(b => b.textContent === 'Rehacer el estudio');
  assert.ok(boton);
  boton.click();
  await espera(40);
  assert.ok(llamadas.some(l => l[0] === 'webPedirEstudio' && l[2] === 'sacerdocio'));
  assert.match(d.getElementById('resultado').textContent, /Preparando el estudio a fondo/);
  assert.match(d.getElementById('resultado').textContent, /Mientras, se ve el anterior/);
});


// ---------- Word (.docx de verdad) ----------

/** Lee un ZIP sin comprimir (lo que escribe DOCX) → { nombre: texto }. */
function leerZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fin = bytes.length - 22;
  assert.equal(v.getUint32(fin, true), 0x06054b50, 'fin del ZIP');
  const n = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const archivos = {};
  for (let i = 0; i < n; i++) {
    assert.equal(v.getUint32(p, true), 0x02014b50);
    const tam = v.getUint32(p + 20, true), largoNombre = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true);
    const nombre = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + largoNombre));
    assert.equal(v.getUint32(local, true), 0x04034b50);
    const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    archivos[nombre] = new TextDecoder().decode(bytes.subarray(inicio, inicio + tam));
    p += 46 + largoNombre;
  }
  return archivos;
}

async function docxDescargado(w) {
  const bytes = new Uint8Array(await new Promise(r => { const f = new w.FileReader(); f.onload = () => r(f.result); f.readAsArrayBuffer(w.__blob); }));
  const archivos = leerZip(bytes);
  for (const [nombre, texto] of Object.entries(archivos)) {
    const doc = new w.DOMParser().parseFromString(texto, 'application/xml');
    assert.equal(doc.getElementsByTagName('parsererror').length, 0, nombre + ' es XML válido');
  }
  return archivos;
}

test('Word: la ficha sale como .docx de verdad (ZIP con XML válido), con su estética', async () => {
  const { w, d, buscar } = await abrirWeb();
  await buscar('sacerdocio');
  w.descargarFicha();
  const enlace = d.querySelector('#barra-descarga a');
  assert.equal(enlace.getAttribute('download'), 'Augustinus - Sacerdocio.docx');
  assert.equal(w.__blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');

  const a = await docxDescargado(w);
  for (const f of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/settings.xml', 'word/footer1.xml', 'docProps/core.xml']) {
    assert.ok(a[f], 'lleva ' + f);
  }
  const doc = a['word/document.xml'];
  assert.match(doc, /<w:pStyle w:val="Title"\/><\/w:pPr><w:r><w:t xml:space="preserve">Sacerdocio<\/w:t>/);
  assert.match(doc, /<w:shd w:val="clear" w:color="auto" w:fill="FFFAF0"\/>/, 'recuadro de la síntesis');
  assert.match(doc, /<w:position w:val="6"\/><\/w:rPr><w:t xml:space="preserve">1, 2<\/w:t>/, "citas voladas");
  assert.match(doc, /Faltan pasajes sobre el sacerdocio de los obispos/);
  assert.match(doc, /Dónde lo dice · 3 pasajes citados/);
  assert.match(doc, /Cristo es a la vez sacerdote y sacrificio\./);
  assert.ok(!/fill="FBF5E6"/.test(doc) && !/<w:background/.test(doc), 'página blanca');
  assert.match(a['word/settings.xml'], /compatibilityMode" w:uri="http:\/\/schemas.microsoft.com\/office\/word" w:val="15"/, 'sin «modo de compatibilidad»');
  assert.match(a['word/styles.xml'], /Palatino Linotype/);
  assert.match(a['word/styles.xml'], /<w:lang w:val="es-ES"\/>/);
  assert.match(a['word/footer1.xml'], /PAGE/);

  // El texto copiado también se puede bajar en Word.
  w.copiarFicha();
  await espera(10);
  assert.match(d.querySelector('#barra-descarga a').getAttribute('download'), /\.docx$/);
  assert.match((await docxDescargado(w))['word/document.xml'], /SACERDOCIO/);
});

const ESTUDIO_V2 = { estado: 'hecho', hecho: Date.now(), nombre: 'Sacerdocio', descripcion: 'd', terminos: ['sacerdocio'],
  estudio: { version: 2, tesis: 'Cristo es el único sacerdote & los fieles <participan>.', introduccion: 'Introducción.', conclusion: 'Conclusión.',
    vectores: true, modelo: 'gemini-3.5-flash', uso: { llamadas: 30, entrada: 250000, salida: 90000 },
    capitulos: [
      { titulo: 'Cristo, único sacerdote', puente: 'Se empieza por Cristo.', claves: [7],
        apartados: [{ titulo: 'Sacerdote y víctima', texto: 'Primer párrafo [7].\n\nSegundo [7, 9].' }, { titulo: 'Melquisedec', texto: 'Orden [9].' }],
        lecturas: [{ n: 7, titulo: 'Sacerdote y sacrificio', texto: 'Lectura atenta [7].' }] },
      { titulo: 'El pueblo sacerdotal', apartados: [{ titulo: 'Miembros', texto: 'Los fieles [9].' }], lecturas: [], claves: [] }],
    relaciones: { texto: 'Se relaciona con la gracia.', entradas: ['Gracia'] },
    glosario: [{ termino: 'Sacerdos', sentido: 'El que ofrece.' }],
    biblia: [{ cita: 'Heb 7,17', n: [9] }] },
  pasajes: [{ n: 7, id: 70, obra: 2, orden: 40, titulo: 'Sermones', categoria: 'Homiléticas', seccion: 'Sermón 1', numero: '', texto: 'Texto siete sobre el sacerdocio.' },
    { n: 9, id: 90, obra: 2, orden: 41, titulo: 'Sermones', categoria: 'Homiléticas', seccion: 'Sermón 2', numero: '', texto: 'Texto nueve.' }] };

test('estudio a fondo (nuevo): tesis, subapartados, lectura atenta, relaciones, glosario y textos bíblicos, en la web y en Word', async () => {
  const { w, d, buscar } = await abrirWeb({ estudio: ESTUDIO_V2 });
  await buscar('sacerdocio');
  d.querySelectorAll('#resultado .segmentos button')[1].click();
  await espera(40);
  const r = d.getElementById('resultado');
  assert.deepEqual([...r.querySelectorAll('.sintesis h2')].map(h => h.textContent),
    ['Introducción', '1. Cristo, único sacerdote', '2. El pueblo sacerdotal', 'Relaciones con otros conceptos', 'Conclusión', 'Glosario', 'Textos bíblicos comentados']);
  assert.deepEqual([...r.querySelectorAll('.sintesis h3')].map(h => h.textContent), ['1.1 Sacerdote y víctima', '1.2 Melquisedec', 'Lectura atenta', '2.1 Miembros']);
  assert.ok(r.querySelector('.lectura-atenta button.cita'));
  assert.match(r.textContent, /Cristo es el único sacerdote & los fieles <participan>\./, 'la tesis, escapada');
  assert.ok(r.querySelector('.chips.relacionados .chip'), 'las entradas relacionadas se pueden abrir');
  assert.ok(!/llamadas/.test(r.textContent), 'el gasto solo lo ve el propietario');

  w.descargarEstudio();
  assert.equal(d.querySelector('#barra-descarga a').getAttribute('download'), 'Augustinus - Sacerdocio (estudio).docx');
  const doc = (await docxDescargado(w))['word/document.xml'];
  assert.match(doc, /Cristo es el único sacerdote &amp; los fieles &lt;participan&gt;\./);
  for (const t of ['Índice', 'Introducción', '1.1  Sacerdote y víctima', 'Lectura atenta', 'Relaciones con otros conceptos', 'Ver también: ',
    'Glosario', 'Sacerdos. ', 'Textos bíblicos comentados', 'Heb 7,17', 'Textos citados · 2', 'Texto siete sobre el sacerdocio.']) {
    assert.ok(doc.includes('>' + t + '<'), 'el Word lleva «' + t + '»');
  }
  assert.match(doc, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t xml:space="preserve">1\. Cristo, único sacerdote/, 'capítulos como títulos de Word (panel de navegación)');
  assert.match(doc, /<w:br w:type="page"\/>/);
});
