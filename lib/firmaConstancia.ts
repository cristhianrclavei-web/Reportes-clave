// Datos de la constancia de una firma a distancia: desde qué dispositivo y
// qué dirección IP firmó el cliente. Se guardan junto con la firma
// (firma_remota_guardar) y salen en la hoja «Constancia de firma» del PDF.

// Nombre corto y entendible del teléfono o computadora a partir del
// «user-agent» que manda el navegador. Se guarda junto con el texto completo
// para que la constancia se pueda leer sin saber de navegadores.
export function describirDispositivo(userAgent: string | null | undefined): string {
  const ua = userAgent || '';
  if (!ua) return 'Desconocido';

  let sistema = 'Otro sistema';
  if (/iPhone/i.test(ua)) sistema = 'iPhone';
  else if (/iPad/i.test(ua)) sistema = 'iPad';
  else if (/Android/i.test(ua)) sistema = 'Android';
  else if (/Windows/i.test(ua)) sistema = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) sistema = 'Mac';
  else if (/Linux/i.test(ua)) sistema = 'Linux';

  // El orden importa: Edge, Samsung y Opera también dicen «Chrome», y
  // Chrome también dice «Safari».
  let navegador = 'otro navegador';
  if (/WhatsApp/i.test(ua)) navegador = 'WhatsApp';
  else if (/Edg\//i.test(ua)) navegador = 'Edge';
  else if (/SamsungBrowser/i.test(ua)) navegador = 'Samsung Internet';
  else if (/OPR\/|Opera/i.test(ua)) navegador = 'Opera';
  else if (/Firefox|FxiOS/i.test(ua)) navegador = 'Firefox';
  else if (/Chrome|CriOS/i.test(ua)) navegador = 'Chrome';
  else if (/Safari/i.test(ua)) navegador = 'Safari';

  return `${sistema} · ${navegador}`;
}

// La IP real del cliente. En Vercel llega en «x-forwarded-for»; si pasó por
// varios intermediarios vienen separadas por coma y la primera es la suya.
export function ipDeLaPeticion(encabezados: Headers): string {
  const reenviada = encabezados.get('x-forwarded-for') || '';
  const primera = reenviada.split(',')[0].trim();
  if (primera) return primera;
  const real = (encabezados.get('x-real-ip') || '').trim();
  if (real) return real;
  return 'desconocida';
}

// Texto que se guarda como «dispositivo»: el nombre corto y, entre
// paréntesis, lo que mandó el navegador tal cual, por si hay que revisarlo.
export function dispositivoParaConstancia(userAgent: string | null | undefined): string {
  const corto = describirDispositivo(userAgent);
  const completo = (userAgent || '').slice(0, 240);
  if (!completo) return corto;
  return `${corto} (${completo})`;
}

// Del texto guardado, solo el nombre corto (lo que va antes del paréntesis).
export function dispositivoCorto(guardado: string | null | undefined): string {
  const texto = guardado || '';
  const parentesis = texto.indexOf(' (');
  if (parentesis === -1) return texto || 'Desconocido';
  return texto.slice(0, parentesis);
}
