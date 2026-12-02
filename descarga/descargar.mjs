#!/usr/bin/env node
// Descarga las obras de san Agustín de augustinus.it (versión española) a datos/obras/*.json.
// Uso personal y privado (es lo que permite la web). Se ejecuta en TU ordenador:
//
//   npm run descargar                       todas las obras
//   npm run descargar -- --solo confessioni,cdd    solo esas carpetas
//   npm run descargar -- --limite 3         las 3 primeras del índice (para probar)
//   npm run descargar -- --sin-red          vuelve a procesar lo ya descargado (no pide nada a la web)
//   npm run descargar -- --pausa 800        milisegundos entre peticiones (por defecto 600)
//   npm run descargar -- --datos "E:\Augustinus"   guardarlo en otra carpeta (p. ej. un disco duro)
//
// La carpeta también se puede fijar una vez en .env: AUGUSTINUS_DATOS=E:\Augustinus
//
// Lo descargado se guarda en datos/html/ y no se vuelve a pedir: si se corta, repítelo y sigue.
// Al terminar, mira datos/informe.txt (y mándamelo si algo no cuadra).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { carpetaDatos } from '../herramientas/neon.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BASE, decodificar, marcos, enlaces, tituloPagina, obrasDelIndice, paginasDeCategoria,
  bloquesDePagina, esPaginaDeTexto, parrafosDeObra
} from './extraer.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_PAGINAS_OBRA = 5000;

export function opciones(argv) {
  const o = { solo: null, limite: 0, sinRed: false, pausa: 600, datos: carpetaDatos(argv) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--solo') o.solo = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--limite') o.limite = Number(argv[++i]) || 0;
    else if (a === '--sin-red') o.sinRed = true;
    else if (a === '--pausa') o.pausa = Math.max(0, Number(argv[++i]) || 0);
    else if (a === '--datos') i++;
  }
  return o;
}

const espera = ms => new Promise(r => setTimeout(r, ms));

/** Descargador con caché en disco, pausa entre peticiones y reintentos. */
export function crearObtenedor({ datos, sinRed, pausa, pedir }) {
  let ultima = 0;
  const pedidas = { red: 0, cache: 0, fallos: 0 };

  const ruta = url => {
    const u = new URL(url);
    const limpio = decodeURIComponent(u.pathname).replace(/^\/+/, '').replace(/[^\w.\-\/]/g, '_');
    return join(datos, 'html', limpio || 'index.htm');
  };

  async function obtener(url) {
    const archivo = ruta(url);
    if (existsSync(archivo)) { pedidas.cache++; return readFileSync(archivo); }
    if (sinRed) throw new Error('no está descargada (y se usa --sin-red)');

    for (let intento = 1; ; intento++) {
      const falta = ultima + pausa - Date.now();
      if (falta > 0) await espera(falta);
      ultima = Date.now();
      try {
        const r = await pedir(url);
        if (r.status === 404) throw Object.assign(new Error('HTTP 404'), { definitivo: true });
        if (r.status !== 200) throw new Error('HTTP ' + r.status);
        const bytes = Buffer.from(await r.arrayBuffer());
        mkdirSync(dirname(archivo), { recursive: true });
        writeFileSync(archivo, bytes);
        pedidas.red++;
        return bytes;
      } catch (e) {
        if (e.definitivo || intento >= 4) { pedidas.fallos++; throw e; }
        await espera(1500 * intento * intento);
      }
    }
  }
  return { obtener, pedidas };
}

/** Recorre una carpeta de obra: sigue marcos y enlaces dentro de la misma carpeta, en orden. */
export async function recorrerObra(obra, obtener, aviso = () => {}) {
  const carpeta = obra.url.slice(0, obra.url.lastIndexOf('/') + 1);
  const dentro = url => url.startsWith(carpeta);
  const cola = [obra.url];
  const vistas = new Set(cola);
  const paginas = [];
  const fallos = [];

  while (cola.length && vistas.size <= MAX_PAGINAS_OBRA) {
    const url = cola.shift();
    let html;
    try { html = decodificar(await obtener(url)); }
    catch (e) { fallos.push(url + ' (' + e.message + ')'); continue; }

    // Los marcos van primero (el índice de la obra y el texto); luego los enlaces, en su orden.
    const nuevos = [...marcos(html, url), ...enlaces(html, url).map(e => e.url)].filter(u => dentro(u) && !vistas.has(u));
    const marcosPagina = new Set(marcos(html, url));
    const delanteros = nuevos.filter(u => marcosPagina.has(u));
    const resto = nuevos.filter(u => !marcosPagina.has(u));
    delanteros.forEach(u => vistas.add(u));
    resto.forEach(u => vistas.add(u));
    cola.unshift(...delanteros);
    cola.push(...resto);

    const bloques = bloquesDePagina(html);
    if (esPaginaDeTexto(bloques)) paginas.push({ url, titulo: tituloPagina(html), bloques });
    if (vistas.size % 50 === 0) aviso(`   … ${obra.slug}: ${vistas.size} páginas vistas`);
  }
  return { paginas, fallos, vistas: vistas.size };
}

