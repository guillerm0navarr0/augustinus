// Pruebas del descargador con una copia en miniatura de augustinus.it (marcos, tablas, Windows-1252…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decodificar, obrasDelIndice, paginasDeCategoria, bloquesDePagina, parrafosDeObra, esLatin, esNota, esPaginaDeTexto, BASE
} from '../descarga/extraer.mjs';
import { descargar } from '../descarga/descargar.mjs';

const latin1 = s => Buffer.from(s, 'latin1');
const utf8 = s => Buffer.from(s, 'utf8');

const NAV = '<p align="center"><a href="indice.htm">Índice</a> | <a href="../index.htm">Inicio</a></p>';

const SITIO = {
  'index.htm': utf8(`<html><head><meta charset="utf-8"><title>Obras</title></head><body>
    <a href="autobiografici.htm">Autobiográficas</a> <a href="filosofici.htm">Filosóficas</a> <a href="index_lat.htm">Latín</a>
    <table>
      <tr><td><img alt="Obra publicada"></td><td><a href="confessioni/index.htm">Las Confesiones</a></td><td>2</td></tr>
      <tr><td></td><td><a href="lettere/index.htm">Cartas (1º)</a></td><td>8</td></tr>
      <tr><td></td><td><a href="lettere/index.htm">Cartas (2º)</a></td><td>11</td></tr>
      <tr><td></td><td><a href="attribuiti_04/index.htm">Soliloquios del alma a Dios</a></td><td>41</td></tr>
    </table></body></html>`),
  'autobiografici.htm': utf8('<html><body><a href="confessioni/index.htm">Las Confesiones</a></body></html>'),
  'filosofici.htm': utf8('<html><body>Ninguna</body></html>'),
  'confessioni/index.htm': utf8(`<html><head><title>San Agustín - Las Confesiones</title></head>
    <frameset cols="25%,*"><frame src="indice.htm"><frame src="libro_01.htm"></frameset>
    <body><p>La pagina corrente utilizza i frame.</p></body></html>`),
  'confessioni/indice.htm': utf8(`<html><body><a href="libro_01.htm">Libro I</a><br><a href="libro_02.htm#c3">Libro II</a>
    <a href="../index.htm">Inicio</a><a href="http://otra.web/x.htm">Fuera</a><a href="dibujo.jpg">img</a></body></html>`),
  'confessioni/libro_01.htm': latin1(`<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">
    <title>San Agustín - Las Confesiones - Libro I</title></head><body>${NAV}
    <h3 align="center">CAPÍTULO I</h3>
    <p align="center"><b>Alabanza de Dios y deseo de alabarle</b></p>
    <p>1. Grande eres, Señor, y laudable sobremanera; grande tu poder, y tu sabiduría no tiene número.<br>
    Y quiere alabarte el hombre, pequeña parte de tu creación.</p>
    <font face="Times">Nos hiciste, Señor, para ti, y nuestro corazón está inquieto hasta que descanse en ti.<br><br>
    Dame, Señor, saber y entender qué es primero, si invocarte o alabarte, si conocerte o invocarte.</font>
    <p>Magnus es, domine, et laudabilis valde: magna virtus tua, et sapientiae tuae non est numerus, et laudare te vult homo.</p>
    <p>1 Sal 144, 3.</p>
    ${NAV}<p>Copyright © Federación Agustiniana Española</p></body></html>`),
  'confessioni/libro_02.htm': utf8(`<html><head><meta charset="utf-8"><title>San Agustín - Las Confesiones - Libro II</title></head><body>${NAV}
    <h3>CAPÍTULO I</h3>
    <p>1. Quiero recordar mis fealdades pasadas y las carnales corrupciones de mi alma, no porque las ame, sino para amarte a ti, Dios mío.</p>
    <p>2. Ardí en la adolescencia en deseos de hartarme de las cosas más bajas, y osé hacerme silvestre con varios y sombríos amores.</p>
    ${NAV}<p>Copyright © Federación Agustiniana Española</p></body></html>`),
  'lettere/index.htm': utf8(`<html><head><title>San Agustín - Cartas</title></head><body>
    <p><b>CARTA 1</b></p><p>Agustín a Hermogeniano. No me atrevería a juzgar las opiniones de los académicos, y sin embargo me pides mi parecer con tanta insistencia.</p>
    <p>Entre tanto, te ruego que me escribas qué piensas de lo que escribí al final del tercer libro, con la sencillez que nos une.</p>
    <p><b>CARTA 2</b></p><p>Agustín a Zenobio. Estamos de acuerdo en que todas las cosas que tocan los sentidos corporales no pueden permanecer un instante.</p></body></html>`)
};

