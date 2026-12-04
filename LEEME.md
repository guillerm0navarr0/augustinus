# AUGUSTINUS · diccionario de san Agustín

Buscas un concepto (*sacerdocio*) y obtienes:

- una **síntesis de su teología** sobre ese concepto, con citas [n];
- **dónde lo dice**: los párrafos de sus obras, agrupados por obra, que se abren en su contexto.

Las obras salen de la versión española de augustinus.it. El texto se guarda en **Neon** (Postgres gratuito). La web es un proyecto de **Apps Script** construido sobre el Lector de SAPIENTIA: códigos de acceso, panel, solicitudes, sugerencias, actividad, botón Atrás y enlaces `?q=`.

**Gemini solo lo usas tú.** Con tu código de propietario, la primera vez que buscas un concepto se prepara su ficha. Los lectores ven las fichas ya hechas. Si buscan algo que aún no tiene ficha, ven los párrafos y la palabra te queda como pendiente en el Panel.

> Uso personal: la web solo permite descargar los textos para uso privado. La carpeta `datos/` (los textos) y `.env` (las claves) nunca se suben a GitHub.

```
descarga/     descargar las obras de augustinus.it → datos/obras/*.json
carga/        subirlas a Neon (cargar), vectores con Gemini (vectores), estado
sql/          esquema de la base de datos
app/src/      la web (Apps Script): Ajustes, BaseDatos, Diccionario, Gemini, Hojas, lectura + HTML
herramientas/ clasp, comprobación de errores, cliente de Neon
pruebas/      pruebas automáticas (con un Postgres de verdad en memoria)
```

---

## Puesta en marcha (una vez, ~1 h más lo que tarden la descarga y los vectores)

Todo en la terminal de VS Code, dentro de la carpeta. Node, Git y clasp ya los tienes de SAPIENTIA.

### 1. Prepara la carpeta
Descomprime `augustinus.zip` (por ejemplo, en Documentos) y abre la carpeta en VS Code:
```
cd $HOME\Documents\augustinus
npm install
npm test
```
`npm test` debe acabar con **39 pruebas, 0 fallos**.

### 2. Crea la base de datos en Neon
1. Entra en **neon.com** y regístrate (gratis y sin tarjeta). Crea un proyecto `augustinus`, con región **Europe (Frankfurt)**.
2. Pulsa **Connect** y copia la *Connection string*. Empieza por `postgresql://`.
3. En la carpeta, copia `.env.ejemplo` como `.env` y rellena:
   - `NEON_URL=` con la cadena que acabas de copiar;
   - `GEMINI_API_KEY=` con la misma clave de SAPIENTIA.

### 3. Descarga las obras (primero una prueba)
```
npm run descargar -- --limite 3
```
Abre `datos/informe.txt`. Para cada obra verás cuántos párrafos tiene y sus tres primeros. **Mándame ese informe**: la web es antigua y quiero comprobar que lee bien los libros, capítulos y párrafos antes de descargarlo todo.

Cuando esté bien, descarga todo (unos 30–60 min, con una pausa entre páginas para no saturar la web):
```
npm run descargar
```
¿Prefieres guardarlo en un disco duro? Añade la carpeta: `npm run descargar -- --datos "E:\Augustinus"`. Para no tener que escribirla cada vez, pon `AUGUSTINUS_DATOS=E:\Augustinus` en `.env`; `cargar` la usará también.

Si se corta, vuelve a lanzarlo y seguirá donde lo dejó: lo ya descargado se guarda en `datos/html/`. Si cambio algo del extractor, `npm run descargar -- --sin-red` vuelve a procesar lo descargado sin pedir nada a la web.

### 4. Súbelas a Neon
```
npm run cargar
npm run estado
```
`cargar` crea las tablas la primera vez. Si repites el comando, solo sube las obras que hayan cambiado. Al final te dice cuánto ocupa la base de datos (el límite gratuito es 1 GB).

### 5. Vectores (búsqueda por significado)
```
npm run vectores
```
**Sin dejar el ordenador encendido:** si subes el proyecto a GitHub (paso 10), GitHub lo hace por ti. En el repositorio, ve a **Settings › Secrets and variables › Actions** y añade dos secretos, `NEON_URL` y `GEMINI_API_KEY`. Después, en **Actions › Vectores › Run workflow**, lánzalo. También se lanza solo cada noche hasta que estén todos.

**Más rápido (recomendado):** crea un segundo proyecto en Google Cloud con facturación, saca allí una clave de Gemini y ponla en `.env` como `GEMINI_API_KEY_VECTORES` (y, si lo haces con GitHub, como secreto con ese nombre). `npm run vectores` usará esa clave, 100 párrafos por petición, y terminará en unos 15–30 minutos por unos 2–3 $ una sola vez. Tu `GEMINI_API_KEY` de siempre sigue en el nivel gratuito para las fichas y los estudios. Pon un límite de presupuesto (p. ej. 5 €) en ese proyecto.

