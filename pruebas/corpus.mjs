// Un «san Agustín» en miniatura para las pruebas (frases escritas para la prueba, no copiadas de la BAC)
// y un Gemini falso con vectores deterministas (bolsa de palabras): parecido de palabras = parecido de vector.
import { createHash } from 'node:crypto';

export const OBRAS = [
  {
    slug: 'cdd', titulo: 'La ciudad de Dios', categoria: 'Dogmáticas', tomo: '16, 17', url: 'https://www.augustinus.it/spagnolo/cdd/index.htm', orden: 3,
    parrafos: [
      { seccion: 'Libro X · Capítulo 5', numero: '1', texto: 'Cristo es a la vez sacerdote y sacrificio: se ofreció a sí mismo por nosotros y así nos reconcilió con el Padre.' },
      { seccion: 'Libro X · Capítulo 6', numero: '2', texto: 'El verdadero sacrificio es toda obra que nos une a Dios en santa comunión; por eso la misericordia es sacrificio.' },
      { seccion: 'Libro X · Capítulo 20', numero: '', texto: 'El sacerdocio de Cristo, según el orden de Melquisedec, no pasa a otro, porque él permanece para siempre.' },
      { seccion: 'Libro XIV · Capítulo 28', numero: '', texto: 'Dos amores hicieron dos ciudades: el amor de sí hasta el desprecio de Dios, y el amor de Dios hasta el desprecio de sí.' },
      { seccion: 'Libro XX · Capítulo 10', numero: '', texto: 'Todos los fieles son llamados sacerdotes, porque son miembros del único Sacerdote, como todos son ungidos en el único Ungido.' }
    ]
  },
  {
    slug: 'confessioni', titulo: 'Las Confesiones', categoria: 'Autobiográficas', tomo: '2', url: 'https://www.augustinus.it/spagnolo/confessioni/index.htm', orden: 1,
    parrafos: [
      { seccion: 'Libro I · Capítulo 1', numero: '1', texto: 'Nos hiciste para ti, Señor, y nuestro corazón está inquieto hasta que descanse en ti.' },
      { seccion: 'Libro III · Capítulo 1', numero: '1', texto: 'En Cartago estudiaba retórica y buscaba la gloria vana de los aplausos del teatro.' },
      { seccion: 'Libro X · Capítulo 27', numero: '38', texto: 'Tarde llegué a amarte, belleza tan antigua y tan nueva; tú estabas dentro y yo fuera te buscaba.' }
    ]
  },
  {
    slug: 'discorsi', titulo: 'Sermones', categoria: 'Homiléticas', tomo: '7-26', url: 'https://www.augustinus.it/spagnolo/discorsi/index.htm', orden: 9,
    parrafos: [
      { seccion: 'Sermón 227', numero: '', texto: 'El pan que veis sobre el altar, santificado por la palabra de Dios, es el cuerpo de Cristo; el cáliz es su sangre.' },
      { seccion: 'Sermón 272', numero: '', texto: 'Hermanos, el sacrificio de los cristianos es la caridad: siendo muchos, somos un solo cuerpo en Cristo.' },
      { seccion: 'Sermón 340', numero: '1', texto: 'Para vosotros soy obispo, con vosotros soy cristiano; aquel nombre es de un oficio sacerdotal, este de la gracia.' },
      { seccion: 'Sermón 169', numero: '', texto: 'La gracia no se da por los méritos; si se diera por los méritos, ya no sería gracia sino deuda.' }
    ]
  }
];

const plano = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Vector determinista de 768: cada palabra (raíz de 6 letras) suma en una posición. */
export function vectorFalso(texto) {
  const v = new Array(768).fill(0);
  for (const p of plano(texto).split(/[^a-zñ]+/).filter(x => x.length > 3)) {
    const raiz = p.slice(0, 6);
    const h = createHash('md5').update(raiz).digest();
    v[h.readUInt16BE(0) % 768] += 1;
  }
  v[767] += 0.01; // nunca todo ceros
  return v;
}

export const CONCEPTO_SACERDOCIO = {
  nombre: 'Sacerdocio',
  descripcion: 'Mediación de Cristo sacerdote y sacrificio, participada por los fieles y ejercida por los ministros.',
  terminos: ['sacerdocio', 'sacerdote', 'sacerdotes', 'sacerdotal', 'Melquisedec', 'orden sacerdotal'],
  latin: ['sacerdotium', 'sacerdos'],
  relacionados: ['Sacrificio', 'Eucaristía', 'Obispo']
};

