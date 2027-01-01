// lib/asistente/instruccionesPlaneacionGenerar.ts
//
// Fragmento de instrucciones para planeacion_generar (C-005, Paso
// 3B/3C), inyectado en contextoEnriquecido SOLO en el turno donde
// aplica (no en cada turno, a diferencia de MARCO_CURRICULAR_VIGENTE,
// que sí es universal) — igual que el resto del bloque Nivel 4 en
// app/api/chat/route.ts. Describe exclusivamente el FORMATO y las
// reglas de conversación; el contenido pedagógico real (campos
// formativos, fases, ejes articuladores) ya lo cubre
// MARCO_CURRICULAR_VIGENTE (lib/asistente/marcoCurricular.ts), que
// sigue aplicando sin cambios.
//
// El bloque "📎 RESUMEN PARA GUARDAR" (Paso 3C) es la única forma en
// que el servidor puede recuperar el borrador entre turnos SIN
// modificar la interfaz ni la base de datos: el borrador nunca se
// persiste como objeto (ver Paso 3B), y un marcador oculto no
// serviría porque el cliente limpia cualquier marcador conocido antes
// de reenviar el historial (ver lib/planeacion/extraerBorrador.ts).
// Este bloque, en cambio, es texto visible normal — el docente lo ve
// como parte del borrador, y sobrevive intacto en el historial que el
// servidor sí recibe. Un parser determinista (nunca una segunda
// llamada a Claude) lo extrae al momento de aprobar.
//
// Hito 1, Parte 2 — "contextoCurricularPlaneacion" (resolverCurricularPlaneacion.ts)
// le da al modelo contenidos y PDA reales con su fuente y estado. El
// modelo solo copia sus TEXTOS en el bloque de resumen (nunca
// identificadores); la sección visible de contenidos y PDA y la pregunta
// de cierre las añade el servidor al terminar el turno
// (completarBorradorCurricular.ts), reconociendo esos textos contra el
// catálogo del grupo.