Calcula con Gemini un vector por párrafo, 50 en cada petición. Se puede parar con Ctrl+C y repetir cuando quieras. Si Gemini dice que se ha acabado la cuota del día, sigue al día siguiente. Las fichas funcionan sin vectores, pero salen mejores con ellos.

### 6. Crea el proyecto de Apps Script
1. En Google Drive, crea una **hoja de cálculo nueva** llamada `Augustinus`. Ahí se guardan la actividad, las sugerencias y las solicitudes.
2. En la hoja, ve a **Extensiones › Apps Script** y pon al proyecto el nombre `Augustinus`.
3. En ⚙ **Configuración del proyecto**:
   - copia el **ID de la secuencia de comandos** y pégalo en `proyectos.json`, en `scriptId`;
   - en **Propiedades del script**, añade `NEON_URL` (la misma de `.env`) y `GEMINI_API_KEY`.
4. En la terminal:
```
npm run configurar
npm run subir
```

### 7. Primeras ejecuciones (en el editor: `npm run abrir`)
Elige cada función arriba y pulsa **Ejecutar**, aceptando los permisos que te pida:

| Función | Para qué |
|---|---|
| `comprobarLector` | Revisa Neon, Gemini, la hoja y el correo. Todo debe salir en OK |
| `autorizarCorreo` | Permiso para enviar códigos y respuestas por correo |
| `instalarMantenimientoLector` | Vuelca la actividad a la hoja cada 10 min (no despierta a Neon) |
| `crearMiCodigo` | **Tu código de propietario**: el que prepara fichas con Gemini. Lo verás en el registro. Guárdalo como una contraseña |

### 8. Publica la web
En **Implementar › Nueva implementación › Aplicación web**:
- Ejecutar como: **Yo**
- Quién tiene acceso: **Cualquier usuario**

Copia el **ID de implementación** (empieza por `AKfy…`) y pégalo en `proyectos.json`, en `deploymentId`. A partir de ahora publicas con un solo comando (ver «Día a día»).

Abre la dirección `/exec` en el móvil, entra con tu código y busca **sacerdocio**. Primero salen los párrafos y, en 20–60 s, la ficha.

### 9. Panel
En **Implementar › Probar implementaciones**, abre la dirección `/dev` con `?panel=1` al final, con tu cuenta de Google. Tiene las pestañas de SAPIENTIA (Resumen, Lectores, Actividad, Solicitudes, Ideas) y una nueva, **Diccionario**, con:
- las cifras de la base de datos;
- las palabras **pendientes** que buscaron los lectores, con botón para prepararlas;
- las fichas, con botones para rehacerlas o borrarlas;
- tu código de propietario.

### 10. GitHub (opcional, como SAPIENTIA)
```
git init
git add .
git commit -m "Augustinus 1.0"
```
Crea en github.com un repositorio **privado** `augustinus` y súbelo con `git remote add origin …`, `git branch -M main` y `git push -u origin main`. `datos/` y `.env` no se suben.

---

## Día a día

| Quiero… | Comando |
|---|---|
| Ver si hay errores | `npm test` |
| Subir código para probarlo en `/dev` | `npm run subir` |
| Publicar la web | `npm run publicar -- "qué he cambiado"` |
| Ver versiones / volver a la 12 | `npm run versiones` / `npm run volver -- 12` |
| Bajar o subir obras | `npm run descargar`, `npm run cargar` |
| Completar vectores | `npm run vectores` |
| Ver qué hay en Neon | `npm run estado` |

## Cómo funciona una ficha (solo con tu código)
1. **Gemini amplía el concepto.** *sacerdocio* → sacerdote, sacerdotal, orden sacerdotal, sumo sacerdote, Melquisedec… La búsqueda en español sin tildes une «sacerdote» y «sacerdotes», pero no «sacerdocio» y «sacerdotal»: por eso cada entrada guarda sus términos.
2. **Se eligen los párrafos.** Se buscan por palabras y por significado (vectores), se mezclan, y como mucho se toman 5 de cada obra, para que haya variedad. Quedan unos 80 párrafos.
3. **Gemini escribe la síntesis.** Lee los 45 primeros y escribe usando solo esos párrafos, citándolos [n]. Las citas que no existen se quitan.
4. **Se guarda.** Todos la ven al instante, sin Gemini. Las formas de la palabra (*sacerdotal*) llevan a la misma entrada.

Cada ficha cuesta 2 llamadas de texto y 1 de vector. Hay un tope de 30 fichas nuevas al día, que cambias con la propiedad `AUGUSTINUS_FICHAS_DIA`. Para usar un modelo más potente solo en las fichas, pon la propiedad `AUGUSTINUS_MODELO_FICHA`.