function pedirFalso(registro) {
  return async url => {
    registro.push(url);
    const clave = url.slice(BASE.length);
    const cuerpo = url.startsWith(BASE) ? SITIO[clave] : null;
    if (!cuerpo) return { status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    return { status: 200, arrayBuffer: async () => cuerpo.buffer.slice(cuerpo.byteOffset, cuerpo.byteOffset + cuerpo.byteLength) };
  };
}

test('decodifica Windows-1252 y UTF-8', () => {
  assert.match(decodificar(SITIO['confessioni/libro_01.htm']), /CAPÍTULO I.*Señor/s);
  assert.match(decodificar(SITIO['confessioni/libro_02.htm']), /Dios mío/);
  assert.equal(decodificar(latin1('<p>corazón</p>')), '<p>corazón</p>', 'sin charset y no es UTF-8: Windows-1252');
});

test('índice: una obra por carpeta, con tomo y títulos de las partes', () => {
  const obras = obrasDelIndice(decodificar(SITIO['index.htm']));
  assert.deepEqual(obras.map(o => o.slug), ['confessioni', 'lettere', 'attribuiti_04']);
  assert.equal(obras[0].tomo, '2');
  assert.equal(obras[1].titulo, 'Cartas');
  assert.equal(obras[1].tomo, '8, 11');
  assert.equal(obras[2].atribuida, true);
  const cats = paginasDeCategoria(decodificar(SITIO['index.htm']));
  assert.deepEqual(cats.map(c => c.categoria), ['Autobiográficas', 'Filosóficas']);
});

test('párrafos: secciones, numeración, y fuera latín, notas, menús y pies repetidos', () => {
  const pag = n => {
    const html = decodificar(SITIO['confessioni/' + n]);
    return { url: BASE + 'confessioni/' + n, titulo: (html.match(/<title>(.*?)<\/title>/) || [])[1], bloques: bloquesDePagina(html) };
  };
  const paginas = [pag('libro_01.htm'), pag('libro_02.htm'), pag('libro_02.htm')];
  const { parrafos, descartes } = parrafosDeObra(paginas, 'Las Confesiones');

  const p1 = parrafos[0];
  assert.equal(p1.numero, '1');
  assert.equal(p1.seccion, 'Libro I · CAPÍTULO I · Alabanza de Dios y deseo de alabarle');
  assert.match(p1.texto, /número\. Y quiere alabarte/, 'un <br> simple no parte el párrafo');
  assert.match(parrafos[1].texto, /^Nos hiciste/, 'dos <br> sí lo parten');
  assert.match(parrafos[2].texto, /^Dame, Señor/);
  assert.equal(parrafos[3].seccion, 'Libro II · CAPÍTULO I');
  assert.ok(!parrafos.some(p => /Magnus es|Sal 144|Copyright|Índice/.test(p.texto)));
  assert.equal(descartes.latin, 1);
  assert.equal(descartes.notas, 1);
  assert.ok(descartes.navegacion >= 2);
});

test('reglas sueltas', () => {
  assert.equal(esLatin('Magnus es, domine, et laudabilis valde: magna virtus tua, et sapientiae tuae non est numerus'), true);
  assert.equal(esLatin('Grande eres, Señor, y laudable sobremanera; grande tu poder, y tu sabiduría no tiene número'), false);
  assert.equal(esNota('3 Cf. Mt 5, 8.'), true);
  assert.equal(esNota('12. Y dijo el Señor a sus discípulos que no temieran.'), false);
  assert.equal(esPaginaDeTexto(bloquesDePagina(decodificar(SITIO['confessioni/indice.htm']))), false, 'un índice no es texto');
});

test('descarga completa: sigue los marcos, se queda en la carpeta, guarda caché y repite sin red', async () => {
  const datos = mkdtempSync(join(tmpdir(), 'aug-'));
  const registro = [];
  const silencio = () => {};

  const t = await descargar({ solo: null, limite: 0, sinRed: false, pausa: 0, datos }, pedirFalso(registro), silencio);
  assert.equal(t.obras, 3);
  assert.deepEqual(t.vacias, ['attribuiti_04'], 'la que falla queda anotada');
  assert.ok(!registro.some(u => /otra\.web|dibujo|index_lat/.test(u)), 'no sale de la obra ni pide imágenes');
  assert.equal(registro.filter(u => u.endsWith('libro_02.htm')).length, 1, 'el #ancla no duplica páginas');

  const conf = JSON.parse(readFileSync(join(datos, 'obras', 'confessioni.json'), 'utf8'));
  assert.equal(conf.categoria, 'Autobiográficas');
  assert.equal(conf.paginas, 2);
  assert.deepEqual(conf.parrafos.map(p => p.orden), [1, 2, 3, 4, 5]);
  assert.match(conf.parrafos[0].url, /libro_01\.htm$/);

  const cartas = JSON.parse(readFileSync(join(datos, 'obras', 'lettere.json'), 'utf8'));
  assert.deepEqual(cartas.parrafos.map(p => p.seccion), ['CARTA 1', 'CARTA 1', 'CARTA 2']);
  assert.ok(existsSync(join(datos, 'informe.txt')));

  // Segunda vez, sin red: todo sale de la caché.
  const antes = registro.length;
  const t2 = await descargar({ solo: ['confessioni'], limite: 0, sinRed: true, pausa: 0, datos }, pedirFalso(registro), silencio);
  assert.equal(registro.length, antes);
  assert.equal(t2.parrafos, 5);
});

test('lo que salió en la primera descarga real: créditos, título en mayúsculas y «1. 1.»', async () => {
  const { pareceTitulo } = await import('../descarga/extraer.mjs');
  const html = `<html><body><p align="center"><b>ACTAS DEL DEBATE CON FORTUNATO</b></p><p><b>Traducción: Pío de Luis Vizcaíno, OSA</b></p>
    <p><i>Tomado de las Revisiones (115)</i></p>
    <p>1. 1. En la misma época en que era presbítero tuve un debate con un cierto Fortunato, presbítero también él.</p>
    <p><b>LIBRO ÚNICO</b></p><p>12. Siendo cónsules los muy gloriosos emperadores, en la iglesia mayor de la ciudad.</p></body></html>`;
  const { parrafos, descartes } = parrafosDeObra([{ url: 'u', titulo: 'San Agustín - Actas', bloques: bloquesDePagina(html) }], 'Actas del debate con el maniqueo Fortunato');
  assert.equal(pareceTitulo('ACTAS DEL DEBATE CON FORTUNATO', 'Actas del debate con el maniqueo Fortunato'), true);
  assert.equal(descartes.creditos, 1);
  assert.equal(descartes.titulo, 1);
  assert.equal(parrafos[0].numero, '1, 1');
  assert.equal(parrafos[0].seccion, 'Tomado de las Revisiones (115)');
  assert.equal(parrafos[1].numero, '12');
  assert.equal(parrafos[1].seccion, 'LIBRO ÚNICO');
});
