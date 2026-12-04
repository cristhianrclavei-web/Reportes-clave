// Nombres de personas con título: «Lic. Ma. Clara Zepeda», «Ing. Everardo
// Sánchez». El título va en el nombre porque así firman, pero para saludar
// («Hola Clara») o para reconocer a la misma persona escrita de otra forma
// («Clara Zepeda», «Lic Ma Clara Zepeda») hay que ignorarlo.

// Títulos y abreviaturas que van antes del nombre de pila.
const TITULOS = new Set(['ing', 'lic', 'arq', 'dr', 'dra', 'mtro', 'mtra', 'c', 'sr', 'sra', 'ma']);

function palabrasSinTitulos(nombre: string | null | undefined): string[] {
  const palabras = (nombre || '').trim().split(/\s+/).filter(Boolean);
  let i = 0;
  // Solo los del principio: un apellido nunca se quita.
  while (i < palabras.length - 1 && TITULOS.has(palabras[i].toLowerCase().replace(/\./g, ''))) i++;
  return palabras.slice(i);
}

// «Lic. Ma. Clara Zepeda» → «Clara».
export function primerNombre(nombre: string | null | undefined): string {
  return palabrasSinTitulos(nombre)[0] || '';
}

// Para comparar: sin títulos, sin acentos, sin puntos y en minúsculas.
export function nombreParaComparar(nombre: string | null | undefined): string {
  return palabrasSinTitulos(nombre)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ.]/g, '')
    .toLowerCase();
}
