// lib/sesionContexto.ts
// Arma el bloque de contexto de sesión que el Clasificador de Nivel 0
// necesita: quién es el docente, qué institución/ciclo/grupo tiene
// activo, y la lista ligera de alumnos de ese grupo (para resolver
// nombres mencionados en el chat contra IDs reales).

import type { SupabaseClient } from '@supabase/supabase-js';
import { fechaISOHoy } from './tiempo/TimeService';
import { conPosicionDeLista, nombreOficialAlumno } from './rosterGrupo';
import { resolverGrupoActivo, rotuloGrupo } from './grupoActivo';
import type { VinculoConversacion } from './vinculoConversacion';

export type AlumnoLigero = {
  alumno_id: string;
  nombre_completo: string;
  // 'M' = mujer, 'H' = hombre (valores reales de la columna alumnos.sexo).
  sexo: string | null;
  // Posición actual en Lista (orden alfabético del roster, 1..n). Derivada
  // en cada consulta; no es un identificador ni un dato guardado.
  posicion_lista: number;
};

// Por qué la sesión quedó SIN grupo a propósito (fail-closed), aunque el
// docente tenga otros grupos: nunca se sustituye el grupo de la
// conversación por otro.
export type MotivoGrupoNoDisponible = 'grupo_fijado_no_valido' | 'conversacion_no_autorizada' | 'error_vinculo';

export type SesionContexto = {
  docente_id: string;
  institucion_id: string | null;
  ciclo_escolar_id: string | null;
  grupo_activo_id: string | null;
  fecha_actual: string;
  // Zona horaria del dispositivo del docente (la misma de fecha_actual), para
  // llevar a su fecha local los instantes guardados (inscripción, baja).
  zona_horaria?: string | null;
  alumnos_del_grupo_activo: AlumnoLigero[];
  grupo_no_disponible?: MotivoGrupoNoDisponible;
  // Rótulo del grupo efectivo de la sesión (rotuloGrupo: "4°" y "B", o
  // nombre_grupo si no tiene grado) para encabezados — nunca el perfil.
  grupo_activo_grado?: string | null;
  grupo_activo_letra?: string | null;
  // Grado y letra tal como están en el grupo efectivo (grupos.grado /
  // grupos.grupo), para el encabezado de documentos de ese grupo
  // (perfilConGrupoAcademico). Sin grupo en la sesión: ausente.
  grupo_activo_datos?: { grado: string | null; grupo: string | null };
};

// Respuesta breve para el docente cuando la sesión quedó sin grupo por
// la conversación; null si no aplica (sin grupo "normal").
export function mensajeGrupoNoDisponible(sesion: Pick<SesionContexto, 'grupo_no_disponible'> | null | undefined): string | null {
  switch (sesion?.grupo_no_disponible) {
    case 'grupo_fijado_no_valido':
      return 'Esta conversación pertenece a un grupo que ya no está disponible (por ejemplo, de un ciclo escolar que ya terminó), así que aquí no puedo consultar ni registrar datos de alumnos. Inicia una conversación nueva para trabajar con tu grupo actual.';
    case 'conversacion_no_autorizada':
      return 'No pude confirmar que esta conversación sea tuya, así que aquí no voy a usar datos de ningún grupo. Inicia una conversación nueva.';
    case 'error_vinculo':
      return 'No pude verificar a qué grupo pertenece esta conversación, así que no usé datos de ningún grupo. Intenta de nuevo en unos segundos.';
    default:
      return null;
  }
}

// Grado y grupo que el modelo debe usar al redactar (cuerpo de
// documentos y respuestas): el rótulo del grupo efectivo de la sesión —
// el mismo de los encabezados —, nunca el perfil. Sin grupo efectivo
// (sin grupo, fijado no válido, no autorizada, error o sin sesión),
// prohíbe escribirlos en vez de dejar que se adivinen.
export function textoGrupoAcademico(sesion: Pick<SesionContexto, 'grupo_activo_id' | 'grupo_activo_grado' | 'grupo_activo_letra'> | null): string {
  const rotulo = [sesion?.grupo_activo_grado, sesion?.grupo_activo_letra].filter(Boolean).join(' ');
  if (!sesion?.grupo_activo_id || !rotulo) {
    return 'Grado y grupo: no hay un grado ni un grupo confirmados en esta conversación. No escribas ningún grado ni grupo (ni en respuestas ni en documentos) y nunca los inventes. Única excepción: si el maestro pide explícitamente un recurso generado para un grado (p. ej. «para cuarto grado»), escribe ese contenido para ese grado, sin inventar letra de grupo.';
  }
  return `Grado y grupo de esta conversación: ${rotulo}. Es el contexto predeterminado y el único válido para datos reales del grupo y sus alumnos (asistencia, faltas, incidencias, evaluaciones, historial, evidencias, documentos académicos); nunca inventes otro grado o grupo. Excepción: si el maestro pide explícitamente un recurso generado (actividad, ejercicios, examen, material, explicación, secuencia) para otro grado (p. ej. «para cuarto grado»), escribe ese contenido para el grado que pidió, sin cambiar el grupo activo, sin atribuirle los alumnos ni los datos de este grupo y sin inventar letra de grupo si no la dijo. En los documentos, la aplicación ya imprime el grado y grupo activos en el encabezado: no los repitas como encabezado ni en la firma; en el cuerpo úsalos solo cuando el contenido lo necesite.`;
}

