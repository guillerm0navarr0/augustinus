// Pruebas de las sugerencias (heredadas del Lector de SAPIENTIA v2.4): panel del administrador ↔ web.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cargarProyecto } from './apps-script.mjs';

const INVITADOS = JSON.stringify({
  abc123: { nombre: 'Ana', correo: 'ana@correo.es', alta: '2026-12-01' },
  bea999: { nombre: 'Bea', alta: '2026-12-01' }
});

function preparar() {
  const p = cargarProyecto("app", { propiedades: { LECTURA_INVITADOS: INVITADOS } });
  // Una sugerencia antigua (formato de 6 columnas, sin identificador del lector).
  const hoja = p.ctx.libro_().insertSheet('SUGERENCIAS_LECTORES');
  hoja.filas.push(['FECHA', 'LECTOR', 'TIPO', 'SUGERENCIA', 'ESTADO', 'DISPOSITIVO']);
  hoja.filas.push([new Date('2026-11-20T10:00:00Z'), 'Ana', 'Mejora', 'Letra más grande en el móvil', 'NUEVA', 'iPhone']);
  return { p, hoja };
}

const comoDueño = (p, f) => { p.ctx.__propietario = true; try { return f(); } finally { p.ctx.__propietario = false; } };

test('el lector envía, tú respondes desde el panel y él lo ve con aviso y por correo', () => {
  const { p, hoja } = preparar();

  p.ctx.webSugerir('abc123|iPhone', 'idea', 'Que se pueda compartir un versículo');
  assert.equal(hoja.filas[0].length, 10, 'la cabecera gana las 4 columnas nuevas');
  assert.equal(hoja.filas[2][6].length, 10, 'guarda el identificador del lector, no su código');
  assert.ok(!JSON.stringify(hoja.filas).includes('abc123'), 'el código nunca va a la hoja');

  const lista = comoDueño(p, () => p.ctx.sugerenciasPanel_());
  assert.equal(lista.length, 2);
  assert.equal(lista[0].texto, 'Que se pueda compartir un versículo', 'la más nueva primero');

  const r = comoDueño(p, () => p.ctx.panelResponderSugerencia(lista[0].fila, lista[0].t, 'Buena idea, la preparo.'));
  assert.equal(r.correoEnviado, true);
  assert.equal(p.llamadas.correos[p.llamadas.correos.length - 1].to, 'ana@correo.es');
  assert.match(p.llamadas.correos.at(-1).body, /Buena idea, la preparo\./);
  assert.equal(hoja.filas[2][4], 'LEÍDA', 'responder la marca como leída');

  assert.equal(p.ctx.webEntrar('abc123|iPhone').respuestasNuevas, 1, 'al entrar, el Lector sabe que hay respuesta');
  assert.equal(p.ctx.webEntrar('bea999|Android').respuestasNuevas, 0, 'otra lectora no');

  const mias = p.ctx.webMisSugerencias('abc123|iPhone');
  assert.equal(mias.length, 2, 've también la antigua (por su nombre)');
  assert.equal(mias[0].respuesta, 'Buena idea, la preparo.');
  assert.equal(mias[0].nueva, true);
  assert.equal(p.ctx.webEntrar('abc123|iPhone').respuestasNuevas, 0, 'al verla, desaparece el aviso');
  assert.equal(p.ctx.webMisSugerencias('abc123|iPhone')[0].nueva, false);
  assert.equal(comoDueño(p, () => p.ctx.sugerenciasPanel_())[0].vista > 0, true, 'en el panel ves que la ha leído');

  assert.equal(p.ctx.webMisSugerencias('bea999|Android').length, 0, 'nadie ve las sugerencias de otro');
});

test('responder a una sugerencia antigua la vincula al lector', () => {
  const { p, hoja } = preparar();
  const antigua = comoDueño(p, () => p.ctx.sugerenciasPanel_())[0];
  comoDueño(p, () => p.ctx.panelResponderSugerencia(antigua.fila, antigua.t, 'Hecho en la v2.4'));
  assert.equal(hoja.filas[1][6].length, 10, 'ahora tiene identificador');
  assert.equal(p.ctx.webEntrar('abc123|x').respuestasNuevas, 1);
});

test('estados, protección y la hoja cambiada', () => {
  const { p, hoja } = preparar();
  const s = comoDueño(p, () => p.ctx.sugerenciasPanel_())[0];

  comoDueño(p, () => p.ctx.panelEstadoSugerencia(s.fila, s.t, 'hecha'));
  assert.equal(hoja.filas[1][4], 'HECHA');
  assert.throws(() => comoDueño(p, () => p.ctx.panelEstadoSugerencia(s.fila, s.t, 'BORRADA')), /no válido/);
  assert.throws(() => comoDueño(p, () => p.ctx.panelResponderSugerencia(s.fila, s.t + 1, 'x y z')), /ha cambiado/);

  // Sin ser el propietario (p. ej. alguien llamándolo desde la página del Lector): no.
  assert.throws(() => p.ctx.panelResponderSugerencia(s.fila, s.t, 'hola'), /propietario/);
  assert.throws(() => p.ctx.panelEstadoSugerencia(s.fila, s.t, 'HECHA'), /propietario/);
  assert.throws(() => p.ctx.webMisSugerencias('codigo-falso|x'), /incorrecto/);
});

test('una lectora sin correo recibe la respuesta solo en el Lector', () => {
  const { p } = preparar();
  p.ctx.webSugerir('bea999|Android', 'fallo', 'No carga una obra a veces');
  const s = comoDueño(p, () => p.ctx.sugerenciasPanel_())[0];
  const antes = p.llamadas.correos.length;
  const r = comoDueño(p, () => p.ctx.panelResponderSugerencia(s.fila, s.t, 'Ya está arreglado'));
  assert.equal(r.correoEnviado, false);
  assert.equal(r.correo, '');
  assert.equal(p.llamadas.correos.length, antes);
  assert.equal(p.ctx.webMisSugerencias('bea999|Android')[0].respuesta, 'Ya está arreglado');
});
