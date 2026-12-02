#!/usr/bin/env node
// Comprobaciones antes de subir nada a Apps Script. No necesita conexión ni credenciales.
//  1. Cada .gs/.js se puede leer (sin errores de sintaxis, p. ej. un pegado a medias).
//  2. Ningún nombre global se repite entre archivos del mismo proyecto
//     (en Apps Script todos los .gs comparten espacio: la segunda función pisa a la primera sin avisar).
//  3. appsscript.json es JSON válido.
//  4. Cada HTML que se cita con include('X') o createHtmlOutputFromFile('X') / createTemplateFromFile('X') existe.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, relative, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROYECTOS = ['app'];
let errores = 0;

function error(msg) { errores++; console.log(`  ✖ ${msg}`); }

function archivos(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(n => {
    const ruta = join(dir, n);
    return statSync(ruta).isDirectory() ? archivos(ruta) : [ruta];
  });
}

// Nombres declarados en el nivel superior de un archivo.
function globales(ast) {
  const nombres = [];
  for (const nodo of ast.body) {
    if (nodo.type === 'FunctionDeclaration' || nodo.type === 'ClassDeclaration') {
      nombres.push({ nombre: nodo.id.name, tipo: nodo.type === 'ClassDeclaration' ? 'class' : 'function', linea: nodo.loc.start.line });
    } else if (nodo.type === 'VariableDeclaration') {
      for (const d of nodo.declarations) {
        if (d.id.type === 'Identifier') nombres.push({ nombre: d.id.name, tipo: nodo.kind, linea: d.loc.start.line });
      }
    }
  }
  return nombres;
}

for (const p of PROYECTOS) {
  const src = join(RAIZ, p, 'src');
  const todos = archivos(src).filter(f => !basename(f).startsWith('.'));
  console.log(`\n▸ ${p} (${todos.length} archivos)`);
  if (todos.length === 0) { console.log('  (vacío: aún no has bajado el código)'); continue; }

  const scripts = todos.filter(f => ['.gs', '.js'].includes(extname(f)));
  const htmls = todos.filter(f => extname(f) === '.html');
  const nombresHtml = new Set(htmls.map(f => relative(src, f).replace(/\\/g, '/').replace(/\.html$/, '')));
  const vistos = new Map();
  const erroresAntes = errores;

  // 1 y 2
  for (const f of scripts) {
    const rel = relative(RAIZ, f);
    const codigo = readFileSync(f, 'utf8');
    let ast;
    try {
      ast = acorn.parse(codigo, { ecmaVersion: 'latest', sourceType: 'script', locations: true, allowHashBang: true });
    } catch (e) {
      error(`${rel}:${e.loc?.line ?? '?'} — error de sintaxis: ${e.message.replace(/\s*\(\d+:\d+\)$/, '')}`);
      continue;
    }
    for (const g of globales(ast)) {
      const previo = vistos.get(g.nombre);
      if (!previo) { vistos.set(g.nombre, { ...g, rel }); continue; }
      const choque = `«${g.nombre}» está en ${previo.rel}:${previo.linea} y en ${rel}:${g.linea}`;
      if (previo.tipo === 'function' && g.tipo === 'function' || previo.tipo === 'var' || g.tipo === 'var') {
        error(`${choque} (una pisa a la otra sin avisar)`);
      } else {
        error(`${choque} (Apps Script fallará al cargar)`);
      }
    }
  }

  // 2b. El archivo que protege las funciones públicas (protegerFunciones_) tiene que ejecutarse
  //     el último: clasp sube los archivos por orden alfabético.
  const ordenSubida = scripts.map(f => relative(src, f)).sort((a, b) => a.localeCompare(b));
  const protector = ordenSubida.find(f => /protegerFunciones_/.test(readFileSync(join(src, f), 'utf8')));
  if (protector && ordenSubida[ordenSubida.length - 1] !== protector) {
    error(`${p}/src/${protector} protege las funciones y debe ser el último en orden alfabético, ` +
      `pero detrás va ${ordenSubida[ordenSubida.length - 1]}. Cambia el nombre de este último.`);
  }

  // 3
  const manifiesto = join(src, 'appsscript.json');
  if (!existsSync(manifiesto)) {
    error(`${relative(RAIZ, manifiesto)} no existe`);
  } else {
    try { JSON.parse(readFileSync(manifiesto, 'utf8')); }
    catch (e) { error(`${relative(RAIZ, manifiesto)} no es JSON válido: ${e.message}`); }
  }

  // 4
  const patron = /(?:\binclude|createHtmlOutputFromFile|createTemplateFromFile)\s*\(\s*(['"])([^'"]+)\1/g;
  for (const f of [...scripts, ...htmls]) {
    const codigo = readFileSync(f, 'utf8');
    for (const m of codigo.matchAll(patron)) {
      const nombre = m[2].replace(/\.html$/, '');
      if (!nombresHtml.has(nombre)) {
        const linea = codigo.slice(0, m.index).split('\n').length;
        error(`${relative(RAIZ, f)}:${linea} — cita «${m[2]}», pero no hay ${nombre}.html en ${p}/src`);
      }
    }
  }

  if (scripts.length && errores === erroresAntes) console.log(`  ✔ ${scripts.length} scripts y ${htmls.length} HTML sin problemas; ${vistos.size} nombres globales`);
}

console.log(errores ? `\n✖ ${errores} error(es).\n` : '\n✔ Todo correcto.\n');
process.exit(errores ? 1 : 0);
