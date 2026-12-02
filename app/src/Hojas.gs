/**
 * ============================================================
 * AUGUSTINUS · HOJA DE CÁLCULO
 * ============================================================
 *
 * La hoja guarda lo mismo que en el Lector de SAPIENTIA: actividad de los
 * lectores, sugerencias y solicitudes de acceso. El proyecto de Apps Script se
 * crea DESDE una hoja nueva (Extensiones › Apps Script); la primera vez que
 * ejecutas algo desde el editor se guarda su ID para la web.
 */

let LIBRO_ = null;

function libro_() {
  if (LIBRO_) return LIBRO_;

  const propiedades = PropertiesService.getScriptProperties();
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) { ss = null; }

  if (ss) {
    if (propiedades.getProperty('AUGUSTINUS_HOJA_ID') !== ss.getId()) propiedades.setProperty('AUGUSTINUS_HOJA_ID', ss.getId());
  } else {
    const id = propiedades.getProperty('AUGUSTINUS_HOJA_ID');
    if (!id) throw new Error('Abre el editor desde la hoja de cálculo y ejecuta comprobarLector() una vez.');
    ss = SpreadsheetApp.openById(id);
  }

  LIBRO_ = ss;
  return ss;
}


/** CacheService sin romper nada si no está disponible. */
function cacheSegura_() {
  try { return CacheService.getScriptCache(); } catch (e) { return null; }
}


/** Guarda en la caché sin fallar si el valor es demasiado grande (límite de 100 KB). */
function guardarEnCache_(clave, valor, segundos) {
  const cache = cacheSegura_();
  if (!cache) return;
  try { cache.put(clave, JSON.stringify(valor), segundos); } catch (e) { /* demasiado grande: sin caché */ }
}


function leerDeCache_(clave) {
  const cache = cacheSegura_();
  if (!cache) return null;
  try { const t = cache.get(clave); return t ? JSON.parse(t) : null; } catch (e) { return null; }
}


function olvidarCache_(claves) {
  const cache = cacheSegura_();
  if (!cache) return;
  (Array.isArray(claves) ? claves : [claves]).forEach(k => { try { cache.remove(k); } catch (e) { /* nada */ } });
}