## Diccionario completo (fichas en lote)
En **Panel › Diccionario › Diccionario completo**:
1. **Proponer entradas con Gemini**: te da unas 400 entradas (Amor, Gracia, Interioridad, Pecado original, Sacerdocio…), sin las que ya tienen ficha.
2. **Revisa la lista**: quita, añade o pega la tuya (una entrada por línea).
3. **Preparar todas**: se activa `procesarCola` cada 10 minutos y las fichas se hacen solas, hasta 150 al día (`AUGUSTINUS_LOTE_DIA`). Si Gemini corta por cuota, espera y sigue. Cuando termina, el activador se quita solo.

En el Panel ves el avance («118 de 400 hechas»), los errores (con «Reintentar») y botones para pausar o vaciar.

**Vectores y «Rehacer»:** mientras haya menos del 95 % de párrafos con vector, las fichas eligen los párrafos solo por palabras, porque con pocos vectores solo saldrían las obras ya vectorizadas. Cuando se llegue, la búsqueda por significado se activa sola, y el botón **«Rehacer las hechas sin vectores»** las vuelve a escribir. Cada ficha conserva su entrada y sus términos, y los lectores ven la versión anterior hasta que está la nueva.

## Estudio a fondo
Desarrolla al máximo una entrada que ya tiene ficha, sin límite de páginas pero con un hilo conductor. Se hace por pasos (una llamada a Gemini cada uno, unas 25–40 en total) y cada paso se guarda:
1. **Mapa:** Gemini lee unos 150 párrafos y anota lo que hay de verdad en ellos (definiciones, distinciones, vocabulario latino, textos bíblicos, adversarios, tensiones, evolución).
2. **Tesis e índice:** una tesis que hace de hilo conductor y 5–10 capítulos con 2–4 subapartados, según el material.
3. **Capítulos:** cada uno busca sus propios párrafos (unos 70, como mucho 6 por obra) y se escribe un subapartado por paso, sabiendo la tesis y lo ya escrito. Al final de cada capítulo, la **lectura atenta** de sus 2–4 textos clave.
4. **Relaciones** con otras entradas del diccionario (se pueden abrir desde el estudio).
5. **Revisión:** puentes entre capítulos y arreglos de repeticiones o contradicciones.
6. **Cierre:** introducción, conclusión, glosario y textos bíblicos comentados. Entonces se publica.

- **Lo pides tú:** desde la ficha («Estudio a fondo») o desde el Panel («Estudio»). Lo hace `procesarCola` cada 5 minutos, antes que las fichas del lote. Suele tardar entre media hora y unas horas. Tope: 3 empezados al día (`AUGUSTINUS_ESTUDIOS_DIA`).
- **Cuota de Gemini:** si se acaba, espera (15 min o 3 h) y sigue solo donde lo dejó. Si falla 3 veces seguidas queda en «error»; «Reintentar» en el Panel sigue desde lo ya hecho.
- **Modelo:** `gemini-3.5-flash` por defecto (tiene nivel gratuito). Se cambia con la propiedad `AUGUSTINUS_MODELO_ESTUDIO` (p. ej. `gemini-3.1-pro-preview`, de pago). Al pie del estudio, solo tú ves cuántas llamadas y tokens ha gastado.
- **Lo leen todos:** pestaña «Ficha | Estudio a fondo». Al rehacerlo, los lectores siguen viendo el anterior hasta que está el nuevo.

## Word
«Descargar en Word» crea un `.docx` de verdad en el propio navegador (`Docx.html`, sin librerías ni servidor): página blanca, Palatino, acentos ocre, la síntesis en su recuadro, citas voladas, pasajes numerados por obra y número de página al pie. Los capítulos son títulos de Word, así que salen en el panel de navegación.

## Logo
`logo.svg` y `logo.png` son el logo de Augustinus: corazón con llama atravesado por una flecha sobre un libro abierto, el emblema agustiniano. El de la cabecera de la web ya está dentro de `Index.html`. Si quieres que también salga en la pestaña del navegador y en el icono del móvil, sube `logo.png` a un sitio público y pon su dirección en la propiedad `AUGUSTINUS_LOGO_URL`.

## Neon gratuito: lo que conviene saber
- **Espacio:** 1 GB por proyecto. El texto de Agustín con sus índices y vectores debería quedarse en unos 400–500 MB. `npm run estado` y el Panel te dicen cuánto ocupa.
- **Pausa:** la base de datos se duerme tras 5 minutos sin uso, y la primera búsqueda después tarda 1–2 s más. No se la mantiene despierta a propósito, para no gastar las 100 horas de cálculo gratuitas al mes.
- **Si algún día no cabe:** crea un segundo proyecto en Neon (el plan gratuito permite 100).
