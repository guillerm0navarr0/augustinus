/**
 * ============================================================
 * AUGUSTINUS 1.0 · Diccionario de san Agustín
 * ============================================================
 *
 * Basado en el Lector de SAPIENTIA (códigos de acceso, panel, sugerencias,
 * actividad), con el texto de las obras en Neon (Postgres) y Gemini SOLO
 * para el propietario.
 *
 * ARCHIVOS (clasp los sube por orden alfabético; este va el PRIMERO y
 * lectura.gs el ÚLTIMO, porque protege las funciones públicas):
 *   Ajustes.gs      → configuración (este archivo)
 *   BaseDatos.gs    → conexión con Neon por HTTPS
 *   Diccionario.gs  → fichas, búsqueda y lectura de las obras
 *   Estudio.gs      → estudio a fondo por pasos (mapa, índice, capítulos, revisión, cierre)
 *   Cola.gs         → diccionario en lote y procesarCola
 *   Gemini.gs       → peticiones a Gemini (solo propietario)
 *   Hojas.gs        → hoja de cálculo (actividad, sugerencias, solicitudes)
 *   lectura.gs      → web, códigos de acceso, panel y protección. ÚLTIMO.
 *   Index.html, Panel.html, Comun.html, Docx.html (Word .docx en el navegador)
 *
 * PROPIEDADES DEL SCRIPT (Configuración del proyecto › Propiedades del script)
 *   NEON_URL        cadena de conexión de Neon (postgresql://…)
 *   GEMINI_API_KEY  tu clave de Gemini (solo la usa el propietario)
 *   Opcionales:
 *     AUGUSTINUS_MODELO_FICHA   modelo para escribir las fichas (por defecto MODELO_TEXTO)
 *     AUGUSTINUS_FICHAS_DIA     máximo de fichas a mano al día (por defecto 30)
 *     AUGUSTINUS_LOTE_DIA       máximo de fichas del lote al día (por defecto 150)
 *     AUGUSTINUS_MODELO_ESTUDIO modelo para el estudio a fondo (por defecto MODELO_ESTUDIO)
 *     AUGUSTINUS_ESTUDIOS_DIA   máximo de estudios a fondo empezados al día (por defecto 3)
 *     AUGUSTINUS_LOGO_URL       PNG para el icono de la pestaña
 */

const AUGUSTINUS = {
  VERSION: '1.3',

  // Gemini (los mismos modelos que SAPIENTIA)
  API_BASE: 'https://generativelanguage.googleapis.com/v1beta/models/',
  MODELO_TEXTO: 'gemini-3.5-flash-lite',
  MODELO_EMBEDDING: 'gemini-embedding-2',
  DIMENSIONES: 768,

  // Ficha
  PASAJES_PROMPT: 45,      // párrafos que lee Gemini para escribir la síntesis
  PASAJES_FICHA: 80,       // párrafos que se guardan con la ficha («Dónde lo dice»)
  MAX_POR_OBRA: 5,         // como mucho, tantos párrafos de una misma obra (variedad)
  CANDIDATOS: 150,         // candidatos de cada búsqueda (palabras y significado) antes de mezclar
  CARACTERES_PASAJE: 1100, // de cada párrafo, lo que se manda a Gemini
  FICHAS_DIA: 30,          // fichas a mano (tu código) al día
  LOTE_DIA: 150,           // fichas del lote al día (Panel › Diccionario completo)
  COBERTURA_VECTORES: 0.95, // desde qué parte de párrafos con vector se usa la búsqueda por significado
  ESTUDIOS_DIA: 3,         // estudios a fondo empezados al día (cada uno son unas 25–40 llamadas a Gemini)
  MODELO_ESTUDIO: 'gemini-3.5-flash', // tiene nivel gratuito; con facturación, mejor gemini-3.1-pro-preview
  PASAJES_MAPA: 150,       // párrafos que lee Gemini para el mapa del concepto (antes del índice)
  PASAJES_CAPITULO: 70,    // párrafos que lee Gemini para cada capítulo del estudio
  POR_OBRA_CAPITULO: 6,    // como mucho, tantos párrafos de una misma obra en un capítulo

  // Búsqueda de los lectores (sin Gemini)
  RESULTADOS: 60,
  MAX_POR_OBRA_LECTOR: 6,

  // Lectura
  PARRAFOS_LECTOR: 5,
  PARRAFOS_PAGINA: 30
};

// Uso de Gemini en esta ejecución (aparece en el registro).
const USO_GEMINI_ = { texto: 0, embeddings: 0, tokensEntrada: 0, tokensSalida: 0 };
let CLAVE_GEMINI_ = null;

function ajustesPropiedades_() {
  try {
    const p = PropertiesService.getScriptProperties().getProperties();
    if (p.AUGUSTINUS_FICHAS_DIA && Number(p.AUGUSTINUS_FICHAS_DIA) >= 0) AUGUSTINUS.FICHAS_DIA = Number(p.AUGUSTINUS_FICHAS_DIA);
    if (p.AUGUSTINUS_LOTE_DIA && Number(p.AUGUSTINUS_LOTE_DIA) >= 0) AUGUSTINUS.LOTE_DIA = Number(p.AUGUSTINUS_LOTE_DIA);
    if (p.AUGUSTINUS_ESTUDIOS_DIA && Number(p.AUGUSTINUS_ESTUDIOS_DIA) >= 0) AUGUSTINUS.ESTUDIOS_DIA = Number(p.AUGUSTINUS_ESTUDIOS_DIA);
  } catch (e) { /* sin permisos: valores del código */ }
}
ajustesPropiedades_();
