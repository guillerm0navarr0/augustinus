/**
 * ============================================================
 * AUGUSTINUS · GEMINI (solo para el propietario)
 * ============================================================
 *
 * Las mismas peticiones que SAPIENTIA. Ninguna función de este archivo se
 * llama desde lo que hacen los lectores: Diccionario.gs lo comprueba con
 * puedeUsarGemini_() antes de cada uso.
 */

function probarConexionGemini() {
  const texto = llamarGemini_('Responde únicamente: AUGUSTINUS conectado.', { maxTokens: 20, temperatura: 0 });
  Logger.log('Texto: ' + texto);
  Logger.log('Embedding: ' + embeddingConsulta_('prueba').length + ' dimensiones');
}


function claveGemini_() {
  if (CLAVE_GEMINI_) return CLAVE_GEMINI_;
  CLAVE_GEMINI_ = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!CLAVE_GEMINI_) throw new Error('No se encuentra GEMINI_API_KEY en las propiedades del script.');
  return CLAVE_GEMINI_;
}


function crearPeticionGemini_(prompt, opciones) {
  const o = Object.assign({ json: false, maxTokens: 1200, temperatura: 0.2, modelo: AUGUSTINUS.MODELO_TEXTO }, opciones || {});
  USO_GEMINI_.texto++;

  const generationConfig = { temperature: o.temperatura, maxOutputTokens: o.maxTokens };
  if (o.json) generationConfig.responseMimeType = 'application/json';

  return {
    url: AUGUSTINUS.API_BASE + o.modelo + ':generateContent',
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': claveGemini_() },
    payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: generationConfig }),
    muteHttpExceptions: true
  };
}


function llamarGemini_(prompt, opciones) {
  const respuesta = UrlFetchApp.fetchAll([crearPeticionGemini_(prompt, opciones)])[0];
  return interpretarRespuestaGemini_(respuesta, opciones && opciones.json);
}


function interpretarRespuestaGemini_(respuesta, comoJson) {
  const codigo = respuesta.getResponseCode();
  const cuerpo = respuesta.getContentText();
  if (codigo !== 200) throw errorGemini_(codigo, cuerpo);

  const datos = JSON.parse(cuerpo);
  const uso = datos.usageMetadata || {};
  USO_GEMINI_.tokensEntrada += Number(uso.promptTokenCount || 0);
  USO_GEMINI_.tokensSalida += Number(uso.candidatesTokenCount || 0) + Number(uso.thoughtsTokenCount || 0);
  const candidato = datos.candidates && datos.candidates[0];
  if (!candidato) {
    throw new Error('Gemini no devolvió ninguna respuesta' + (datos.promptFeedback ? ': ' + JSON.stringify(datos.promptFeedback) : '.'));
  }

  const texto = ((candidato.content && candidato.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();

  if (candidato.finishReason === 'RECITATION') {
    const error = new Error('Gemini se negó a reproducir el texto (RECITATION).');
    error.recitacion = true;
    throw error;
  }
  if (comoJson && candidato.finishReason === 'MAX_TOKENS') throw new Error('Respuesta JSON cortada por longitud (MAX_TOKENS).');
  if (!texto) throw new Error('Gemini devolvió una respuesta vacía (' + (candidato.finishReason || '?') + ').');

  return comoJson ? parsearJson_(texto) : texto;
}


function errorGemini_(codigo, cuerpo) {
  const error = new Error('Gemini HTTP ' + codigo + ': ' + String(cuerpo).slice(0, 500));
  error.codigo = codigo;
  error.cuota = codigo === 429;
  error.cuotaDiaria = codigo === 429 && /PerDay|per day|daily/i.test(String(cuerpo));
  return error;
}


function parsearJson_(texto) {
  const limpio = String(texto).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  return JSON.parse(limpio);
}


/** Vector de una consulta (mismo formato que usa npm run vectores para los párrafos). */
function embeddingConsulta_(texto) {
  USO_GEMINI_.embeddings++;
  const modelo = AUGUSTINUS.MODELO_EMBEDDING;
  const respuesta = UrlFetchApp.fetchAll([{
    url: AUGUSTINUS.API_BASE + modelo + ':batchEmbedContents',
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': claveGemini_() },
    payload: JSON.stringify({ requests: [{
      model: 'models/' + modelo,
      content: { parts: [{ text: 'task: search result | query: ' + String(texto).trim() }] },
      outputDimensionality: AUGUSTINUS.DIMENSIONES
    }] }),
    muteHttpExceptions: true
  }])[0];

  if (respuesta.getResponseCode() !== 200) throw errorGemini_(respuesta.getResponseCode(), respuesta.getContentText());
  const v = ((JSON.parse(respuesta.getContentText()).embeddings || [])[0] || {}).values;
  if (!v || v.length !== AUGUSTINUS.DIMENSIONES) throw new Error('Gemini devolvió un vector incompleto.');

  const norma = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map(x => Math.round(x / norma * 1e5) / 1e5);
}
