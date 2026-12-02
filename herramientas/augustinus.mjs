#!/usr/bin/env node
// Órdenes de Augustinus sobre clasp (igual que en SAPIENTIA, con un solo proyecto).
// Uso: node herramientas/augustinus.mjs <orden> [extra]
//   configurar         genera app/.clasp.json desde proyectos.json
//   bajar              trae el código de Apps Script (clasp pull)
//   subir              comprueba y sube el código (clasp push); la web publicada no cambia
//   publicar [texto]   comprueba, sube y actualiza la web publicada a una versión nueva
//   versiones          lista las versiones guardadas
//   volver <n>         devuelve la web publicada a la versión n
//   abrir              abre el editor de Apps Script
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
// En proyectos.json se llama «augustinus»; el código vive en la carpeta app/.
const PROYECTOS = ['augustinus'];
const CARPETA = { augustinus: 'app' };
const [orden, ...resto] = process.argv.slice(2);
const proyecto = 'augustinus';

function salir(msg) { console.error(`\n✖ ${msg}\n`); process.exit(1); }

function leerProyectos() {
  const datos = JSON.parse(readFileSync(join(RAIZ, 'proyectos.json'), 'utf8'));
  for (const p of PROYECTOS) {
    if (!datos[p] || !datos[p].scriptId || datos[p].scriptId.startsWith('PEGA_AQUI')) {
      salir('Falta el scriptId en proyectos.json (mira el LEEME, paso 5).');
    }
  }
  return datos;
}

function comprobarProyecto(p) {
  if (!existsSync(join(RAIZ, CARPETA[p], '.clasp.json'))) salir('Primero ejecuta: npm run configurar');
}

function clasp(p, args) {
  const win = process.platform === 'win32';
  // En Windows clasp es un .cmd y hay que pasar por la consola: entrecomillamos lo que lleva espacios.
  const todos = ['-P', join(RAIZ, CARPETA[p]), ...args].map(a => (win && /\s/.test(a) ? `"${a}"` : a));
  const r = spawnSync('clasp', todos, { stdio: 'inherit', shell: win });
  if (r.error) salir('No encuentro clasp. Instálalo con: npm install -g @google/clasp');
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function comprobar(p) {
  // clasp push deja Apps Script IGUAL que la carpeta: si estuviera vacía, borraría el proyecto entero.
  const src = join(RAIZ, CARPETA[p], 'src');
  const hayCodigo = existsSync(join(src, 'appsscript.json')) && readdirSync(src).some(n => /\.(gs|js)$/.test(n));
  if (!hayCodigo) salir(`${CARPETA[p]}/src no tiene código.`);
  const r = spawnSync(process.execPath, [join(RAIZ, 'herramientas', 'comprobar.mjs')], { stdio: 'inherit' });
  if (r.status !== 0) salir('No subo nada: corrige primero los errores de arriba.');
}

function deploymentId(p) {
  const id = leerProyectos()[p].deploymentId;
  if (!id || id.startsWith('PEGA_AQUI')) salir('Falta el deploymentId en proyectos.json (mira el LEEME, paso 7).');
  return id;
}

switch (orden) {
  case 'configurar': {
    const datos = leerProyectos();
    for (const p of PROYECTOS) {
      const config = {
        scriptId: datos[p].scriptId.trim(),
        rootDir: 'src',
        scriptExtensions: ['.gs', '.js'],
        htmlExtensions: ['.html'],
      };
      writeFileSync(join(RAIZ, CARPETA[p], '.clasp.json'), JSON.stringify(config, null, 2) + '\n');
      console.log(`✔ ${CARPETA[p]}/.clasp.json listo`);
    }
    break;
  }
  case 'bajar':
    comprobarProyecto(proyecto);
    clasp(proyecto, ['pull']);
    console.log(`\n✔ Código descargado en app/src. Revisa los cambios con: git status`);
    break;
  case 'subir':
    comprobarProyecto(proyecto);
    comprobar(proyecto);
    clasp(proyecto, ['push']);
    console.log(`\n✔ Subido. La web publicada NO ha cambiado: pruébalo con la URL de prueba (/dev).`);
    break;
  case 'publicar': {
    comprobarProyecto(proyecto);
    const id = deploymentId(proyecto);
    comprobar(proyecto);
    clasp(proyecto, ['push']);
    const fecha = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const texto = resto.join(' ') || `Publicado ${fecha}`;
    clasp(proyecto, ['redeploy', id, '-d', texto]);
    console.log(`\n✔ Web actualizada («${texto}»). Para deshacer: npm run versiones`);
    break;
  }
  case 'versiones':
    comprobarProyecto(proyecto);
    clasp(proyecto, ['versions']);
    console.log(`\nPara volver a una: npm run volver -- <número>`);
    break;
  case 'volver': {
    comprobarProyecto(proyecto);
    const n = resto[0];
    if (!/^\d+$/.test(n ?? '')) salir('Indica el número de versión: npm run volver -- 12');
    clasp(proyecto, ['redeploy', deploymentId(proyecto), '-V', n, '-d', `Vuelta a la versión ${n}`]);
    console.log(`\n✔ La web vuelve a servir la versión ${n}. El código de tu ordenador no ha cambiado.`);
    break;
  }
  case 'abrir':
    comprobarProyecto(proyecto);
    clasp(proyecto, ['open-script']);
    break;
  default:
    salir('Orden desconocida. Mira la tabla «Día a día» en LEEME.md.');
}
