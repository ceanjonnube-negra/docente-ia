// lib/vigilancia/prefiltro.ts
//
// Prefiltro temático determinista. Nunca descarta: todo documento se
// conserva con su evidencia; el resultado solo decide si se crea un evento
// central (candidata/revisar) y queda versionado (PREFILTRO_VERSION) para
// reevaluar lo que hoy quedó «fuera_de_tema». No filtra por dependencia:
// otras autoridades publican disposiciones que afectan al magisterio.

export const PREFILTRO_VERSION = 1
export type ResultadoPrefiltro = 'candidata' | 'revisar' | 'fuera_de_tema'

export const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Temas directos del magisterio y de la educación básica.
export const TEMAS_DIRECTOS = [
  'educacion', 'educativ', 'escolar', 'escuela', 'docente', 'maestr', 'magisterio', 'profesor', 'preescolar', 'primaria', 'secundaria',
  'plan de estudio', 'programas de estudio', 'nueva escuela mexicana', 'consejo tecnico', 'calendario escolar', 'ciclo escolar',
  'carrera de las maestras', 'usicamm', 'admision', 'promocion horizontal', 'promocion vertical', 'reconocimiento', 'evaluacion diagnostica',
  'libros de texto', 'alumn', 'estudiant',
]
// Condiciones laborales y seguridad social que alcanzan al magisterio.
export const TEMAS_LABORALES = [
  'issste', 'fovissste', 'pension', 'jubilac', 'retiro', 'seguridad social', 'trabajadores al servicio del estado', 'trabajadores de la educacion',
  'condiciones generales de trabajo', 'prestaciones', 'salario', 'sueldo', 'aguinaldo', 'vacaciones', 'licencia', 'burocrat', 'servidores publicos',
  'fondo de ahorro', 'cuotas y aportaciones', 'vivienda',
]
// Actos normativos amplios: sin tema directo, se revisan (no se pierden).
const ACTOS_NORMATIVOS = ['decreto por el que se reforma', 'ley general', 'ley federal', 'reglamento', 'lineamientos', 'acuerdo por el que se', 'norma oficial']

export function prefiltrar(texto: string, fuenteEducativa: boolean): ResultadoPrefiltro {
  if (fuenteEducativa) return 'candidata'
  const t = sinAcentos(texto)
  if (TEMAS_DIRECTOS.some((x) => t.includes(x)) || TEMAS_LABORALES.some((x) => t.includes(x))) return 'candidata'
  if (ACTOS_NORMATIVOS.some((x) => t.includes(x))) return 'revisar'
  return 'fuera_de_tema'
}
