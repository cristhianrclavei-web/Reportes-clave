import { describe, expect, it } from 'vitest';
import { nombreParaComparar, primerNombre } from './nombrePersona';

describe('nombres con título', () => {
  it('saluda por el nombre de pila', () => {
    expect(primerNombre('Lic. Ma. Clara Zepeda')).toBe('Clara');
    expect(primerNombre('Ing. Everardo Sánchez Díaz')).toBe('Everardo');
    expect(primerNombre('Braulio Sanchez')).toBe('Braulio');
    expect(primerNombre('')).toBe('');
  });

  it('reconoce a la misma persona escrita de otra forma', () => {
    const clara = nombreParaComparar('Lic. Ma. Clara Zepeda');
    expect(nombreParaComparar('Clara Zepeda')).toBe(clara);
    expect(nombreParaComparar('Lic Ma Clara Zepeda')).toBe(clara);
    expect(nombreParaComparar('Everardo Sanchez')).toBe(nombreParaComparar('Ing. Everardo Sánchez'));
  });
});