export async function obtenerSesionContexto(
  sb: SupabaseClient,
  docenteId: string,
  zonaHoraria?: string | null,
  // Grupo de la conversación del Chat (lib/vinculoConversacion.ts, leído
  // una sola vez por turno en /api/chat). Ausente = sin conversación.
  vinculo?: VinculoConversacion
): Promise<SesionContexto> {
  const base: SesionContexto = {
    docente_id: docenteId,
    institucion_id: null,
    ciclo_escolar_id: null,
    grupo_activo_id: null,
    // Zona horaria real del dispositivo del docente — nunca la del
    // servidor (Vercel corre en UTC, que puede ya ser "mañana" respecto
    // al día real del docente en cualquier zona de México).
    fecha_actual: fechaISOHoy(zonaHoraria),
    zona_horaria: zonaHoraria ?? null,
    alumnos_del_grupo_activo: [],
  };

  // Grupo de la sesión — único punto para todas las herramientas del Chat
  // (asistencia, planeación, aprobación, resolución de alumnos):
  // - Conversación con grupo fijado: ESE grupo, si sigue siendo del
  //   docente y de un ciclo activo; si no, sin grupo (nunca otro).
  // - Conversación no autorizada o error al leer el vínculo: sin grupo.
  // - Sin conversación, sin grupo fijado o antigua: el mismo grupo activo
  //   que Lista y Evaluación (lib/grupoActivo.ts: contexto revalidado y,
  //   si no es válido, el grupo más reciente del docente).
  if (vinculo?.estado === 'no_autorizada' || vinculo?.estado === 'error') {
    base.grupo_no_disponible = vinculo.estado === 'error' ? 'error_vinculo' : 'conversacion_no_autorizada';
    console.log(`[ASISTENCIA][chat] ts=${new Date().toISOString()} fecha=${base.fecha_actual} grupo=(ninguno) motivo=${base.grupo_no_disponible} origen=obtenerSesionContexto`);
    return base;
  }
  const resolucion = await resolverGrupoActivo(sb, docenteId, { grupoFijadoId: vinculo?.estado === 'con_grupo' ? vinculo.grupoId : null });
  if (!resolucion.ok) {
    if (vinculo?.estado === 'con_grupo') base.grupo_no_disponible = resolucion.motivo === 'error' ? 'error_vinculo' : 'grupo_fijado_no_valido';
    console.log(`[ASISTENCIA][chat] ts=${new Date().toISOString()} fecha=${base.fecha_actual} grupo=(ninguno) motivo=${base.grupo_no_disponible ?? resolucion.motivo} origen=obtenerSesionContexto — sin grupo activo para docente ${docenteId}`);
    return base;
  }
  const grupoActivo = resolucion.grupo;

  base.institucion_id = grupoActivo.institucion_id;
  base.ciclo_escolar_id = grupoActivo.ciclo_escolar_id;
  base.grupo_activo_id = grupoActivo.id;
  const rotulo = rotuloGrupo(grupoActivo);
  base.grupo_activo_grado = rotulo.grado;
  base.grupo_activo_letra = rotulo.letra;
  base.grupo_activo_datos = { grado: grupoActivo.grado, grupo: grupoActivo.grupo };

  // Log temporal de diagnóstico (ver "Corregir inconsistencia entre
  // Lista y Chat IA en el resumen de asistencia") — mismo formato que
  // el log equivalente de app/dashboard/lista/page.tsx (consola del
  // navegador). grupo_creado_en es la marca de tiempo REAL que
  // desempata "cuál grupo es el activo" cuando el docente tiene más de
  // una fila en `grupos`; si Lista y Chat alguna vez muestran un
  // grupo_id distinto para el mismo docente, este valor es lo primero
  // que hay que comparar. Quitar una vez confirmado en producción.
  console.log(
    `[ASISTENCIA][chat] ts=${new Date().toISOString()} fecha=${base.fecha_actual} grupo=${grupoActivo.id} grupo_creado_en=${grupoActivo.creado_en} ciclo=${grupoActivo.ciclo_escolar_id} resolucion=${resolucion.origen} origen=obtenerSesionContexto`
  );

  // sexo y la posición en Lista van aquí (no solo el nombre) para que el
  // Chat IA pueda contestar "¿cuántas niñas y niños hay?" o dar el número
  // de lista de un alumno sin inventarlo. El número es la posición actual
  // en Lista (conPosicionDeLista, misma regla que Lista), nunca
  // inscripciones.numero_lista (legado, no se escribe).
  const { data: inscritos } = await sb
    .from('inscripciones')
    .select('alumno_id, alumnos(nombre, sexo)')
    .eq('grupo_id', grupoActivo.id)
    .eq('estatus', 'activo');

  if (inscritos) {
    const conNombre = inscritos
      .map((row: any) => ({
        alumno_id: row.alumno_id as string,
        // Fuente única de verdad — ver nombreOficialAlumno en
        // lib/rosterGrupo.ts. Nunca se reconstruye ni reformatea aquí
        // ni en ningún otro lugar de la aplicación.
        nombre: row.alumnos ? nombreOficialAlumno(row.alumnos) : '',
        sexo: (row.alumnos?.sexo ?? null) as string | null,
      }))
      .filter((a) => a.nombre);
    base.alumnos_del_grupo_activo = conPosicionDeLista(conNombre).map((a) => ({
      alumno_id: a.alumno_id,
      nombre_completo: a.nombre,
      sexo: a.sexo,
      posicion_lista: a.posicion,
    }));
  }

  return base;
}
