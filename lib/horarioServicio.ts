// Horario de un reporte: llegada y salida se capturan como «HH:MM» sin
// fecha. Regla para el trabajo nocturno: si la salida es menor que la
// llegada (22:30 → 04:00), la salida es del DÍA SIGUIENTE. Todo lo que
// calcule duraciones o rangos con las horas del reporte debe pasar por aquí
// para que un servicio que cruza la medianoche no dé negativo ni cero.
// La misma regla vive en la base: supabase/patch_horario_nocturno.sql.

const MINUTOS_DEL_DIA = 24 * 60;

// «14:25» → 865 minutos desde medianoche; null si no es una hora válida.
export function minutosDelDia(hora: string | null | undefined): number | null {
  const partes = /^(\d{1,2}):(\d{2})/.exec(hora || '');
  if (!partes) return null;
  const horas = Number(partes[1]);
  const minutos = Number(partes[2]);
  if (horas > 23 || minutos > 59) return null;
  return horas * 60 + minutos;
}

// ¿La salida cae al día siguiente de la llegada?
export function terminaDiaSiguiente(llegada: string | null | undefined, salida: string | null | undefined): boolean {
  const inicio = minutosDelDia(llegada);
  const fin = minutosDelDia(salida);
  if (inicio === null || fin === null) return false;
  return fin < inicio;
}

// Minutos de servicio de la llegada a la salida (0 si son la misma hora).
// null si falta alguna hora o no es válida.
export function minutosDeServicio(llegada: string | null | undefined, salida: string | null | undefined): number | null {
  const inicio = minutosDelDia(llegada);
  const fin = minutosDelDia(salida);
  if (inicio === null || fin === null) return null;
  let minutos = fin - inicio;
  if (minutos < 0) minutos += MINUTOS_DEL_DIA;
  return minutos;
}

// La hora de salida para mostrar: «04:00 (día siguiente)» cuando aplica.
export function textoHoraSalida(llegada: string | null | undefined, salida: string | null | undefined): string {
  if (!salida) return '';
  if (terminaDiaSiguiente(llegada, salida)) return `${salida} (día siguiente)`;
  return salida;
}