export async function descargar(o, pedir = (url) => fetch(url, { headers: { 'User-Agent': 'Augustinus (uso personal)' } }), log = console.log) {
  mkdirSync(join(o.datos, 'obras'), { recursive: true });
  const { obtener, pedidas } = crearObtenedor({ datos: o.datos, sinRed: o.sinRed, pausa: o.pausa, pedir });

  log('▸ Carpeta de datos: ' + o.datos);
  log('▸ Índice de obras…');
  const indice = decodificar(await obtener(BASE + 'index.htm'));
  let obras = obrasDelIndice(indice);
  if (!obras.length) throw new Error('No encuentro obras en el índice. Mándame datos/html/spagnolo/index.htm');

  // Categorías (si alguna página falla, la obra queda sin categoría: no pasa nada).
  const categoria = new Map();
  for (const c of paginasDeCategoria(indice)) {
    try {
      const html = decodificar(await obtener(c.url));
      for (const x of obrasDelIndice(html)) if (!categoria.has(x.slug)) categoria.set(x.slug, c.categoria);
    } catch (e) { log(`   (categoría ${c.categoria}: ${e.message})`); }
  }
  obras.forEach(x => { x.categoria = x.atribuida ? 'Atribuidas' : (categoria.get(x.slug) || ''); });

  if (o.solo) obras = obras.filter(x => o.solo.includes(x.slug));
  if (o.limite) obras = obras.slice(0, o.limite);
  log(`▸ ${obras.length} obra(s) que procesar\n`);

  const informe = [];
  const totales = { obras: 0, parrafos: 0, caracteres: 0, vacias: [] };

  for (const [i, obra] of obras.entries()) {
    const t0 = Date.now();
    const { paginas, fallos, vistas } = await recorrerObra(obra, obtener, log);
    const { parrafos, descartes } = parrafosDeObra(paginas, obra.titulo);
    const caracteres = parrafos.reduce((s, p) => s + p.texto.length, 0);

    const datosObra = {
      slug: obra.slug, titulo: obra.titulo, titulos: obra.titulos, tomo: obra.tomo, categoria: obra.categoria,
      url: obra.url, orden: obra.orden, paginas: paginas.length, descartes, fallos, parrafos
    };
    writeFileSync(join(o.datos, 'obras', obra.slug + '.json'), JSON.stringify(datosObra));

    const secciones = new Set(parrafos.map(p => p.seccion)).size;
    totales.obras++; totales.parrafos += parrafos.length; totales.caracteres += caracteres;
    if (!parrafos.length) totales.vacias.push(obra.slug);

    const linea = `${String(i + 1).padStart(3)}. ${obra.titulo} [${obra.slug}] — ${paginas.length}/${vistas} págs. de texto, ` +
      `${parrafos.length} párrafos, ${secciones} secciones, ${Math.round(caracteres / 1000)} mil car.` +
      (fallos.length ? `, ${fallos.length} FALLOS` : '') + ` (${Math.round((Date.now() - t0) / 1000)} s)`;
    log(linea);

    informe.push(linea,
      `     descartados: ${Object.entries(descartes).map(([k, v]) => k + ' ' + v).join(', ')}`,
      `     secciones: ${[...new Set(parrafos.map(p => p.seccion || '—'))].slice(0, 12).map(x => x.slice(0, 70)).join(' | ')}`,
      ...parrafos.slice(0, 3).map(p => `     · [${p.seccion || '—'}] (n. ${p.numero || '—'}) ${p.texto.slice(0, 140)}`),
      ...(parrafos.length > 6 ? [parrafos[Math.floor(parrafos.length / 2)], parrafos[parrafos.length - 1]] : [])
        .map(p => `     · [${p.seccion || '—'}] (n. ${p.numero || '—'}) ${p.texto.slice(0, 140)}`),
      ...fallos.slice(0, 5).map(f => '     ✖ ' + f), '');
  }

  const resumen = [
    `AUGUSTINUS · informe de descarga (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`,
    `Obras: ${totales.obras} · párrafos: ${totales.parrafos} · ${(totales.caracteres / 1e6).toFixed(1)} millones de caracteres`,
    `Peticiones: ${pedidas.red} a la web, ${pedidas.cache} desde la caché, ${pedidas.fallos} fallidas`,
    totales.vacias.length ? `⚠ Obras sin párrafos: ${totales.vacias.join(', ')}` : 'Todas las obras tienen texto.',
    ''
  ];
  writeFileSync(join(o.datos, 'informe.txt'), resumen.concat(informe).join('\n'));
  log('\n' + resumen.join('\n'));
  log('Informe completo en ' + join(o.datos, 'informe.txt') + '. Siguiente paso: npm run cargar');
  return totales;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  descargar(opciones(process.argv.slice(2))).catch(e => { console.error('\n✖ ' + e.message + '\n'); process.exit(1); });
}
