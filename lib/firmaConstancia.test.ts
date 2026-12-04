import { describe, expect, it } from 'vitest';
import { describirDispositivo, dispositivoCorto, dispositivoParaConstancia, ipDeLaPeticion } from './firmaConstancia';

const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 13; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0.0.0 Mobile Safari/537.36';
const WINDOWS_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';

describe('describirDispositivo', () => {
  it('reconoce teléfono y navegador', () => {
    expect(describirDispositivo(ANDROID_CHROME)).toBe('Android · Chrome');
    expect(describirDispositivo(IPHONE_SAFARI)).toBe('iPhone · Safari');
    expect(describirDispositivo(SAMSUNG)).toBe('Android · Samsung Internet');
    expect(describirDispositivo(WINDOWS_EDGE)).toBe('Windows · Edge');
  });
  it('sin dato dice desconocido', () => {
    expect(describirDispositivo('')).toBe('Desconocido');
    expect(describirDispositivo(null)).toBe('Desconocido');
  });
});

describe('dispositivoParaConstancia / dispositivoCorto', () => {
  it('guarda el nombre corto con el texto completo y lo recupera', () => {
    const guardado = dispositivoParaConstancia(IPHONE_SAFARI);
    expect(guardado.startsWith('iPhone · Safari (Mozilla/5.0')).toBe(true);
    expect(dispositivoCorto(guardado)).toBe('iPhone · Safari');
    expect(dispositivoCorto('')).toBe('Desconocido');
  });
});

describe('ipDeLaPeticion', () => {
  it('toma la primera IP de x-forwarded-for', () => {
    expect(ipDeLaPeticion(new Headers({ 'x-forwarded-for': '187.190.1.2, 10.0.0.1' }))).toBe('187.190.1.2');
  });
  it('usa x-real-ip o desconocida', () => {
    expect(ipDeLaPeticion(new Headers({ 'x-real-ip': '201.1.1.1' }))).toBe('201.1.1.1');
    expect(ipDeLaPeticion(new Headers())).toBe('desconocida');
  });
});