/** Respuesta de UrlFetchApp a una petición a Gemini (texto o vectores). Anota cada llamada. */
export function geminiFalso(registro, { concepto = CONCEPTO_SACERDOCIO } = {}) {
  return peticion => {
    const cuerpo = JSON.parse(peticion.payload);
    registro.push({ url: peticion.url, cuerpo });
    if (/:batchEmbedContents$/.test(peticion.url)) {
      const embeddings = cuerpo.requests.map(r => ({ values: vectorFalso(r.content.parts[0].text) }));
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ embeddings }) };
    }
    const prompt = cuerpo.contents[0].parts[0].text;
    let respuesta;
    const buscada = (prompt.match(/Entrada buscada: «([^»]*)»/) || [])[1];
    if (buscada === 'Fallo') return { getResponseCode: () => 500, getContentText: () => '{"error":"interno"}' };
    const nums = [...prompt.matchAll(/^\[(\d+)\]/gm)].map(m => Number(m[1]));
    if (/haz el MAPA del concepto/.test(prompt)) respuesta = {
      definiciones: ['Mediación de Cristo'], distinciones: ['sacerdote y víctima'], latin: [{ termino: 'sacerdos', sentido: 'el que ofrece' }, { termino: '' }],
      biblia: ['Heb 7,17'], adversarios: [], tensiones: ['sacerdocio común y ministerio'], evolucion: '', relacionados: ['Sacrificio'], aspectos: ['Cristo', 'fieles'] };
    else if (/Vas a dirigir un ESTUDIO A FONDO/.test(prompt)) respuesta = { tesis: 'Cristo es el único sacerdote [1] y los fieles participan de él.', capitulos: [
      { titulo: 'Cristo, único sacerdote', descripcion: 'Cristo sacerdote y víctima', terminos: ['Cristo', 'sacrificio', 'ofreció'],
        subapartados: [{ titulo: 'Sacerdote y víctima', foco: 'a' }, { titulo: 'Según el orden de Melquisedec', foco: 'b' }] },
      { titulo: 'El pueblo sacerdotal', descripcion: 'los fieles', terminos: ['fieles', 'miembros', 'ungidos'], subapartados: [{ titulo: 'Miembros del único Sacerdote' }] },
      { titulo: 'El ministerio', descripcion: 'obispos', terminos: ['obispo', 'oficio'] },
      { titulo: '' }] };
    else if (/AHORA escribes el subapartado/.test(prompt)) respuesta = {
      texto: 'Primer párrafo del apartado, que explica el sentido [' + nums[0] + '].\n\nSegundo párrafo [' + nums.slice(0, 2).join(', ') + '] y uno falso [999].',
      resumen: 'Se explica el sentido [' + nums[0] + '].', claves: [nums[0], 999], biblia: [{ cita: 'Heb 7,17', n: [nums[0], 999] }, { cita: 'Inventada 1,1', n: [999] }] };
    else if (/LECTURA ATENTA/.test(prompt)) respuesta = { lecturas: [
      { n: nums[0], titulo: 'Sacerdote y sacrificio', texto: 'Lectura del texto [' + nums[0] + '] con una cita falsa [999].' },
      { n: 999, titulo: 'Inventada', texto: 'No existe.' }] };
    else if (/«Relaciones con otros conceptos»/.test(prompt)) respuesta = { texto: 'Se relaciona con el sacrificio [3].', entradas: ['Gracia', 'No existe'] };
    else if (/Eres el editor/.test(prompt)) respuesta = {
      puentes: [{ capitulo: 1, texto: 'Puente del primer capítulo [2].' }, { capitulo: 9, texto: 'No hay capítulo 9.' }],
      cambios: [{ donde: 'C1.1', buscar: 'Primer párrafo del apartado, que explica el sentido', reemplazar: 'Primer párrafo ya revisado, que explica el sentido [999]' },
        { donde: 'C1.1', buscar: 'un fragmento que no está en el borrador', reemplazar: 'X' }] };
    else if (/Has escrito un ESTUDIO A FONDO/.test(prompt)) respuesta = { introduccion: 'Introducción [3].\n\nSegundo párrafo.', conclusion: 'Conclusión.',
      glosario: [{ termino: 'Sacerdos', sentido: 'El que ofrece el sacrificio [2].' }, { termino: 'Sin sentido' }] };
    else if (/Prepara la lista de entradas/.test(prompt)) respuesta = ['Gracia', 'Sacerdocio', 'Caridad', 'caridad', 'Tiempo'];
    else if (buscada !== undefined && /sacerd/i.test(buscada)) respuesta = concepto;
    else if (buscada !== undefined) {
      const nombre = buscada.charAt(0).toUpperCase() + buscada.slice(1);
      respuesta = { nombre, descripcion: 'Concepto de prueba: ' + buscada, terminos: [buscada], latin: [], relacionados: [] };
    }
    else {
      const n = (prompt.match(/^\[\d+\]/gm) || []).length;
      respuesta = {
        resumen: 'Para Agustín, Cristo es el único sacerdote, que es a la vez sacrificio [1]. Su sacerdocio no pasa a otro [2].',
        apartados: [
          { titulo: 'Cristo, sacerdote y víctima', texto: 'Se ofrece a sí mismo y reconcilia con el Padre [1, 99].' },
          { titulo: 'El pueblo sacerdotal', texto: 'Los fieles son sacerdotes como miembros del único Sacerdote [' + Math.min(3, n) + '].\n\nLos ministros sirven, pero es Cristo quien obra.' },
          { titulo: '', texto: '' }
        ],
        claves: [1, 2, 77],
        limites: ''
      };
    }
    return {
      getResponseCode: () => 200,
      getContentText: () => JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(respuesta) }] } }],
        usageMetadata: { promptTokenCount: prompt.length, candidatesTokenCount: 100, thoughtsTokenCount: 50 } })
    };
  };
}
