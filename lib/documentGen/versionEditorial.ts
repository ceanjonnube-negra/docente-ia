// lib/documentGen/versionEditorial.ts
//
// Versión editorial de los archivos Word/PDF generados (composición,
// paginación, anexo docente, encabezado). Se registra en la ruta del archivo
// en Storage («<docente>/<marca de tiempo>-e<versión>-<nombre>»), sin migrar
// tablas. Un archivo derivado se reutiliza solo si su versión editorial es la
// vigente; si es anterior, se regenera bajo demanda desde el MISMO contenido
// canónico (sin IA) como archivo nuevo: el contenido original no cambia y los
// archivos anteriores se conservan como estaban (historial intacto).
// Súbela cuando un cambio del motor documental deba alcanzar a los archivos
// ya entregados.
export const VERSION_EDITORIAL = 3

export const nombreConVersionEditorial = (nombre: string) => `e${VERSION_EDITORIAL}-${nombre}`

export function versionEditorialDeRuta(ruta: string): number | null {
  const m = ruta.split('/').pop()?.match(/^\d+-e(\d+)-/)
  return m ? Number(m[1]) : null
}

export const formatoEditorialVigente = (ruta: string) => versionEditorialDeRuta(ruta) === VERSION_EDITORIAL
