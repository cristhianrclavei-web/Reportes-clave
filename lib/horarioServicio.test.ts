import { describe, expect, it } from 'vitest';
import { minutosDeServicio, minutosDelDia, terminaDiaSiguiente, textoHoraSalida } from './horarioServicio';

describe('horario de servicio', () => {
  it('servicio de día', () => {
    expect(minutosDeServicio('09:00', '10:30')).toBe(90);
    expect(terminaDiaSiguiente('09:00', '10:30')).toBe(false);
    expect(textoHoraSalida('09:00', '10:30')).toBe('10:30');
  });

  it('servicio nocturno: la salida es del día siguiente', () => {
    expect(minutosDeServicio('22:30', '04:00')).toBe(330);
    expect(minutosDeServicio('22:30', '01:30')).toBe(180);
    expect(terminaDiaSiguiente('22:30', '04:00')).toBe(true);
    expect(textoHoraSalida('22:30', '04:00')).toBe('04:00 (día siguiente)');
  });

  it('misma hora y datos faltantes', () => {
    expect(minutosDeServicio('10:00', '10:00')).toBe(0);
    expect(terminaDiaSiguiente('10:00', '10:00')).toBe(false);
    expect(minutosDeServicio('', '10:00')).toBeNull();
    expect(minutosDeServicio('25:00', '10:00')).toBeNull();
    expect(minutosDelDia('9:05')).toBe(545);
    expect(textoHoraSalida('22:00', '')).toBe('');
  });
});
