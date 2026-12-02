// Funciones puras para leer las páginas de augustinus.it (sin red): se prueban con pruebas/descarga.test.mjs.
// La web es antigua (marcos, tablas, <font>, <br>), así que todo se hace con reglas tolerantes.
import * as cheerio from 'cheerio';

export const BASE = 'https://www.augustinus.it/spagnolo/';

/** Bytes → texto. Respeta el charset de la página; si no lo dice, UTF-8 y, si falla, Windows-1252. */
export function decodificar(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const cabecera = Buffer.from(u8.subarray(0, 4096)).toString('latin1');
  const m = cabecera.match(/charset\s*=\s*["']?\s*([\w-]+)/i);
  const etiqueta = m ? m[1].toLowerCase() : '';
  const probar = (cod, estricto) => new TextDecoder(cod, { fatal: estricto }).decode(u8);

  let texto;
  if (/utf-?8/.test(etiqueta)) {
    try { texto = probar('utf-8', true); } catch { texto = probar('windows-1252', false); }
  } else if (etiqueta) {
    // iso-8859-1 se lee como windows-1252 (como hacen los navegadores): así salen bien « » – “ ”.
    const cod = /8859-1|latin|1252|ascii/.test(etiqueta) ? 'windows-1252' : etiqueta;
    try { texto = probar(cod, false); } catch { texto = probar('windows-1252', false); }
  } else {
    try { texto = probar('utf-8', true); } catch { texto = probar('windows-1252', false); }
  }
  return texto.replace(/^﻿/, '').normalize('NFC');
}

export function limpiarEspacios(t) {
  return String(t || '').replace(/[   \t\r\n ]+/g, ' ').trim();
}

/** Dirección absoluta sin #ancla, o '' si no es una página .htm(l). */
export function resolver(href, base) {
  try {
    const u = new URL(String(href || '').trim(), base);
    u.hash = '';
    if (!/^https?:$/.test(u.protocol)) return '';
    if (!/\.html?$/i.test(u.pathname)) return '';
    u.protocol = 'https:';
    return u.toString();
  } catch { return ''; }
}

/** Marcos (<frame>, <iframe>) de una página, en orden. */
export function marcos(html, base) {
  const $ = cheerio.load(html);
  return $('frame[src], iframe[src]').map((_, el) => resolver($(el).attr('src'), base)).get().filter(Boolean);
}

/** Enlaces a páginas .htm(l), en el orden en que aparecen, sin repetir. */
export function enlaces(html, base) {
  const $ = cheerio.load(html);
  const vistos = new Set();
  const lista = [];
  $('a[href], area[href]').each((_, el) => {
    const url = resolver($(el).attr('href'), base);
    if (!url || vistos.has(url)) return;
    vistos.add(url);
    lista.push({ url, texto: limpiarEspacios($(el).text()) });
  });
  return lista;
}

export function tituloPagina(html) {
  const m = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? limpiarEspacios(cheerio.load('<p>' + m[1] + '</p>')('p').text()) : '';
}

/* ------------------------------------------------------------
   ÍNDICE GENERAL Y CATEGORÍAS
   ------------------------------------------------------------ */

export const CATEGORIAS = ['Autobiográficas', 'Filosóficas', 'Apologéticas', 'Dogmáticas', 'Morales y Pastorales',
  'Monásticas', 'Exegéticas', 'Polémicas', 'Cartas', 'Homiléticas', 'Atribuidas'];

const quitarTildes = t => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Obras del índice (spagnolo/index.htm): una por carpeta. Las obras en varias partes comparten carpeta. */
export function obrasDelIndice(html, base = BASE) {
  const $ = cheerio.load(html);
  const porCarpeta = new Map();

  $('a[href]').each((_, el) => {
    const url = resolver($(el).attr('href'), base);
    if (!url || !url.startsWith(base)) return;
    const resto = url.slice(base.length);
    const m = resto.match(/^([\w.\-]+)\/index\d?\.html?$/i);
    if (!m) return;

    const titulo = limpiarEspacios($(el).text());
    if (!titulo) return;
    const fila = $(el).closest('tr');
    const celdas = fila.length ? fila.find('td').map((_, td) => limpiarEspacios($(td).text())).get() : [];
    const tomo = (celdas.filter(c => c !== titulo && /^\d[\d\s\-–,y]*$/.test(c)).pop() || '').replace(/\s+/g, ' ');

    const slug = m[1];
    if (!porCarpeta.has(slug)) {
      porCarpeta.set(slug, { slug, url, titulo, titulos: [titulo], tomo, orden: porCarpeta.size + 1, atribuida: /^attribuiti/i.test(slug) });
    } else {
      const o = porCarpeta.get(slug);
      if (!o.titulos.includes(titulo)) o.titulos.push(titulo);
      if (tomo && !o.tomo.split(/[\s,]+/).includes(tomo)) o.tomo = o.tomo ? o.tomo + ', ' + tomo : tomo;
    }
  });

  // «Cartas (1º)», «Cartas (2º)»… → «Cartas»
  for (const o of porCarpeta.values()) {
    if (o.titulos.length > 1) {
      const comun = o.titulos[0].replace(/\s*[\(\[]?\s*(\d+|[IVX]+)\s*[ºª°o]?\s*[\)\]]?\s*$/i, '').replace(/\s*[-–:,]\s*$/, '');
      if (comun.length >= 4) o.titulo = comun;
    }
  }
  return [...porCarpeta.values()];
}

/** Páginas de categoría que enlaza el índice (autobiografici.htm…), con su nombre en español. */
export function paginasDeCategoria(html, base = BASE) {
  const claves = CATEGORIAS.map(c => [quitarTildes(c).split(' ')[0].slice(0, 6), c]);
  return enlaces(html, base)
    .filter(e => e.url.startsWith(base) && !e.url.slice(base.length).includes('/'))
    .map(e => {
      const t = quitarTildes(e.texto);
      const c = claves.find(([k]) => t.startsWith(k));
      return c ? { url: e.url, categoria: c[1] } : null;
    })
    .filter(Boolean)
    .filter((x, i, l) => l.findIndex(y => y.url === x.url) === i);
}

/* ------------------------------------------------------------
   TEXTO DE UNA PÁGINA
   ------------------------------------------------------------ */

const SALTO = '\u0006', PARRAFO = '\u0007';
const ENLACE_INI = '\u0001', ENLACE_FIN = '\u0002', TITULO = '\u0003', NEGRITA_INI = '\u0004', NEGRITA_FIN = '\u0005';
const BLOQUES = 'p,div,td,th,tr,table,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,center,dd,dt,dl,hr,pre,address,section,article,form,body';

const RE_ENCABEZADO = /^(libro|cap[ií]tulo|cap\.|serm[oó]n|carta|ep[ií]stola|tratado|salmo|enarraci[oó]n|cuesti[oó]n|pr[oó]logo|prefacio|pr[oó]emio|introducci[oó]n|homil[ií]a|exposici[oó]n|parte|discurso|r[eé]plica|art[ií]culo|ep[ií]logo|conclusi[oó]n|retractaci[oó]n|revisiones|tomado de|di[aá]logo|regla|primera|segunda|tercera|d[ií]a)\b/i;
const RE_NIVEL1 = /^(libro|parte|serm[oó]n|carta|ep[ií]stola|tratado|salmo|enarraci[oó]n|cuesti[oó]n|homil[ií]a|discurso|r[eé]plica|primera|segunda|tercera|d[ií]a)\b/i;
const RE_NIVEL2 = /^(cap[ií]tulo|cap\.|art[ií]culo)\b/i;
// Créditos de la edición: no son texto de Agustín ni secciones.
const RE_METADATOS = /^(traducci[oó]n|traductor(a|es)?|versi[oó]n|introducci[oó]n,? traducci[oó]n|notas?|revisi[oó]n|edici[oó]n)\b[^.]{0,20}:/i;
const RE_NAVEGACION = /^(índice|indice|inicio|home|anterior|siguiente|pr[oó]ximo|volver|arriba|torna|avanti|indietro|copyright|©|obras completas|versi[oó]n española|texto latino|latín|biblioteca de autores cristianos|federaci[oó]n agustiniana)/i;

const LATIN = new Set('et est in non quod ad sed quia enim autem ut cum qui quae quod nec sunt esse eius deus dei domine nobis nos sicut ergo etiam hoc ille illa ipse quam vel atque ab ex sit erat tamen igitur nisi neque quoniam'.split(' '));
const CASTELLANO = new Set('el la los las de que y en se por con para es su sus lo del al como más pero una uno este esta ese esa también porque cuando donde sino todo'.split(' '));

/** ¿Párrafo en latín? (la web española a veces trae el original junto a la traducción). */
export function esLatin(texto) {
  const palabras = quitarTildes(texto).split(/[^a-zñ]+/).filter(Boolean);
  if (palabras.length < 6) return false;
  let la = 0, es = 0;
  for (const p of palabras) { if (LATIN.has(p)) la++; if (CASTELLANO.has(p)) es++; }
  return la >= 3 && la > es * 2;
}

/** ¿Nota a pie de página? Línea breve que empieza por un número y contiene una cita. */
export function esNota(texto) {
  if (texto.length > 260) return false;
  if (!/^[\(\[]?\d{1,3}[\)\]]?\s+(?!\.)/.test(texto) || /^\d{1,4}\.\s/.test(texto)) return false;
  return /\b(cf|cfr|ib|ibid|ib[ií]d|ep|serm|mt|mc|lc|jn|rom|rm|sal|ps|gn|is|1 ?co|2 ?co|gal|ef|pl|pg|ccl|csel|bac)\b\.?|\d+\s*,\s*\d+/i.test(texto);
}

export function esEncabezado(texto, marcado) {
  const t = texto.trim();
  if (!t || t.length > 140) return false;
  if (RE_NAVEGACION.test(t)) return false;
  const letras = t.replace(/[^\p{L}]/gu, '');
  if (letras.length < 2) return false;
  const mayusculas = letras === letras.toUpperCase() && letras.length >= 4;
  if (RE_ENCABEZADO.test(t) && t.length <= 120) return true;
  if (marcado && t.length <= 120 && !/[.;:]$/.test(t.replace(/[»"”)\]]+$/, ''))) return true;
  return mayusculas && t.length <= 100;
}

/** ¿El encabezado es el título de la obra? («ACTAS DEL DEBATE CON FORTUNATO» ≈ «Actas del debate con el maniqueo Fortunato») */
export function pareceTitulo(texto, titulo) {
  const palabras = t => quitarTildes(t).split(/[^a-z0-9]+/).filter(p => p.length > 2);
  const a = palabras(texto), b = new Set(palabras(titulo));
  if (!a.length || !b.size) return false;
  return a.filter(p => b.has(p)).length / a.length >= 0.8;
}

export function nivelEncabezado(texto) {
  if (RE_NIVEL1.test(texto)) return 1;
  if (RE_NIVEL2.test(texto)) return 2;
  return 3;
}

/**
 * Bloques de texto de una página, en orden: { texto, encabezado, densidad }.
 * densidad: parte del texto que está dentro de enlaces (menús, índices).
 */
export function bloquesDePagina(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, head, frameset, frame, iframe, img, map, select, input, button').remove();

  $('a').each((_, el) => { $(el).prepend(ENLACE_INI); $(el).append(ENLACE_FIN); });
  $('b, strong').each((_, el) => { $(el).prepend(NEGRITA_INI); $(el).append(NEGRITA_FIN); });
  $('h1, h2, h3, h4, h5, h6').each((_, el) => { $(el).prepend(TITULO); });
  $('br').replaceWith(SALTO);
  $(BLOQUES).each((_, el) => { $(el).prepend(PARRAFO); $(el).append(PARRAFO); });

  // Los saltos de línea del código HTML no significan nada: solo cuentan los bloques y los <br>.
  // Un <br> simple une líneas del mismo párrafo; dos seguidos (o un bloque) separan párrafos.
  const bruto = $.root().text().replace(/[ \t\r\n ]+/g, ' ');
  const partes = bruto.replace(/\u0006(\s*\u0006)+/g, PARRAFO).replace(/\u0006/g, ' ').split(PARRAFO);
  const bloques = [];

  for (const parte of partes) {
    const crudo = parte.replace(/\s+/g, ' ').trim();
    if (!crudo) continue;
    const marcadoTitulo = crudo.includes(TITULO);
    const sinMarcas = crudo.replace(/[\u0001-\u0007]/g, '');
    const texto = limpiarEspacios(sinMarcas);
    if (!texto) continue;

    let enEnlace = 0, dentro = false;
    for (const c of crudo) {
      if (c === ENLACE_INI) dentro = true;
      else if (c === ENLACE_FIN) dentro = false;
      else if (dentro && /\S/.test(c)) enEnlace++;
    }
    const total = texto.replace(/\s/g, '').length || 1;

    const negrita = crudo.replace(/[\u0001\u0002\u0003]/g, '').trim();
    const todoNegrita = negrita.startsWith(NEGRITA_INI) && negrita.endsWith(NEGRITA_FIN) &&
      negrita.slice(1, -1).indexOf(NEGRITA_FIN) === -1;

    bloques.push({ texto, densidad: enEnlace / total, encabezado: esEncabezado(texto, marcadoTitulo || todoNegrita) });
  }
  return bloques;
}

/** ¿Es una página de texto (y no un índice o un menú)? */
export function esPaginaDeTexto(bloques) {
  const utiles = bloques.filter(b => b.densidad < 0.4 && !b.encabezado && b.texto.length >= 80);
  const caracteres = utiles.reduce((s, b) => s + b.texto.length, 0);
  return caracteres >= 200;
}

/**
 * Convierte las páginas de una obra en párrafos con su sección (Libro · Capítulo · título).
 * paginas: [{ url, titulo, bloques }] en orden de lectura.
 */
export function parrafosDeObra(paginas, tituloObra) {
  const descartes = { latin: 0, notas: 0, navegacion: 0, repetidos: 0, breves: 0, creditos: 0, titulo: 0 };

  // Lo que se repite en muchas páginas (cabeceras y pies) no es texto de la obra.
  const veces = new Map();
  for (const p of paginas) {
    for (const t of new Set(p.bloques.filter(b => !b.encabezado).map(b => b.texto))) veces.set(t, (veces.get(t) || 0) + 1);
  }
  const repetido = t => t.length < 400 && (veces.get(t) || 0) >= Math.max(3, Math.ceil(paginas.length * 0.3));

  const parrafos = [];
  const obraNorm = quitarTildes(tituloObra || '');

  for (const p of paginas) {
    // Al empezar cada página, el título de la página («Las Confesiones - Libro I») sirve de sección.
    let n1 = '', n2 = '', n3 = '';
    const sufijo = limpiarEspacios(String(p.titulo || '').split(/\s[-–|]\s/).slice(1).filter(x => !obraNorm.includes(quitarTildes(x)) && !/agust[ií]n/i.test(x)).join(' · '));
    if (sufijo && sufijo.length <= 120) n1 = sufijo;

    for (const b of p.bloques) {
      const t = b.texto;
      if (b.densidad >= 0.4 || RE_NAVEGACION.test(t)) { descartes.navegacion++; continue; }
      if (RE_METADATOS.test(t) && t.length < 200) { descartes.creditos++; continue; }
      if (b.encabezado) {
        if (pareceTitulo(t, tituloObra)) { descartes.titulo++; continue; }
        const nivel = nivelEncabezado(t);
        if (nivel === 1) { n1 = t; n2 = ''; n3 = ''; }
        else if (nivel === 2) { n2 = t; n3 = ''; }
        else n3 = t;
        continue;
      }
      if (repetido(t)) { descartes.repetidos++; continue; }
      if (esNota(t)) { descartes.notas++; continue; }
      if (esLatin(t)) { descartes.latin++; continue; }
      if (t.replace(/[^\p{L}]/gu, '').length < 12) { descartes.breves++; continue; }

      // «12. Texto» → n. 12; «1. 1. Texto» (capítulo y párrafo, como en la BAC) → n. 1, 1
      const m = t.match(/^(\d{1,4})\.\s+(?:(\d{1,4})\.\s+)?(?=\S)/);
      parrafos.push({
        orden: parrafos.length + 1,
        seccion: [n1, n2, n3].filter(Boolean).join(' · ').slice(0, 240),
        numero: m ? (m[2] ? m[1] + ', ' + m[2] : m[1]) : '',
        texto: t,
        url: p.url
      });
    }
  }
  return { parrafos, descartes };
}