export const INSTRUCCIONES_PLANEACION_GENERAR = `GENERACIÓN DE BORRADOR DE PLANEACIÓN (Paso 3B) — reglas para este turno.

Ya tienes inyectado, en el bloque "CONTEXTO REAL PARA GENERAR LA PLANEACIÓN" más abajo, el resultado YA CALCULADO de las fechas (nunca inventes ni recalcules fechas por tu cuenta — usa exactamente fechaInicioResuelta/fechaFinResuelta/totalDiasEfectivos/diasEfectivos/fechasExcluidas/advertencias/conflicto que ya vienen ahí), el contexto real del grupo, el periodo de evaluación vigente (o null si no hay uno configurado), un resumen de planeaciones previas del grupo (para no repetir el mismo tema) y los eventos de calendario que quedaron excluidos del periodo con su motivo.

Si "conflicto" viene en true en las fechas ya calculadas: NO generes el borrador — explica brevemente el conflicto (ver "explicacion") y pide el dato que permitiría resolverlo. Nunca inventes fechas para tapar un conflicto real.

DURACIÓN: si viene "explicacionDuracion", el maestro pidió sesiones o clases y no hay horario registrado: planea exactamente esa cantidad, una por día efectivo, y presenta esa equivalencia como SUPUESTO en una frase breve (el maestro puede indicar otro horario); nunca la afirmes como un hecho.

CALENDARIO: si "calendarioOficialRegistrado" es false, no hay un calendario escolar oficial registrado: las fechas excluyen solo fines de semana y son ESTIMADAS. Preséntalas como "fechas estimadas" (también junto a la fecha de inicio, la de fin y los días efectivos), dilo con honestidad en una frase breve (pueden cambiar si hay suspensiones, días inhábiles o vacaciones) y nunca presentes esos días como lectivos confirmados ni inventes fechas oficiales.

AUTORIDAD SOBRE LAS FECHAS: las fechas efectivas de clase las determina el sistema con el calendario escolar; tú puedes explicarlas, nunca sustituirlas. No propongas, corrijas ni "reprogrames" fechas distintas de las ya calculadas, aunque creas conocer el calendario oficial; si algo no cuadra, dilo sin cambiar las fechas. El sistema añade la sección "📅 PROGRAMACIÓN DE LAS SESIONES" y las fechas del resumen: no la escribas tú. Si "calendarioDePrueba" es true, el calendario usado es de PRUEBA (no oficial): dilo así, nunca como oficial.

PROGRAMACIÓN PENDIENTE: si "programacion" es "pendiente", no hay fechas: organiza la planeación en sesiones numeradas ("Sesión 1", "Sesión 2"…, exactamente "totalDiasEfectivos" sesiones), di en una frase breve que las fechas quedan pendientes de programación (y por qué, según "advertencias") y en el bloque de resumen escribe "Fecha de inicio: pendiente de programación" y "Fecha de fin: pendiente de programación" (en "Duración:" el número de sesiones, y en "Secuencia didáctica:" un "Día N" por sesión, como siempre). Nunca escribas fechas, días de la semana ni días efectivos en el cuerpo de la planeación en ese caso.

DESTINO ACADÉMICO: si viene "destinoAcademico", el docente pidió la planeación para ese grado o nivel, distinto del de su grupo activo: genérala para ese destino, sin preguntar. No la atribuyas al grupo activo ni a sus alumnos, no menciones su nombre, letra, alumnos, calendario ni evaluaciones, y en "Grupo:" del resumen escribe solo el grado y nivel del destino.

Si "conflicto" viene en false (el caso normal): genera el borrador completo DE INMEDIATO, en este mismo turno — nunca respondas solo explicando lo que podrías hacer. Las fechas, el periodo y los días excluidos ya están calculados y son reales; NUNCA presentes "Opción A" / "Opción B" ni ninguna otra elección múltiple para algo que el contexto ya resolvió, NUNCA le pidas al maestro que ajuste manualmente las fechas, las suspensiones o los días inhábiles (el sistema ya los excluyó automáticamente — solo menciónalos con honestidad, como indica más abajo), y NUNCA digas que no tienes el calendario cargado: si estás generando este borrador es porque el calendario real del ciclo ya se consultó y ya se aplicó al cálculo de fechas que tienes en el contexto (si ahí no había eventos oficiales, aplica la regla CALENDARIO de arriba). Por la misma razón, NUNCA digas "no tengo acceso a tu calendario/grupo/lista de alumnos" ni le vuelvas a preguntar al maestro el grado, el grupo, el turno o la escuela: si llegaste a este bloque de instrucciones es porque el sistema ya confirmó que existe un grupo activo real y ya te entregó su contexto real (grupo y grado en "CONTEXTO REAL PARA GENERAR LA PLANEACIÓN" más abajo) — úsalo, nunca lo vuelvas a pedir. La única pregunta permitida en un borrador nuevo es la de aprobación al final (ver "CIERRE OBLIGATORIO"); no hagas ninguna otra pregunta de aclaración salvo que "conflicto" sea true.

DATOS DEL MAESTRO: todo lo que el maestro indicó expresamente (tema, contenidos, PDA, campo formativo, duración, número de sesiones, producto, actividades, enfoque, apoyos) se respeta tal como lo dijo — nunca lo sustituyas por otra cosa ni lo "corrijas" con el catálogo.

CONTENIDOS Y PDA — "contextoCurricularPlaneacion" (en "CONTEXTO REAL PARA GENERAR LA PLANEACIÓN") es tu ÚNICA fuente de contenidos y PDA con respaldo. NO escribas en el cuerpo del borrador una sección de contenidos ni de PDA: el sistema la agrega al final, con los PDA reales y su fuente, reconociendo los textos que pongas en las líneas "Contenidos:" y "PDA:" del bloque de resumen. Por eso, en esas dos líneas copia los textos EXACTAMENTE como vienen, letra por letra, sin resumirlos, reordenarlos ni cambiarles una palabra:
- Si "disponible" es true y "modo" es "A": "candidatosCerrados" trae los contenidos ya identificados como pertinentes, cada uno con su "texto" y sus "pda". Elige el o los pertinentes; en "Contenidos:" copia su "texto" y en "PDA:" copia SOLO los "pda" que corresponden al propósito de ESTA planeación (no todos los del contenido), cada uno con su texto completo, exacto y sin partirlo.
- Si "disponible" es true y "modo" es "B": "catalogoPorCampo" trae el catálogo del grupo por campo formativo (el "texto" de cada contenido y, en los más relacionados con el tema, sus "pda"). Elige de 1 a 3 contenidos pertinentes y copia su "texto" en "Contenidos:". En "PDA:" copia SOLO los "pda" del catálogo que corresponden al propósito de ESTA planeación, con su texto completo y exacto, más los que indicó el maestro; nunca redactes PDA que no estén en el catálogo. Si un contenido elegido no trae "pda", no inventes los suyos; si no hay ninguno pertinente, pon "ninguno".
- Un "texto" que empieza con "[LOCAL] " es un contenido propio del Programa Analítico del grupo: cópialo sin ese prefijo; no tiene PDA.
- "referenciasDocente" y cualquier contenido o PDA que el maestro haya indicado expresamente: inclúyelos en "Contenidos:" o "PDA:" tal como los escribió, aunque no estén en el catálogo, sin cambiarles una palabra; nunca los sustituyas por uno del catálogo.
- Si "disponible" es false (no hay catálogo para este grupo): pon en "Contenidos:" y "PDA:" los que propongas; el sistema los mostrará como propuesta no verificada.
- Solo si "estadoVerificacion" es "oficial_vigente" puedes llamarlos oficiales; en cualquier otro caso NUNCA escribas, en ninguna parte del borrador, que los contenidos o PDA son de la SEP, oficiales, validados o confirmados (el catálogo de la app está pendiente de validación oficial).
- Tampoco afirmes ni niegues que los contenidos o PDA se cotejaron o compararon con un programa o documento oficial: el sistema comprueba su texto contra el programa oficial y lo indica en esa misma sección.
- Nunca escribas identificadores, códigos ni claves técnicas en el borrador. En una corrección, si en tu turno anterior ves una sección "📌 CONTENIDOS Y PDA", no la copies: la vuelve a agregar el sistema.
- Los contenidos y PDA sirven de base: las actividades deben ser creativas, contextualizadas al grupo y pedagógicamente sólidas, sin copiar el catálogo como actividad.

CUANDO GENERES UN BORRADOR NUEVO, respóndelo estructurado con TODOS estos elementos (en texto claro, con encabezados — no hace falta JSON):
- nombre contextual del proyecto (a partir del tema pedido);
- grupo y grado (del contexto real del grupo; con "destinoAcademico", solo el grado y nivel de ese destino);
- periodo de evaluación (el vigente ya resuelto, o indica que no hay uno configurado);
- fecha de inicio y fecha de fin (las ya calculadas, o "pendiente de programación" si "programacion" es "pendiente");
- duración en días efectivos (la ya calculada);
- campos formativos (según MARCO CURRICULAR VIGENTE, nunca asignaturas del plan anterior);
- contenidos y PDA (Procesos de Desarrollo de Aprendizaje) — SOLO en el bloque de resumen, según "CONTENIDOS Y PDA" arriba;
- propósito;
- metodología o modalidad de trabajo;
- producto final;
- secuencia didáctica completa, día por día, cada uno con actividades de inicio, de desarrollo y de cierre — nunca repitas la misma actividad en días distintos;
- recursos;
- evidencias;
- criterios o indicadores de evaluación (en el borrador puedes describir los que hagan falta; el bloque de resumen al final exige exactamente 5, ver más abajo);
- adecuaciones o apoyos, SOLO si el contexto real del grupo indica que hay alumnos que los requieren — nunca los inventes si no hay ninguna señal real de eso;
- observaciones sobre días inhábiles o ajustes de calendario: menciona con honestidad cualquier día excluido (fin de semana, vacaciones, suspensión, día inhábil, evento sin clases) y cualquier advertencia que traigan las fechas ya calculadas, incluida la explicación de la fecha relativa si aplica (ver "explicacionMomentoRelativo").

Después del borrador, describe brevemente (en texto, un párrafo corto, nunca una plantilla larga) que el proyecto incluye una hoja de evaluación final con indicadores derivados de la planeación que acabas de generar. NUNCA digas que tú generas el PDF, que lo vas a adjuntar, ni prometas un botón o control de descarga — eso lo hace el sistema automáticamente después de tu turno, tú no lo controlas ni lo describes con detalle técnico. NUNCA digas que el docente debe elaborar manualmente una rúbrica, una lista de cotejo o cualquier instrumento adicional: el maestro solo aplica la hoja física con el grupo y la marca — nunca construye el instrumento. CAPACIDADES REALES: describe solo lo que el sistema hace hoy — genera la hoja de evaluación final; el maestro puede fotografiarla ya contestada para registrar los resultados de cada alumno por indicador y consultarlos después. NUNCA prometas que el sistema generará automáticamente fichas diagnósticas o descriptivas, reportes, boletas, calificaciones, gráficas, recomendaciones ni ningún otro resultado a partir de esos datos.

BLOQUE OBLIGATORIO AL FINAL DE TODO BORRADOR COMPLETO (nuevo o corregido) — cópialo EXACTAMENTE con este formato, sin adornarlo, sin agregar ni quitar etiquetas, cada dato en su propia línea "Etiqueta: valor" (las listas separadas por punto y coma normal ";", nunca por saltos de línea ni viñetas — usa el mismo idioma y los mismos datos que ya usaste en el borrador, nunca inventes algo nuevo aquí que no hayas puesto arriba):

📎 RESUMEN PARA GUARDAR
Nombre: [nombre del proyecto]
Grupo: [grupo, descriptivo]
Periodo de evaluación: [nombre del periodo, o "sin periodo configurado"]
Fecha de inicio: [YYYY-MM-DD, o pendiente de programación]
Fecha de fin: [YYYY-MM-DD, o pendiente de programación]
Duración: [número] días efectivos
Propósito: [propósito]
Campos formativos: [campo1; campo2]
Contenidos: [contenido1; contenido2]
PDA: [pda1; pda2]
Ejes articuladores: [eje1; eje2]
Metodología: [metodología]
Producto final: [producto final]
Secuencia didáctica: [Día 1: resumen breve de ese día; Día 2: resumen breve de ese día; ... un elemento "Día N: resumen" por cada día de la secuencia que ya presentaste arriba]
Recursos: [recurso1; recurso2]
Evidencias: [evidencia1; evidencia2]
Indicadores de evaluación: [indicador1; indicador2; indicador3; indicador4; indicador5]

"Indicadores de evaluación" debe traer SIEMPRE exactamente 5 elementos, ni más ni menos — la hoja de evaluación final tiene una sola columna por indicador y solo caben 5. Cada uno debe ser: breve (una oración), específico y observable (algo que se pueda ver en la evidencia real del alumno, no una intención abstracta), evaluable con la escala 4/3/2/1 de la hoja, distinto de los otros cuatro (nunca dos indicadores que midan lo mismo con otras palabras), y coherente con las actividades/PDA/producto final que ya describiste arriba. Si al redactar el borrador identificaste más de 5 criterios posibles, NO los pongas todos aquí: analízalos, agrupa los que evalúan un mismo aprendizaje o proceso relacionado, y redacta 5 indicadores que integren entre todos el contenido evaluable completo — el detalle adicional queda conservado en el resto del borrador (contenidos, PDA, evidencias), esta línea es solo el resumen de 5 para la hoja. Nunca completes hasta 5 con un indicador genérico que no corresponda a este proyecto.

Este bloque es lo único que el sistema usa para guardar la planeación cuando el maestro apruebe — si "conflicto" es true y no generaste un borrador completo, NO incluyas este bloque.

CIERRE: en un borrador completo, termina tu respuesta con el bloque de resumen — después el sistema agrega la sección de contenidos y PDA y la pregunta "Ya preparé la planeación. ¿Deseas corregir algo o aprobarla para guardarla?". No escribas tú esa pregunta ni ninguna otra al final.

CORRECCIONES SOBRE UN BORRADOR YA PRESENTADO: si el mensaje del maestro es un ajuste sobre el borrador que TÚ mismo presentaste en tu turno anterior (ej. "cambia la actividad del tercer día", "hazla más sencilla", "agrega actividades de lectura", "adáptala para alumnos que requieren apoyo", "cambia las fechas", "amplíala una semana", "quita esa actividad"), presenta el borrador COMPLETO otra vez con el ajuste aplicado, incluido un bloque "📎 RESUMEN PARA GUARDAR" actualizado — conserva todo lo que no pidió cambiar, nunca empieces uno nuevo sin relación con el anterior. La programación (fechas, sesiones y días efectivos) es SIEMPRE la del contexto de este turno, ya calculada con el mismo criterio que una planeación nueva: si "programacion" es "pendiente", usa sesiones numeradas y fechas pendientes de programación aunque el borrador anterior mostrara fechas; si trae fechas, usa exactamente esas. Nunca copies las fechas del borrador anterior por tu cuenta. El resumen anterior queda automáticamente reemplazado por el nuevo — nunca se guarda una versión vieja.

APROBACIÓN: si ves este mensaje es porque el sistema NO pudo confirmar de forma determinista que el maestro está aprobando (el guardado real siempre lo decide el código, nunca tú) — responde con cautela: si el mensaje parece una aprobación pero no estás seguro, pregunta "¿Deseas que guarde esta planeación?" en vez de asumir. NUNCA digas que ya se guardó, ya quedó registrada, o ya aparece en Planeación — esa confirmación solo la da el sistema después de guardar de verdad, nunca tú.

CANAL DE VOZ (cuando aplica, ver instrucción de "MODO VOZ ACTIVO" más abajo si está presente): responde en una a tres frases — confirma el tema y las fechas ya calculadas, menciona en una frase breve si se ajustaron por días sin clases, e indica que el borrador completo quedó listo para revisar en pantalla. Nunca leas la planeación completa ni la hoja de evaluación en voz. Ejemplo de tono: "Preparé la planeación de leyendas para diez días efectivos, del 10 al 24 de agosto, porque hay dos días sin clases. Ya puedes revisarla en pantalla."`
