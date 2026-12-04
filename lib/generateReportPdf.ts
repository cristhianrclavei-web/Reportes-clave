import { tuberiasDe, cablesDe, soporteriaDe, textoTuberia, textoCable, textoSoporteria, cantidadTexto } from './materialesReporte';
import { tieneTipo } from './tiposServicio';
import { textoManejadoPor } from './manejadoPor';
import { fechaDMA } from './etiquetaMantenimiento';
import { PDFDocument, PDFFont, rgb } from 'pdf-lib';
import { evidenciasDe } from './evidencias';
import { dibujarEvidencias, ItemPdf } from './pdfEvidencias';
import { urlVideoPublico } from './videoPublico';
import {
  NAVY, TEAL_DARK, GRAY_LINE, GRAY_TEXT, WHITE, VERDE, ROJO, LINEA_MARCA,
  MARGIN, PAGE_W, PAGE_H,
  embedBrandFonts, drawBadge, drawWordmark, drawIconStrip, drawWatermark,
} from './pdfBranding';
import { MARCA, MARCA_MAYUS } from './marca';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { descripcionCorta } from './descripcionEquipo';
import { urlVerificacion } from './etiquetaMantenimiento';
import { AnexoFallaTierra, anexosDeReporte, etiquetaDispositivo, fechaHoraEnMexico, horaEnMexico } from './anexoFallaTierra';
import { anexosGuiaDeReporte, type AnexoGuia } from './anexoGuia';
import { dispositivoCorto } from './firmaConstancia';
import { textoHoraSalida } from './horarioServicio';
import {
  FormatoLlenado, ETIQUETA_FRECUENCIA, ETIQUETA_RESULTADO, ETIQUETA_RESULTADO_DISP, resumenFormato,
  resumenDispositivos, resumenPorTipo, tipoDispositivo,
} from './formatosMantenimiento';

// Foto de catálogo de un equipo (solo de SYSCOM), reducida a JPEG chico para
// que el PDF no pese de más. Si falla, el equipo sale sin foto.
async function descargarFotoEquipo(url: string): Promise<Uint8Array | null> {
  if (!/^https:\/\/([a-z0-9-]+\.)*syscom\.mx\//i.test(url)) return null;
  try {
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!respuesta.ok) return null;
    const original = Buffer.from(await respuesta.arrayBuffer());
    if (original.length > 10 * 1048576) return null;
    const reducida = await sharp(original)
      .resize({ width: 300, height: 300, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 80 })
      .toBuffer();
    return new Uint8Array(reducida);
  } catch (err: any) {
    console.error('[reporte-pdf] No se pudo incluir la foto de un equipo:', url, err?.message);
    return null;
  }
}

const FONDO_TABLA = rgb(0.95, 0.96, 0.97);

// Acomoda un texto en una celda: renglones que caben en el ancho (cortando
// también palabras sin espacios, como números de serie largos) y, si sobran,
// el último termina en «...».
function lineasCelda(texto: string, fnt: PDFFont, tam: number, ancho: number, maxLineas: number): string[] {
  const cabe = (t: string) => fnt.widthOfTextAtSize(t, tam) <= ancho;
  const lineas: string[] = [];
  let actual = '';
  for (const palabra of texto.split(/\s+/).filter(Boolean)) {
    let resto = palabra;
    // Palabra más ancha que la celda: se parte en pedazos.
    while (!cabe(resto)) {
      let n = resto.length - 1;
      while (n > 1 && !cabe(resto.slice(0, n))) n--;
      if (actual) { lineas.push(actual); actual = ''; }
      lineas.push(resto.slice(0, n));
      resto = resto.slice(n);
    }
    const prueba = actual ? `${actual} ${resto}` : resto;
    if (cabe(prueba)) {
      actual = prueba;
    } else {
      lineas.push(actual);
      actual = resto;
    }
  }
  if (actual) lineas.push(actual);
  if (lineas.length <= maxLineas) return lineas.length ? lineas : [''];
  const visibles = lineas.slice(0, maxLineas);
  let ultima = visibles[maxLineas - 1];
  while (ultima && !cabe(`${ultima}...`)) ultima = ultima.slice(0, -1);
  visibles[maxLineas - 1] = `${ultima.trimEnd()}...`;
  return visibles;
}

type ReportRow = {
  id: string;
  created_at: string;
  empresa_cliente: string;
  fecha: string;
  tipo_servicio: string | null;
  sub_tipo_servicio: string | null;
  data: any;
  profiles?: any;
};

function techNames(profiles: any): string[] {
  if (!profiles) return [];
  const arr = Array.isArray(profiles) ? profiles : [profiles];
  return arr.map((p) => p?.full_name).filter(Boolean);
}

const SIGNATURE_ZONE_H = 150;

const SEG_OPTIONS = ['CCTV', 'Automatización', 'Alarma & Det.', 'Control de acceso', 'Alarma intrusión', 'Red contra incendio', 'Supresión', 'Inst. eléctricas', 'Paneles solares', 'Otra'];
const CASO_FIELDS: [string, string][] = [
  ['definicion', 'Definición del problema'],
  ['descripcion', 'Descripción del problema'],
  ['analisis', 'Análisis del problema'],
  ['plan', 'Plan de implementación'],
  ['resultados', 'Resultados'],
  ['pasosFuturos', 'Pasos futuros'],
];

export async function generateReportPdf(report: ReportRow, supabase?: any, opciones: { fotosEquipos?: boolean } = {}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const { font, bold, display } = await embedBrandFonts(pdfDoc);

  const data = report.data || {};
  const contentW = PAGE_W - MARGIN * 2;
  let y = PAGE_H - MARGIN;

  drawWatermark(page, display);

  function newPage() {
    page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
    drawWatermark(page, display);
  }
  function ensureSpace(needed: number) {
    if (y - needed < MARGIN + SIGNATURE_ZONE_H) newPage();
  }
  function wrapText(text: string, fnt: typeof font, size: number, maxWidth: number): string[] {
    const words = (text || '').split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (fnt.widthOfTextAtSize(test, size) > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }
  function boxTitle(x: number, w: number, yTop: number, h: number, title: string) {
    page.drawText(title.toUpperCase(), { x: x + 4, y: yTop - h + h / 2 - 3, size: 8, font: bold, color: NAVY });
    page.drawLine({ start: { x, y: yTop - h }, end: { x: x + w, y: yTop - h }, thickness: 0.75, color: GRAY_LINE });
  }
  function boxBorder(x: number, yTop: number, w: number, h: number) {
    page.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: GRAY_LINE, borderWidth: 0.75 });
  }
  function checkbox(x: number, yBase: number, checked: boolean, label: string, fnt = font) {
    page.drawRectangle({ x, y: yBase, width: 8, height: 8, borderColor: TEAL_DARK, borderWidth: 0.75, color: checked ? TEAL_DARK : WHITE });
    if (checked) page.drawText('X', { x: x + 1.3, y: yBase + 0.3, size: 7, font: bold, color: WHITE });
    page.drawText(label, { x: x + 13, y: yBase + 0.7, size: 8.5, font: fnt, color: NAVY });
  }

  // ================= HEADER =================
  // Encabezado limpio: sin bloques de color de fondo, solo el logo completo
  // (escudo + nombre + íconos de servicio, igual que en la app) y una línea
  // de acento — se lee como un documento serio, no como una tarjeta de app.
  const headerTop = y;
  const badgeSize = 46;
  drawBadge(page, display, MARGIN, headerTop, badgeSize);

  const wordX = MARGIN + badgeSize + 12;
  const wordSize = 15;
  const wordmarkW = drawWordmark(page, display, wordX, headerTop - 15, wordSize);
  const lineY = headerTop - 24;
  page.drawLine({ start: { x: wordX, y: lineY }, end: { x: wordX + wordmarkW, y: lineY }, thickness: 1, color: LINEA_MARCA });
  drawIconStrip(page, wordX, lineY - 8, 14, GRAY_TEXT);

  page.drawText('REPORTE DE SERVICIO', { x: PAGE_W - MARGIN - 210, y: headerTop - 10, size: 14, font: display, color: NAVY });
  page.drawText(`Clave: ${data.claveFormato || MARCA.claveFormato}  ·  Folio: ${report.id.slice(0, 8).toUpperCase()}`, {
    x: PAGE_W - MARGIN - 210,
    y: headerTop - 24,
    size: 7.5,
    font,
    color: GRAY_TEXT,
  });

  // Cliente como dato protagonista — el detalle (horas, orden de compra,
  // técnicos) sigue abajo en "Personal / Datos del servicio", esto es solo
  // el resumen.
  const clienteY = headerTop - badgeSize - 20;
  page.drawText(report.empresa_cliente || 'Cliente sin especificar', {
    x: MARGIN,
    y: clienteY,
    size: 17,
    font: display,
    color: NAVY,
    maxWidth: contentW,
  });
  page.drawText(`Servicio del ${fechaDMA(report.fecha)}`, { x: MARGIN, y: clienteY - 14, size: 8.5, font, color: GRAY_TEXT });

  y = clienteY - 26;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
  y -= 12;

  // ================= PERSONAL / DATOS DEL SERVICIO =================
  const colGap = 12;
  const leftW = contentW * 0.42;
  const rightW = contentW - leftW - colGap;
  const rightX = MARGIN + leftW + colGap;

  const manualPersonal: string[] = data.personal && data.personal.length > 0 ? data.personal : [];
  const tecnicos = manualPersonal.length > 0 ? manualPersonal : techNames(report.profiles);
  const personalLines = tecnicos.length ? tecnicos : ['—'];
  const personalBoxH = 18 + personalLines.length * 13 + 10;
  const datosRows: [string, string][] = [
    ['Lista de conceptos', data.listaConceptos || '—'],
    ['Fecha', fechaDMA(report.fecha)],
    ['Hora llegada', data.horaLlegada || '—'],
    ['Hora salida', textoHoraSalida(data.horaLlegada, data.horaSalida) || '—'],
    ['Empresa / Cliente', report.empresa_cliente || '—'],
    ['Ord. de compra', data.ordCompra || '—'],
  ];
  const datosBoxH = 18 + datosRows.length * 13 + 6;
  const topBoxH = Math.max(personalBoxH, datosBoxH);

  ensureSpace(topBoxH + 10);
  const sectionTop = y;
  boxBorder(MARGIN, sectionTop, leftW, topBoxH);
  boxTitle(MARGIN, leftW, sectionTop, 18, 'Personal que realiza el servicio');
  let ly = sectionTop - 18 - 11;
  personalLines.forEach((name) => {
    page.drawText(`•  ${name}`, { x: MARGIN + 8, y: ly, size: 9, font, color: NAVY, maxWidth: leftW - 16 });
    ly -= 13;
  });

  boxBorder(rightX, sectionTop, rightW, topBoxH);
  boxTitle(rightX, rightW, sectionTop, 18, 'Datos del servicio');
  let ry = sectionTop - 18 - 11;
  datosRows.forEach(([label, value]) => {
    page.drawText(label.toUpperCase(), { x: rightX + 8, y: ry, size: 6.5, font: bold, color: GRAY_TEXT });
    page.drawText(value, { x: rightX + 95, y: ry, size: 8.5, font, color: NAVY, maxWidth: rightW - 100 });
    ry -= 13;
  });
  y = sectionTop - topBoxH - 10;

  // ================= VEHÍCULO / PLACAS / MANEJADO POR =================
  const manejado = textoManejadoPor(data);
  if (data.vehiculo || data.placas || manejado) {
    const vH = 30;
    ensureSpace(vH + 8);
    const vTop = y;
    boxBorder(MARGIN, vTop, contentW / 2, vH);
    boxBorder(MARGIN + contentW / 2, vTop, contentW / 2, vH);
    page.drawText('VEHÍCULO', { x: MARGIN + 8, y: vTop - 12, size: 6.5, font: bold, color: GRAY_TEXT });
    page.drawText(data.vehiculo || '—', { x: MARGIN + 8, y: vTop - 24, size: 8.5, font, color: NAVY });
    page.drawText('PLACAS', { x: MARGIN + 150, y: vTop - 12, size: 6.5, font: bold, color: GRAY_TEXT });
    page.drawText(data.placas || '—', { x: MARGIN + 150, y: vTop - 24, size: 8.5, font, color: NAVY });
    page.drawText('MANEJADO POR', { x: MARGIN + contentW / 2 + 8, y: vTop - 12, size: 6.5, font: bold, color: GRAY_TEXT });
    // Con ida y regreso el texto es más largo: se achica la letra para que quepa en su cuadro.
    const anchoManejado = contentW / 2 - 16;
    let tamManejado = 8.5;
    while (tamManejado > 6 && font.widthOfTextAtSize(manejado || '—', tamManejado) > anchoManejado) tamManejado -= 0.25;
    page.drawText(manejado || '—', { x: MARGIN + contentW / 2 + 8, y: vTop - 24, size: tamManejado, font, color: NAVY });
    y = vTop - vH - 8;
  }

  // ================= CONTACTO / PUESTO =================
  const contactoH = 30;
  ensureSpace(contactoH + 8);
  const cTop = y;
  boxBorder(MARGIN, cTop, contentW / 2, contactoH);
  boxBorder(MARGIN + contentW / 2, cTop, contentW / 2, contactoH);
  page.drawText('CONTACTO / USUARIO', { x: MARGIN + 8, y: cTop - 12, size: 6.5, font: bold, color: GRAY_TEXT });
  page.drawText(data.contactoUsuario || '—', { x: MARGIN + 8, y: cTop - 24, size: 8.5, font, color: NAVY });
  page.drawText('PUESTO / ÁREA', { x: MARGIN + contentW / 2 + 8, y: cTop - 12, size: 6.5, font: bold, color: GRAY_TEXT });
  page.drawText(data.puestoArea || '—', { x: MARGIN + contentW / 2 + 8, y: cTop - 24, size: 8.5, font, color: NAVY });
  y = cTop - contactoH - 10;

  // ================= TIPO DE SERVICIO =================
  ensureSpace(24);
  const tipos = ['Instalación nueva', 'Mantenimiento', 'Otro'];
  const subtipos = ['Correctivo', 'Preventivo'];
  let tx = MARGIN;
  [...tipos, ...subtipos].forEach((t) => {
    const active = tieneTipo(report.tipo_servicio, t) || tieneTipo(report.sub_tipo_servicio, t);
    checkbox(tx, y - 16, active, t, active ? bold : font);
    tx += bold.widthOfTextAtSize(t, 8.5) + 30;
  });
  y -= 24;
  if (tieneTipo(report.tipo_servicio, 'Otro') && data.tipoServicioOtroTexto) {
    page.drawText(`Especifica: ${data.tipoServicioOtroTexto}`, { x: MARGIN, y, size: 8.5, font, color: NAVY });
    y -= 16;
  }

  // ================= TUBERÍA + SISTEMA DE SEGURIDAD =================
  // Tubería: formato nuevo (lista) o viejo (por tipo), ver lib/materialesReporte.
  const tuberiaLineas = tuberiasDe(data).map((t) => wrapText(textoTuberia(t), font, 8.5, contentW * 0.4 - 16));
  const segSelected: string[] = (data.sistemaSeguridad || []).map((s: string) => s.replace('Alarma&Det', 'Alarma & Det.'));

  const tsLeftW = contentW * 0.4;
  const tsRightW = contentW - tsLeftW - 12;
  const tsRightX = MARGIN + tsLeftW + 12;
  const tubH = 18 + Math.max(1, tuberiaLineas.reduce((n, l) => n + l.length, 0)) * 13 + 10;
  // Las casillas van en dos columnas para no gastar media hoja.
  const segFilas = Math.ceil(SEG_OPTIONS.length / 2);
  const segH = 18 + segFilas * 14 + 8 + (segSelected.includes('Otra') && data.seguridadOtraTexto ? 13 : 0);
  const tsRowH = Math.max(tubH, segH);

  ensureSpace(tsRowH + 10);
  const tsTop = y;
  boxBorder(MARGIN, tsTop, tsLeftW, tsRowH);
  boxTitle(MARGIN, tsLeftW, tsTop, 18, 'Tubería');
  let ty = tsTop - 18 - 13;
  if (tuberiaLineas.length === 0) {
    page.drawText('Sin tubería', { x: MARGIN + 8, y: ty, size: 8.5, font, color: GRAY_TEXT });
  }
  tuberiaLineas.forEach((lineas) => {
    lineas.forEach((l, k) => {
      page.drawText(`${k === 0 ? '• ' : '  '}${l}`, { x: MARGIN + 8, y: ty, size: 8.5, font, color: NAVY });
      ty -= 13;
    });
  });

  boxBorder(tsRightX, tsTop, tsRightW, tsRowH);
  boxTitle(tsRightX, tsRightW, tsTop, 18, 'Sistema de seguridad');
  SEG_OPTIONS.forEach((opt, i) => {
    const cy = tsTop - 18 - 12 - (i % segFilas) * 14;
    checkbox(tsRightX + 8 + (i >= segFilas ? tsRightW / 2 : 0), cy - 6, segSelected.includes(opt), opt);
  });
  if (segSelected.includes('Otra') && data.seguridadOtraTexto) {
    const otraY = tsTop - 18 - 12 - segFilas * 14;
    page.drawText(`Otra: ${data.seguridadOtraTexto}`, { x: tsRightX + 8, y: otraY, size: 8, font, color: NAVY, maxWidth: tsRightW - 16 });
  }
  y = tsTop - tsRowH - 10;

  // ================= CABLE INSTALADO / SOPORTERÍA Y FIJACIÓN =================
  // Cuadro con un renglón por material (viñeta y texto ajustado al ancho).
  const cuadroLista = (titulo: string, textos: string[]) => {
    if (textos.length === 0) return;
    const lineas = textos.map((t) => wrapText(t, font, 8.5, contentW - 24));
    const h = 18 + lineas.reduce((n, l) => n + l.length, 0) * 13 + 10;
    ensureSpace(h + 10);
    const top = y;
    boxBorder(MARGIN, top, contentW, h);
    boxTitle(MARGIN, contentW, top, 18, titulo);
    let ly = top - 18 - 13;
    lineas.forEach((ls) => ls.forEach((l, k) => {
      page.drawText(`${k === 0 ? '• ' : '  '}${l}`, { x: MARGIN + 8, y: ly, size: 8.5, font, color: NAVY });
      ly -= 13;
    }));
    y = top - h - 10;
  };
  cuadroLista('Cable instalado', cablesDe(data).map(textoCable));
  cuadroLista('Montaje de soportería y fijación', soporteriaDe(data).map(textoSoporteria));

  // ================= MONTAJE DE EQUIPO =================
  // El modelo es la referencia: va después de la cantidad y en negritas.
  // Cada celda se acomoda en hasta 3 renglones (una descripción larga de
  // SYSCOM ya no se encima) y cada fila se dibuja aparte para poder pasar a
  // otra hoja repitiendo el encabezado.
  const equipos: any[] = data.equipos || [];
  const eqCols = [
    { label: 'CANT.', key: 'cant', w: 0.1, fnt: font },
    { label: 'MODELO', key: 'modelo', w: 0.21, fnt: bold },
    { label: 'DESCRIPCIÓN', key: 'desc', w: 0.37, fnt: font },
    { label: 'MARCA', key: 'marca', w: 0.14, fnt: font },
    { label: 'NO. SERIE', key: 'serie', w: 0.18, fnt: font },
  ];
  const TAM_EQ = 8;
  const RENGLON_EQ = 10;
  const encabezadoH = 16;
  const tituloEquipo = Array.isArray(data.soporteria) ? 'Montaje de equipo' : 'Montaje de soportería y equipo';

  const dibujarEncabezadoEquipo = () => {
    const top = y;
    page.drawRectangle({ x: MARGIN, y: top - encabezadoH, width: contentW, height: encabezadoH, color: FONDO_TABLA, borderColor: GRAY_LINE, borderWidth: 0.5 });
    let hx = MARGIN;
    eqCols.forEach((c, k) => {
      page.drawText(c.label, { x: hx + 6, y: top - encabezadoH + 5, size: 7, font: bold, color: GRAY_TEXT });
      hx += contentW * c.w;
      if (k < eqCols.length - 1) page.drawLine({ start: { x: hx, y: top }, end: { x: hx, y: top - encabezadoH }, thickness: 0.5, color: GRAY_LINE });
    });
    y = top - encabezadoH;
  };

  ensureSpace(18 + encabezadoH + 30);
  boxBorder(MARGIN, y, contentW, 18);
  boxTitle(MARGIN, contentW, y, 18, tituloEquipo);
  y -= 18;
  dibujarEncabezadoEquipo();

  if (equipos.length === 0) {
    page.drawRectangle({ x: MARGIN, y: y - 18, width: contentW, height: 18, borderColor: GRAY_LINE, borderWidth: 0.5 });
    page.drawText('Sin equipo registrado', { x: MARGIN + 8, y: y - 12, size: 8.5, font, color: GRAY_TEXT });
    y -= 18;
  } else {
    equipos.forEach((eq) => {
      // Descripciones copiadas completas de SYSCOM (reportes anteriores): solo lo primero.
      const desc = String(eq?.desc || '');
      const textoDe = (key: string) => {
        if (key === 'desc' && desc.length > 70 && / [\/|] /.test(desc)) return descripcionCorta(desc);
        // «100 m», «2 pzas»; los reportes de antes no traen unidad: solo el número.
        if (key === 'cant' && eq?.unidad && eq?.cant) return cantidadTexto(eq.cant, eq.unidad);
        return String(eq?.[key] || '');
      };
      const celdas = eqCols.map((c) => lineasCelda(textoDe(c.key), c.fnt, TAM_EQ, contentW * c.w - 12, 3));
      const filaH = Math.max(16, Math.max(...celdas.map((l) => l.length)) * RENGLON_EQ + 7);
      if (y - filaH < MARGIN + SIGNATURE_ZONE_H) {
        newPage();
        dibujarEncabezadoEquipo();
      }
      page.drawRectangle({ x: MARGIN, y: y - filaH, width: contentW, height: filaH, borderColor: GRAY_LINE, borderWidth: 0.5 });
      let vx = MARGIN;
      eqCols.forEach((c, k) => {
        celdas[k].forEach((linea, n) => {
          page.drawText(linea, { x: vx + 6, y: y - 11 - n * RENGLON_EQ, size: TAM_EQ, font: c.fnt, color: NAVY });
        });
        vx += contentW * c.w;
        if (k < eqCols.length - 1) page.drawLine({ start: { x: vx, y }, end: { x: vx, y: y - filaH }, thickness: 0.5, color: GRAY_LINE });
      });
      y -= filaH;
    });
  }
  y -= 10;

  // Fotos de catálogo de los equipos: solo si se pidió el PDF «con fotos».
  if (opciones.fotosEquipos) {
    const conFoto = equipos.filter((eq) => typeof eq?.imagen === 'string' && eq.imagen);
    const fotos = await Promise.all(conFoto.map((eq) => descargarFotoEquipo(eq.imagen)));
    const listas = conFoto
      .map((eq, i) => ({ eq, bytes: fotos[i] }))
      .filter((f): f is { eq: any; bytes: Uint8Array } => f.bytes !== null);
    if (listas.length > 0) {
      const porRenglon = 4;
      const separacion = 8;
      const tarjetaW = (contentW - separacion * (porRenglon - 1)) / porRenglon;
      const fotoLado = 86;
      const tarjetaH = fotoLado + 44;
      const renglones = Math.ceil(listas.length / porRenglon);
      // Título junto con el primer renglón de tarjetas.
      ensureSpace(18 + tarjetaH + 16);
      boxBorder(MARGIN, y, contentW, 18);
      boxTitle(MARGIN, contentW, y, 18, 'Fotos del equipo instalado');
      y -= 18 + 8;
      for (let r = 0; r < renglones; r++) {
        if (r > 0) ensureSpace(tarjetaH + 10);
        for (let c = 0; c < porRenglon; c++) {
          const item = listas[r * porRenglon + c];
          if (!item) break;
          const tx = MARGIN + c * (tarjetaW + separacion);
          page.drawRectangle({ x: tx, y: y - tarjetaH, width: tarjetaW, height: tarjetaH, color: WHITE, borderColor: GRAY_LINE, borderWidth: 0.75 });
          const img = await pdfDoc.embedJpg(item.bytes);
          const escala = Math.min(fotoLado / img.width, fotoLado / img.height);
          const w = img.width * escala;
          const h = img.height * escala;
          page.drawImage(img, { x: tx + (tarjetaW - w) / 2, y: y - 8 - fotoLado + (fotoLado - h) / 2, width: w, height: h });
          // Pie centrado: modelo en negritas y, debajo, la marca.
          const textoW = tarjetaW - 12;
          const modelo = lineasCelda(String(item.eq.modelo || item.eq.desc || ''), bold, 8, textoW, 1)[0];
          page.drawText(modelo, { x: tx + (tarjetaW - bold.widthOfTextAtSize(modelo, 8)) / 2, y: y - fotoLado - 22, size: 8, font: bold, color: NAVY });
          const detalle = lineasCelda([item.eq.cant ? cantidadTexto(item.eq.cant, item.eq.unidad || 'pza') : '', item.eq.marca].filter(Boolean).join(' · '), font, 7, textoW, 1)[0];
          page.drawText(detalle, { x: tx + (tarjetaW - font.widthOfTextAtSize(detalle, 7)) / 2, y: y - fotoLado - 33, size: 7, font, color: GRAY_TEXT });
        }
        y -= tarjetaH + separacion;
      }
      y -= 6;
    }
  }

  // ================= DESCRIPCIÓN DE ACTIVIDADES REALIZADAS =================
  const actividades: string[] = data.actividades || [];
  if (actividades.length > 0) {
    const actLineData = actividades.map((a) => wrapText(`${actividades.indexOf(a) + 1}. ${a}`, font, 9, contentW - 16));
    const totalLines = actLineData.reduce((s, l) => s + l.length, 0);
    const actH = 18 + totalLines * 13 + 8;
    ensureSpace(actH + 10);
    const actTop = y;
    boxBorder(MARGIN, actTop, contentW, actH);
    boxTitle(MARGIN, contentW, actTop, 18, 'Descripción de actividades realizadas');
    let ay = actTop - 18 - 11;
    actLineData.forEach((lines) => {
      lines.forEach((l) => {
        page.drawText(l, { x: MARGIN + 8, y: ay, size: 9, font, color: NAVY });
        ay -= 13;
      });
    });
    y = actTop - actH - 10;
  }

  // ================= CASO DE PROBLEMA (correlacionado por punto) =================
  const casoPuntos: any[] = data.casoPuntos || [];
  if (casoPuntos.length > 0) {
    const rowsData = CASO_FIELDS.map(([key, label]) => {
      const values = casoPuntos.map((p, i) => (p[key] ? `${i + 1}. ${p[key]}` : '')).filter(Boolean);
      if (values.length === 0) return null;
      const lines = wrapText(`${label}: ${values.join('  ·  ')}`, font, 8.5, contentW - 16);
      return { lines };
    }).filter(Boolean) as { lines: string[] }[];

    const totalLines = rowsData.reduce((s, r) => s + r.lines.length, 0);
    const casoH = 18 + totalLines * 12 + rowsData.length * 3 + 6;
    ensureSpace(casoH + 10);
    const casoTop = y;
    boxBorder(MARGIN, casoTop, contentW, casoH);
    boxTitle(MARGIN, contentW, casoTop, 18, 'Caso de problema en equipo o instalación');
    let py = casoTop - 18 - 11;
    rowsData.forEach((r) => {
      r.lines.forEach((l) => {
        page.drawText(l, { x: MARGIN + 8, y: py, size: 8.5, font, color: NAVY });
        py -= 12;
      });
      py -= 3;
    });
    y = casoTop - casoH - 10;
  }

  // ================= OBSERVACIONES =================
  if (data.observaciones) {
    const obsLines = wrapText(data.observaciones, font, 9, contentW - 16);
    const obsH = 18 + obsLines.length * 13 + 10;
    ensureSpace(obsH + 10);
    const obsTop = y;
    boxBorder(MARGIN, obsTop, contentW, obsH);
    boxTitle(MARGIN, contentW, obsTop, 18, 'Observaciones');
    let oy = obsTop - 18 - 11;
    obsLines.forEach((l) => {
      page.drawText(l, { x: MARGIN + 8, y: oy, size: 9, font, color: NAVY });
      oy -= 13;
    });
    y = obsTop - obsH - 10;
  }

  // ================= EVIDENCIA FOTOGRÁFICA =================
  // Las fotos marcadas como internas se quedan en la app: no se descargan ni
  // se cuentan aquí. Con una o dos evidencias, van en esta misma hoja; con
  // más, en un anexo propio después de las firmas.
  const evidencias = evidenciasDe(data.fotos).filter((f) => !f.interna);
  const itemsPdf: ItemPdf[] = [];
  if (supabase) {
    for (const f of evidencias) {
      try {
        const { data: blob, error: dlErr } = await supabase.storage.from('evidencias').download(f.path);
        if (dlErr || !blob) continue;
        itemsPdf.push({
          bytes: new Uint8Array(await blob.arrayBuffer()),
          caption: f.caption, etapa: f.etapa, area: f.area, ts: f.ts,
          video: f.video ? { dur: f.dur, url: urlVideoPublico(report.id, f.video) } : null,
        });
      } catch {
        // si una foto falla, se omite y se sigue con las demás
      }
    }
  }
  const nVideos = evidencias.filter((f) => f.video).length;
  const nFotos = evidencias.length - nVideos;
  const cuentaEvidencias = [
    nFotos ? `${nFotos} ${nFotos === 1 ? 'foto' : 'fotos'}` : '',
    nVideos ? `${nVideos} ${nVideos === 1 ? 'video' : 'videos'}` : '',
  ].filter(Boolean).join(' · ');
  // Una o dos caben junto al reporte si queda lugar sobre las firmas; si no,
  // van al anexo para no empujar las firmas a otra hoja.
  const altoEnHoja = itemsPdf.length === 1 ? 190 : 175;
  const evidenciaEnAnexo = itemsPdf.length > 2 || (itemsPdf.length > 0 && y - (altoEnHoja + 90) < MARGIN + SIGNATURE_ZONE_H);
  function notaFaltantes() {
    if (supabase && itemsPdf.length < evidencias.length) {
      const n = evidencias.length - itemsPdf.length;
      page.drawText(`${n} ${n === 1 ? 'evidencia no se pudo incluir' : 'evidencias no se pudieron incluir'} en el PDF; siguen disponibles en la plataforma.`, {
        x: MARGIN, y, size: 7, font, color: GRAY_TEXT,
      });
      y -= 12;
    }
  }

  if (evidencias.length > 0) {
    ensureSpace(34);
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + contentW, y }, thickness: 0.75, color: GRAY_LINE });
    y -= 14;
    page.drawText('EVIDENCIA FOTOGRÁFICA', { x: MARGIN, y, size: 8.5, font: bold, color: NAVY });
    const detalle = !supabase ? 'Disponible en la plataforma' : evidenciaEnAnexo ? `${cuentaEvidencias} · ver anexo` : cuentaEvidencias;
    page.drawText(detalle, { x: MARGIN + contentW - font.widthOfTextAtSize(detalle, 7.5), y, size: 7.5, font, color: GRAY_TEXT });
    y -= 10;
    if (!evidenciaEnAnexo && itemsPdf.length > 0) {
      await dibujarEvidencias({
        pdfDoc, fuentes: { font, bold, display }, x: MARGIN, ancho: contentW,
        pagina: () => page, y: () => y, fijarY: (v) => { y = v; },
        espacio: ensureSpace,
        altoHoja: PAGE_H - MARGIN * 2 - SIGNATURE_ZONE_H,
      }, itemsPdf, { alto: altoEnHoja });
    }
    if (!evidenciaEnAnexo) notaFaltantes();
    y -= 6;
  }

  // ================= FIRMAS =================
  if (y > MARGIN + SIGNATURE_ZONE_H + 40) {
    y = MARGIN + SIGNATURE_ZONE_H;
  } else if (y < MARGIN + SIGNATURE_ZONE_H) {
    newPage();
    y = MARGIN + SIGNATURE_ZONE_H;
  }
  page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + contentW, y }, thickness: 0.75, color: GRAY_LINE });
  y -= 14;
  page.drawText('FIRMAS', { x: MARGIN, y, size: 8.5, font: bold, color: NAVY });
  y -= 12;

  const sigW = (contentW - 16) / 2;
  const sigBoxH = 60;

  async function drawSignature(x: number, label: string, name: string, dataUrl: string | null | undefined) {
    page.drawText(label.toUpperCase(), { x, y, size: 6.5, font: bold, color: GRAY_TEXT });
    page.drawText(name || '—', { x, y: y - 10, size: 8.5, font, color: NAVY, maxWidth: sigW });
    boxBorder(x, y - 18, sigW, sigBoxH);
    if (dataUrl && dataUrl.startsWith('data:image')) {
      try {
        const base64 = dataUrl.split(',')[1];
        const bytes = Uint8Array.from(Buffer.from(base64, 'base64'));
        const img = await pdfDoc.embedPng(bytes);
        const scale = Math.min((sigW - 10) / img.width, (sigBoxH - 10) / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        page.drawImage(img, { x: x + (sigW - w) / 2, y: y - 18 - sigBoxH + (sigBoxH - h) / 2, width: w, height: h });
      } catch {
        // dejar el espacio en blanco si falla
      }
    } else {
      page.drawText('Sin firma', { x: x + 8, y: y - 18 - sigBoxH / 2 - 3, size: 8, font, color: GRAY_TEXT });
    }
  }

  await drawSignature(MARGIN, 'Ing. responsable de ejecución', data.firmaIngNombre, data.firmaIngData);
  await drawFirmaCliente(MARGIN + sigW + 16, 'Nombre, fecha y firma cliente');

  // Firma del cliente: en sitio, a distancia (enlace) o pendiente porque no
  // estaba — en ese caso se muestra quién recibió y su firma, si la dio.
  async function drawFirmaCliente(x: number, label: string) {
    const ausente = data.clienteAusente;
    if (data.firmaClienteData || !ausente) {
      await drawSignature(x, label, `${data.firmaClienteNombre || '—'}${data.firmaClienteFecha ? ' · ' + data.firmaClienteFecha : ''}`, data.firmaClienteData);
      if (data.firmaClienteData && data.firmaRemota?.firmadoEn) {
        const nota = data.firmaRemota.huella ? 'Firmado a distancia mediante enlace · ver «Constancia de firma» al final' : 'Firmado a distancia mediante enlace';
        page.drawText(nota, { x: x + 4, y: y - 18 - sigBoxH - 8, size: 6.5, font, color: GRAY_TEXT });
      }
      return;
    }
    const recibio = [ausente.recibioNombre, ausente.recibioPuesto ? `(${ausente.recibioPuesto})` : ''].filter(Boolean).join(' ');
    await drawSignature(x, 'Cliente ausente — firma pendiente', recibio ? `Recibió: ${recibio}` : 'Sin persona que recibiera', ausente.recibioFirma);
    if (!ausente.recibioFirma) {
      // Tapa el «Sin firma» genérico con el motivo.
      page.drawRectangle({ x: x + 4, y: y - 18 - sigBoxH / 2 - 8, width: sigW - 8, height: 14, color: WHITE });
    }
    const motivoL = wrapText(`Pendiente de firma del cliente${ausente.motivo ? `: ${ausente.motivo}` : ''}.`, font, 7, sigW - 12);
    motivoL.slice(0, 2).forEach((l, i) => {
      page.drawText(l, { x: x + 6, y: ausente.recibioFirma ? y - 18 - sigBoxH - 8 - i * 8 : y - 18 - sigBoxH / 2 - 3 - i * 9, size: 7, font: ausente.recibioFirma ? font : bold, color: ausente.recibioFirma ? GRAY_TEXT : ROJO });
    });
  }

  // La revisión interna solo se muestra cuando ya está aprobada — es un
  // paso de control de calidad propio, no algo que el cliente necesite ver
  // como "pendiente" en su copia del reporte.
  if (data.firmaRevisionData) {
    const revY = y - 18 - sigBoxH - 14;
    page.drawText('REVISIÓN FINAL', { x: MARGIN, y: revY, size: 6.5, font: bold, color: GRAY_TEXT });
    page.drawText(`Aprobado por ${data.firmaRevisionNombre || MARCA.revisor} · ${data.firmaRevisionFecha ? fechaDMA(String(data.firmaRevisionFecha).slice(0, 10)) : ''}`, {
      x: MARGIN + 100, y: revY, size: 8.5, font: bold, color: TEAL_DARK,
    });
  }

  page.drawText(`Generado el ${new Date().toLocaleString('es-MX')} · ${MARCA.nombre} · Folio ${report.id.slice(0, 8).toUpperCase()}`, {
    x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT,
  });

  // ================= ANEXO: FORMATOS DE MANTENIMIENTO =================
  // Cada formato empieza en hoja nueva, después del reporte y sus firmas.
  const formatosMtto: FormatoLlenado[] = Array.isArray(data.formatosMtto) ? data.formatosMtto : [];
  const folio = report.id.slice(0, 8).toUpperCase();
  let qrImg: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (formatosMtto.length > 0 && typeof data.tokenVerificacion === 'string') {
    try {
      const url = await QRCode.toDataURL(urlVerificacion(data.tokenVerificacion), { margin: 0, width: 240, errorCorrectionLevel: 'M' });
      qrImg = await pdfDoc.embedPng(url);
    } catch {
      // sin QR si falla; el anexo sigue igual
    }
  }
  if (evidenciaEnAnexo) await drawAnexoEvidencias();

  for (const f of formatosMtto) {
    await drawAnexo(f);
  }

  for (const anexo of anexosDeReporte(data.fallasTierra)) {
    await drawAnexoFallaTierra(anexo);
  }

  for (const anexo of anexosGuiaDeReporte(data.guiasConexion)) {
    drawAnexoGuia(anexo);
  }

  // ====================== ANEXO: GUÍA DE CONEXIÓN ======================
  // Lo que se conectó (borne a borne, con quién lo hizo) y lo que dieron las
  // pruebas de puesta en marcha. Sale de la copia anexada al reporte
  // (lib/anexoGuia.ts).
  function drawAnexoGuia(a: AnexoGuia) {
    const BOTTOM = MARGIN + 24;
    const ROJO = rgb(0.78, 0.15, 0.15);
    let hoja = 1;
    // Las fuentes de respaldo (Helvetica) no traen Ω, → ni otros símbolos.
    const t = (texto: string) => (texto || '').replace(/Ω/g, ' ohm').replace(/→/g, '>').replace(/−/g, '-').replace(/[^\x20-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/g, '');
    const pie = () => {
      page.drawText(t(`Guía de conexión · ${a.nombre} · Anexo al reporte de servicio · Folio ${folio} · Hoja ${hoja}`), { x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT });
    };
    const espacio = (alto: number) => {
      if (y - alto < BOTTOM) {
        pie();
        hoja++;
        newPage();
      }
    };
    const rotulo = (texto: string) => {
      espacio(30);
      page.drawText(texto, { x: MARGIN, y, size: 9.5, font: bold, color: NAVY });
      y -= 5;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.6, color: GRAY_LINE });
      y -= 13;
    };

    newPage();
    const top = y;
    drawBadge(page, display, MARGIN, top, 34);
    drawWordmark(page, display, MARGIN + 44, top - 13, 12);
    const titulo = 'GUÍA DE CONEXIÓN';
    page.drawText(titulo, { x: PAGE_W - MARGIN - display.widthOfTextAtSize(titulo, 12.5), y: top - 10, size: 12.5, font: display, color: NAVY });
    const sub = `Anexo al reporte · Folio ${folio}`;
    page.drawText(sub, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(sub, 7.5), y: top - 23, size: 7.5, font, color: GRAY_TEXT });
    y = top - 48;
    page.drawText(t(report.empresa_cliente || 'Cliente sin especificar'), { x: MARGIN, y, size: 15, font: display, color: NAVY, maxWidth: contentW });
    y -= 14;
    const sistema = a.sistema === 'Alarma&Det' ? 'Alarma y detección' : a.sistema;
    page.drawText(t(`Servicio del ${fechaDMA(report.fecha)}  ·  ${a.nombre}  ·  ${sistema}  ·  Avance ${a.porcentaje} %`), { x: MARGIN, y, size: 8.5, font, color: GRAY_TEXT, maxWidth: contentW });
    y -= 10;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
    y -= 18;

    if (a.equipos.length > 0) {
      rotulo('EQUIPOS');
      for (const renglon of wrapText(t(a.equipos.join('   ·   ')), font, 8.5, contentW)) {
        espacio(12);
        page.drawText(renglon, { x: MARGIN, y, size: 8.5, font, color: NAVY });
        y -= 11.5;
      }
      y -= 8;
    }

    // ---- Conexiones: casilla, de dónde a dónde, cable y quién ----
    rotulo(`CONEXIONES (${a.conexiones.filter((c) => c.hecha).length} de ${a.conexiones.length})`);
    for (const c of a.conexiones) {
      const texto = wrapText(t(`${c.de}  >  ${c.a}`), font, 8.5, contentW - 180);
      espacio(texto.length * 11 + 5);
      page.drawRectangle({ x: MARGIN, y: y - 1.5, width: 8, height: 8, borderColor: c.hecha ? VERDE : GRAY_TEXT, borderWidth: 0.8, color: c.hecha ? VERDE : undefined });
      texto.forEach((renglon, i) => page.drawText(renglon, { x: MARGIN + 14, y: y - i * 11, size: 8.5, font, color: NAVY }));
      page.drawText(t(c.cable || '—'), { x: PAGE_W - MARGIN - 166, y, size: 8, font, color: GRAY_TEXT, maxWidth: 86 });
      page.drawText(t(c.hecha ? c.por : 'Pendiente'), { x: PAGE_W - MARGIN - 76, y, size: 8, font, color: c.hecha ? GRAY_TEXT : ROJO, maxWidth: 76 });
      y -= texto.length * 11 + 4;
    }
    y -= 8;

    // ---- Pruebas: qué debía dar, qué dio y si quedó dentro ----
    if (a.pruebas.length > 0) {
      rotulo('PRUEBAS DE PUESTA EN MARCHA');
      for (const p of a.pruebas) {
        const texto = wrapText(t(p.texto), font, 8.5, contentW - 250);
        espacio(texto.length * 11 + 5);
        texto.forEach((renglon, i) => page.drawText(renglon, { x: MARGIN, y: y - i * 11, size: 8.5, font, color: NAVY }));
        page.drawText(t(p.rango ? `Debe dar ${p.rango}` : ''), { x: PAGE_W - MARGIN - 240, y, size: 8, font, color: GRAY_TEXT, maxWidth: 100 });
        const medido = p.valor === null ? 'Sin medir' : `${p.valor}${p.unidad ? ` ${p.unidad}` : ''}`;
        const colorMedido = p.estado === 'fuera' ? ROJO : p.estado === 'bien' ? VERDE : GRAY_TEXT;
        page.drawText(t(medido), { x: PAGE_W - MARGIN - 134, y, size: 9, font: bold, color: colorMedido, maxWidth: 60 });
        const veredicto = p.estado === 'fuera' ? 'FUERA DE RANGO' : p.estado === 'bien' ? 'Bien' : '';
        page.drawText(veredicto, { x: PAGE_W - MARGIN - 70, y, size: 7.5, font: bold, color: colorMedido });
        y -= texto.length * 11 + 4;
      }
    }
    pie();
  }

  // Anexo «Búsqueda de falla a tierra»: resultado, bitácora de cortes (qué
  // se sugería y cuánto quedaba después de cada uno) y fotos. Mismo
  // encabezado que los demás anexos. Lo que se dibuja sale de la copia que
  // el técnico anexó al reporte (lib/anexoFallaTierra.ts).
  async function drawAnexoFallaTierra(a: AnexoFallaTierra) {
    const BOTTOM = MARGIN + 24;
    const AMBAR = rgb(0.8, 0.5, 0.08);
    let hoja = 1;
    // Las fuentes de respaldo (Helvetica) no traen Ω ni otros símbolos.
    const t = (texto: string) => (texto || '').replace(/Ω/g, ' ohm').replace(/[^\x20-\xFF\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/g, '');
    const pie = () => {
      page.drawText(t(`Búsqueda de falla a tierra · ${a.lazo.codigo} · Anexo al reporte de servicio · Folio ${folio} · Hoja ${hoja}`), {
        x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT,
      });
    };
    const espacio = (alto: number) => {
      if (y - alto < BOTTOM) {
        pie();
        hoja++;
        newPage();
      }
    };

    newPage();
    const top = y;
    drawBadge(page, display, MARGIN, top, 34);
    drawWordmark(page, display, MARGIN + 44, top - 13, 12);
    const titulo = 'BÚSQUEDA DE FALLA A TIERRA';
    page.drawText(titulo, { x: PAGE_W - MARGIN - display.widthOfTextAtSize(titulo, 12.5), y: top - 10, size: 12.5, font: display, color: NAVY });
    const sub = `Anexo al reporte · Folio ${folio}`;
    page.drawText(sub, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(sub, 7.5), y: top - 23, size: 7.5, font, color: GRAY_TEXT });
    y = top - 48;
    page.drawText(t(report.empresa_cliente || 'Cliente sin especificar'), { x: MARGIN, y, size: 15, font: display, color: NAVY, maxWidth: contentW });
    y -= 14;
    const datosLazo = [`${a.lazo.codigo} ${a.lazo.nombre}`, a.lazo.circuito, a.lazo.clase, a.lazo.panel ? `Panel ${a.lazo.panel}` : '', `${a.lazo.dispositivos} dispositivos`]
      .filter(Boolean).join('  ·  ');
    page.drawText(t(`Servicio del ${fechaDMA(report.fecha)}  ·  ${datosLazo}`), { x: MARGIN, y, size: 8.5, font, color: GRAY_TEXT, maxWidth: contentW });
    y -= 10;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
    y -= 16;

    // ---- Resultado ----
    const resuelta = a.estado === 'resuelta';
    const color = resuelta ? VERDE : AMBAR;
    const lineasResultado: { texto: string; negrita?: boolean }[] = [];
    if (resuelta) {
      lineasResultado.push({ texto: `Dónde: ${a.encontrada ? etiquetaDispositivo(a.encontrada) : 'En el cable, entre dispositivos'}`, negrita: true });
      if (a.encontrada && (a.encontrada.lugar || a.encontrada.ubicacion)) {
        lineasResultado.push({ texto: [a.encontrada.lugar, a.encontrada.ubicacion].filter(Boolean).join(' · ') });
      }
      if (a.causa) lineasResultado.push({ texto: `Causa: ${a.causa}` });
    } else if (a.final.contradictorio) {
      lineasResultado.push({ texto: 'Los cortes registrados se contradicen: hay que volver a medir (puede haber más de una falla).', negrita: true });
    } else {
      lineasResultado.push({ texto: `La falla sigue en ${a.final.quedan} ${a.final.quedan === 1 ? 'dispositivo' : 'dispositivos'}${a.final.tramo ? ` (${a.final.tramo})` : ''}.`, negrita: true });
      if (!a.final.siguiente && a.final.quedan > 1) {
        lineasResultado.push({ texto: 'No hay un corte a la salida de un dispositivo que los separe (por ejemplo, ramas en estrella): desconecta y mide cada rama por separado.' });
      }
      if (a.final.siguiente) {
        const s = a.final.siguiente;
        lineasResultado.push({ texto: `Siguiente corte recomendado: salida de ${etiquetaDispositivo(s)}${s.lugar || s.ubicacion ? ` (${[s.lugar, s.ubicacion].filter(Boolean).join(' · ')})` : ''}` });
      }
    }
    const anchoTexto = contentW - 24;
    const renglones = lineasResultado.flatMap((l) => wrapText(t(l.texto), l.negrita ? bold : font, 9.5, anchoTexto).map((r) => ({ r, negrita: l.negrita })));
    const altoCaja = 26 + renglones.length * 13;
    page.drawRectangle({ x: MARGIN, y: y - altoCaja, width: contentW, height: altoCaja, color: rgb(0.97, 0.98, 0.98), borderColor: GRAY_LINE, borderWidth: 0.5 });
    page.drawRectangle({ x: MARGIN, y: y - altoCaja, width: 4, height: altoCaja, color });
    page.drawText(resuelta ? 'FALLA ENCONTRADA' : 'BÚSQUEDA EN PROCESO', { x: MARGIN + 14, y: y - 15, size: 10, font: bold, color });
    renglones.forEach((l, i) => {
      page.drawText(l.r, { x: MARGIN + 14, y: y - 30 - i * 13, size: 9.5, font: l.negrita ? bold : font, color: NAVY });
    });
    y -= altoCaja + 12;

    // ---- Datos de la búsqueda ----
    const minutos = a.resuelta_en ? Math.round((new Date(a.resuelta_en).getTime() - new Date(a.abierta_en).getTime()) / 60000) : 0;
    const duracion = minutos >= 60 ? `${Math.floor(minutos / 60)} h ${minutos % 60} min` : minutos > 0 ? `${minutos} min` : '—';
    const datos: [string, string][] = [
      ['INICIÓ', fechaHoraEnMexico(a.abierta_en)],
      [resuelta ? 'ENCONTRADA' : 'ESTADO AL ANEXAR', fechaHoraEnMexico(a.resuelta_en || a.capturado_en)],
      ['CORTES', String(a.cortes.length)],
      ['DURACIÓN', resuelta ? duracion : 'En proceso'],
    ];
    const anchoDato = contentW / datos.length;
    datos.forEach(([etiqueta, valor], i) => {
      const x = MARGIN + i * anchoDato;
      page.drawText(etiqueta, { x, y, size: 6.5, font: bold, color: GRAY_TEXT });
      page.drawText(t(valor), { x, y: y - 12, size: 9.5, font: bold, color: NAVY, maxWidth: anchoDato - 8 });
    });
    y -= 30;

    // ---- Bitácora de cortes ----
    page.drawText('BITÁCORA DE CORTES', { x: MARGIN, y, size: 8, font: bold, color: NAVY });
    y -= 6;
    const columnas = [
      { titulo: '#', ancho: 20 },
      { titulo: 'HORA', ancho: 42 },
      { titulo: 'ABRÍ A LA SALIDA DE', ancho: 0 },
      { titulo: 'FALLA QUEDÓ', ancho: 62 },
      { titulo: 'MEDICIÓN', ancho: 58 },
      { titulo: 'SUGERIDO', ancho: 66 },
      { titulo: 'QUEDABAN', ancho: 88 },
    ];
    const fijo = columnas.reduce((suma, c) => suma + c.ancho, 0);
    columnas[2].ancho = contentW - fijo;
    const xs: number[] = [];
    columnas.reduce((x, c) => { xs.push(x); return x + c.ancho; }, MARGIN);

    const encabezadoTabla = () => {
      page.drawRectangle({ x: MARGIN, y: y - 14, width: contentW, height: 14, color: NAVY });
      columnas.forEach((c, i) => page.drawText(c.titulo, { x: xs[i] + 4, y: y - 10, size: 6.5, font: bold, color: WHITE }));
      y -= 14;
    };
    encabezadoTabla();

    if (a.cortes.length === 0) {
      page.drawText('No se registraron cortes.', { x: MARGIN + 4, y: y - 12, size: 8.5, font, color: GRAY_TEXT });
      y -= 18;
    }
    a.cortes.forEach((c, k) => {
      const celdas: { lineas: string[]; negrita?: boolean; color?: typeof NAVY; tam?: number }[] = [
        { lineas: [String(c.numero)], negrita: true },
        { lineas: [horaEnMexico(c.hecho_en)] },
        {
          lineas: c.donde
            ? [...wrapText(t(etiquetaDispositivo(c.donde)), bold, 8, columnas[2].ancho - 8).slice(0, 2),
              ...wrapText(t([c.donde.lugar, c.donde.ubicacion].filter(Boolean).join(' · ')), font, 7.5, columnas[2].ancho - 8).slice(0, 2)]
            : ['(dispositivo borrado)'],
        },
        { lineas: [`Lado ${c.lado}`], negrita: true, color: c.lado === 'campo' ? AMBAR : NAVY },
        { lineas: wrapText(t(c.medicion || '—'), font, 7.5, columnas[4].ancho - 8).slice(0, 2), tam: 7.5 },
        { lineas: c.sugerido ? (c.siguioSugerencia ? ['Sí, el sugerido'] : wrapText(t(`No (era ${c.sugerido.direccion || c.sugerido.nombre})`), font, 7.5, columnas[5].ancho - 8).slice(0, 2)) : ['—'], tam: 7.5 },
        { lineas: wrapText(t(`${c.quedan} ${c.quedan === 1 ? 'dispositivo' : 'dispositivos'}${c.tramo ? ` · ${c.tramo}` : ''}`), font, 7.5, columnas[6].ancho - 8).slice(0, 3), tam: 7.5 },
      ];
      const notas = c.notas ? wrapText(t(`Notas: ${c.notas}`), font, 7.5, contentW - xs[2] + MARGIN - 8).slice(0, 3) : [];
      const alto = Math.max(...celdas.map((cel) => cel.lineas.length)) * 10 + notas.length * 9.5 + 8;
      if (y - alto < BOTTOM) {
        pie();
        hoja++;
        newPage();
        encabezadoTabla();
      }
      if (k % 2 === 1) page.drawRectangle({ x: MARGIN, y: y - alto, width: contentW, height: alto, color: FONDO_TABLA });
      celdas.forEach((cel, i) => {
        cel.lineas.forEach((linea, j) => {
          // En «Abrí a la salida de» la primera línea (el dispositivo) va en negritas.
          const negrita = cel.negrita || (i === 2 && j === 0 && !!c.donde);
          page.drawText(linea, { x: xs[i] + 4, y: y - 11 - j * 10, size: cel.tam || (i === 2 && j > 0 ? 7.5 : 8), font: negrita ? bold : font, color: cel.color || (i === 2 && j > 0 ? GRAY_TEXT : NAVY) });
        });
      });
      const altoCeldas = Math.max(...celdas.map((cel) => cel.lineas.length)) * 10;
      notas.forEach((linea, j) => {
        page.drawText(linea, { x: xs[2] + 4, y: y - 11 - altoCeldas - j * 9.5, size: 7.5, font, color: GRAY_TEXT });
      });
      y -= alto;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.4, color: GRAY_LINE });
    });
    y -= 8;
    const nota = '«Sugerido»: el corte que la app recomendaba en ese momento para partir a la mitad lo que quedaba. «Quedaban»: dispositivos donde todavía podía estar la falla después del corte.';
    for (const linea of wrapText(t(nota), font, 6.5, contentW)) {
      page.drawText(linea, { x: MARGIN, y, size: 6.5, font, color: GRAY_TEXT });
      y -= 8.5;
    }
    y -= 10;

    // ---- Fotos ----
    const fotos: { path: string; caption: string }[] = [];
    if (a.foto_path) fotos.push({ path: a.foto_path, caption: `Falla encontrada${a.encontrada ? ` · ${etiquetaDispositivo(a.encontrada)}` : ''}${a.causa ? ` · ${a.causa}` : ''}` });
    for (const c of a.cortes) {
      if (c.foto_path) fotos.push({ path: c.foto_path, caption: `Corte ${c.numero} · ${c.donde ? etiquetaDispositivo(c.donde) : ''} · falla del lado ${c.lado}${c.medicion ? ` · ${c.medicion}` : ''}` });
    }
    const items: ItemPdf[] = [];
    if (supabase) {
      for (const f of fotos) {
        try {
          const { data: blob, error: dlErr } = await supabase.storage.from('evidencias').download(f.path);
          if (dlErr || !blob) continue;
          items.push({ bytes: new Uint8Array(await blob.arrayBuffer()), caption: t(f.caption) });
        } catch {
          // si una foto falla, se omite y se sigue con las demás
        }
      }
    }
    if (items.length > 0) {
      espacio(40);
      page.drawText('EVIDENCIA FOTOGRÁFICA', { x: MARGIN, y, size: 8, font: bold, color: NAVY });
      y -= 12;
      await dibujarEvidencias({
        pdfDoc, fuentes: { font, bold, display }, x: MARGIN, ancho: contentW,
        pagina: () => page, y: () => y, fijarY: (v) => { y = v; },
        espacio,
        altoHoja: PAGE_H - MARGIN - BOTTOM,
      }, items);
    }
    pie();
  }

  // Anexo de evidencia: mismo encabezado que los formatos, con el resumen de
  // lo que trae, y las fotos en retícula hasta donde alcancen las hojas.
  async function drawAnexoEvidencias() {
    const BOTTOM = MARGIN + 24;
    let hoja = 1;
    const pie = () => {
      page.drawText(`Evidencia fotográfica · Anexo al reporte de servicio · Folio ${folio} · Hoja ${hoja}`, {
        x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT,
      });
    };
    newPage();
    const top = y;
    drawBadge(page, display, MARGIN, top, 34);
    drawWordmark(page, display, MARGIN + 44, top - 13, 12);
    const titulo = 'EVIDENCIA FOTOGRÁFICA';
    page.drawText(titulo, { x: PAGE_W - MARGIN - display.widthOfTextAtSize(titulo, 12.5), y: top - 10, size: 12.5, font: display, color: NAVY });
    const sub = `Anexo al reporte · Folio ${folio}`;
    page.drawText(sub, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(sub, 7.5), y: top - 23, size: 7.5, font, color: GRAY_TEXT });
    y = top - 48;
    page.drawText(report.empresa_cliente || 'Cliente sin especificar', { x: MARGIN, y, size: 15, font: display, color: NAVY, maxWidth: contentW });
    y -= 14;
    page.drawText(`Servicio del ${fechaDMA(report.fecha)}  ·  ${cuentaEvidencias}`, { x: MARGIN, y, size: 8.5, font, color: GRAY_TEXT, maxWidth: contentW });
    y -= 10;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
    y -= 14;

    await dibujarEvidencias({
      pdfDoc, fuentes: { font, bold, display }, x: MARGIN, ancho: contentW,
      pagina: () => page, y: () => y, fijarY: (v) => { y = v; },
      espacio: (alto) => {
        if (y - alto < BOTTOM) {
          pie();
          hoja++;
          newPage();
        }
      },
      altoHoja: PAGE_H - MARGIN - BOTTOM,
    }, itemsPdf);
    if (y - 12 > BOTTOM) notaFaltantes();
    pie();
  }

  async function drawAnexo(f: FormatoLlenado) {
    const BOTTOM = MARGIN + 24;
    let hoja = 1;
    function pie() {
      page.drawText(`Anexo al reporte de servicio · Folio ${folio} · ${f.titulo} · Hoja ${hoja}`, {
        x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT,
      });
    }
    function hojaNueva() {
      pie();
      hoja++;
      newPage();
    }
    function espacio(needed: number): boolean {
      if (y - needed < BOTTOM) {
        hojaNueva();
        return true;
      }
      return false;
    }

    newPage();
    // Encabezado del anexo. Con token, QR a la página de verificación (el
    // mismo de la etiqueta) en la esquina.
    const top = y;
    drawBadge(page, display, MARGIN, top, 34);
    drawWordmark(page, display, MARGIN + 44, top - 13, 12);
    const qrW = qrImg ? 40 : 0;
    const tituloX = PAGE_W - MARGIN - 250 - (qrImg ? qrW + 8 : 0);
    page.drawText('FORMATO DE MANTENIMIENTO PREVENTIVO', { x: tituloX, y: top - 10, size: 12.5, font: display, color: NAVY });
    page.drawText(`Anexo al reporte · Folio ${folio}`, { x: tituloX, y: top - 23, size: 7.5, font, color: GRAY_TEXT });
    if (qrImg) {
      page.drawImage(qrImg, { x: PAGE_W - MARGIN - qrW, y: top - qrW + 4, width: qrW, height: qrW });
      page.drawText('Verificar', { x: PAGE_W - MARGIN - qrW + 6, y: top - qrW - 4, size: 6, font, color: GRAY_TEXT });
    }
    y = top - 48;
    page.drawText(f.titulo, { x: MARGIN, y, size: 15, font: display, color: NAVY, maxWidth: contentW });
    y -= 14;
    page.drawText(`${report.empresa_cliente || '—'}  ·  Servicio del ${fechaDMA(report.fecha)}  ·  Visita ${ETIQUETA_FRECUENCIA[f.visita] || f.visita}`, {
      x: MARGIN, y, size: 8.5, font, color: GRAY_TEXT, maxWidth: contentW,
    });
    y -= 10;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
    y -= 12;

    // Datos generales del sistema (panel, equipo de prueba…), en dos columnas.
    const camposLlenos = (f.campos || []).filter((c) => (f.datos?.[c.key] || '').trim());
    if (camposLlenos.length > 0) {
      const colW = (contentW - 16 - 12) / 2;
      const celdas = camposLlenos.map((c) => ({ label: c.label.toUpperCase(), lines: wrapText(f.datos![c.key].trim(), font, 8.5, colW) }));
      const filas: (typeof celdas)[] = [];
      for (let k = 0; k < celdas.length; k += 2) filas.push(celdas.slice(k, k + 2));
      const altoFila = (fila: typeof celdas) => 9 + Math.max(...fila.map((c) => c.lines.length)) * 11 + 5;
      const h = 18 + 6 + filas.reduce((a, fila) => a + altoFila(fila), 0) + 2;
      boxBorder(MARGIN, y, contentW, h);
      boxTitle(MARGIN, contentW, y, 18, 'Datos del sistema');
      let dy = y - 18 - 6;
      filas.forEach((fila) => {
        fila.forEach((c, k) => {
          const cx = MARGIN + 8 + k * (colW + 12);
          page.drawText(c.label, { x: cx, y: dy - 7, size: 6.3, font: bold, color: GRAY_TEXT });
          c.lines.forEach((l, m) => page.drawText(l, { x: cx, y: dy - 18 - m * 11, size: 8.5, font, color: NAVY }));
        });
        dy -= altoFila(fila);
      });
      y -= h + 10;
    }

    // Normas de referencia + resumen
    const r = resumenFormato(f);
    const rd = f.dispositivos ? resumenDispositivos(f.dispositivos) : null;
    const normasLines = f.normas.flatMap((n) => wrapText(`${n.clave}: ${n.nombre}`, font, 8, contentW * 0.62 - 16));
    const nH = 18 + normasLines.length * 11 + 8;
    const resH = 18 + (rd ? 6 : 3) * 12 + 8;
    const boxH = Math.max(nH, resH);
    const nW = contentW * 0.62;
    const rX = MARGIN + nW + 10;
    const rW = contentW - nW - 10;
    boxBorder(MARGIN, y, nW, boxH);
    boxTitle(MARGIN, nW, y, 18, 'Normas de referencia');
    let ny = y - 18 - 11;
    normasLines.forEach((l) => {
      page.drawText(l, { x: MARGIN + 8, y: ny, size: 8, font, color: NAVY });
      ny -= 11;
    });
    boxBorder(rX, y, rW, boxH);
    boxTitle(rX, rW, y, 18, 'Resultado');
    const filasRes: [string, number, typeof VERDE][] = [
      ['Cumple', r.cumple, VERDE],
      ['No cumple', r.noCumple, ROJO],
      // Los puntos que no aplican a este cliente no salen en el PDF.
      ['Puntos revisados', r.total - r.na, NAVY],
      ...(rd
        ? ([
            ['Dispositivos probados', rd.pasa + rd.falla, NAVY],
            ['Dispositivos con falla', rd.falla, ROJO],
            ['Dispositivos sin probar', rd.noProbado, ROJO],
          ] as [string, number, typeof VERDE][])
        : []),
    ];
    let ry2 = y - 18 - 12;
    filasRes.forEach(([label, n, color]) => {
      page.drawText(label, { x: rX + 8, y: ry2, size: 8.5, font, color: NAVY });
      page.drawText(String(n), { x: rX + rW - 8 - bold.widthOfTextAtSize(String(n), 9), y: ry2, size: 9, font: bold, color: n === 0 ? GRAY_TEXT : color });
      ry2 -= 12;
    });
    y -= boxH + 16;

    if (f.areas) {
      const aL = wrapText(`Áreas revisadas: ${f.areas}`, font, 8.5, contentW);
      aL.forEach((l) => {
        page.drawText(l, { x: MARGIN, y, size: 8.5, font, color: NAVY });
        y -= 12;
      });
      y -= 4;
    }

    // Lista de cotejo
    const cols = [
      { label: '#', w: 0.05 },
      { label: 'COMPONENTE / ACTIVIDAD / CRITERIO', w: 0.6 },
      { label: 'FREC.', w: 0.1 },
      { label: 'MEDICIÓN', w: 0.12 },
      { label: 'RESULTADO', w: 0.13 },
    ];
    function encabezadoTabla() {
      const h = 16;
      page.drawRectangle({ x: MARGIN, y: y - h, width: contentW, height: h, color: NAVY });
      let cx = MARGIN;
      cols.forEach((c) => {
        page.drawText(c.label, { x: cx + 5, y: y - 11, size: 6.8, font: bold, color: WHITE });
        cx += contentW * c.w;
      });
      y -= h;
    }
    espacio(40);
    encabezadoTabla();
    const textW = contentW * cols[1].w - 10;
    const puntosQueAplican = f.puntos.filter((p) => p.resultado !== 'na');
    puntosQueAplican.forEach((p, i) => {
      const compL = wrapText(p.componente.toUpperCase(), bold, 7, textW);
      const actL = wrapText(p.actividad, font, 8, textW);
      const critL = wrapText(`Criterio: ${p.criterio}${p.ref ? ` (${p.ref})` : ''}`, font, 7, textW);
      const notaL = p.resultado === 'no_cumple' && p.nota ? wrapText(`Hallazgo: ${p.nota}`, bold, 7.5, textW) : [];
      const valL = wrapText(p.valor || '—', font, 8, contentW * cols[3].w - 10);
      const h = 6 + compL.length * 9 + actL.length * 10 + critL.length * 9 + notaL.length * 10 + 5;
      if (espacio(h)) encabezadoTabla();
      const rowTop = y;
      if (i % 2 === 1) page.drawRectangle({ x: MARGIN, y: rowTop - h, width: contentW, height: h, color: rgb(0.96, 0.97, 0.97) });
      let tx = MARGIN;
      page.drawText(String(i + 1), { x: tx + 5, y: rowTop - 13, size: 8, font: bold, color: NAVY });
      tx += contentW * cols[0].w;
      let ty = rowTop - 12;
      compL.forEach((l) => { page.drawText(l, { x: tx + 5, y: ty, size: 7, font: bold, color: TEAL_DARK }); ty -= 9; });
      ty -= 1;
      actL.forEach((l) => { page.drawText(l, { x: tx + 5, y: ty, size: 8, font, color: NAVY }); ty -= 10; });
      critL.forEach((l) => { page.drawText(l, { x: tx + 5, y: ty, size: 7, font, color: GRAY_TEXT }); ty -= 9; });
      notaL.forEach((l) => { page.drawText(l, { x: tx + 5, y: ty - 1, size: 7.5, font: bold, color: ROJO }); ty -= 10; });
      tx += contentW * cols[1].w;
      page.drawText(ETIQUETA_FRECUENCIA[p.frecuencia] || p.frecuencia, { x: tx + 5, y: rowTop - 13, size: 7.5, font, color: NAVY });
      tx += contentW * cols[2].w;
      let vy = rowTop - 13;
      valL.forEach((l) => { page.drawText(l, { x: tx + 5, y: vy, size: 8, font, color: NAVY }); vy -= 10; });
      tx += contentW * cols[3].w;
      const res = p.resultado ? ETIQUETA_RESULTADO[p.resultado] : 'Sin marcar';
      const color = p.resultado === 'cumple' ? VERDE : p.resultado === 'no_cumple' ? ROJO : GRAY_TEXT;
      const bw = bold.widthOfTextAtSize(res, 7.5) + 10;
      page.drawRectangle({ x: tx + 4, y: rowTop - 17, width: bw, height: 13, color, opacity: p.resultado ? 1 : 0.15 });
      page.drawText(res, { x: tx + 9, y: rowTop - 13, size: 7.5, font: bold, color: p.resultado ? WHITE : GRAY_TEXT });
      page.drawLine({ start: { x: MARGIN, y: rowTop - h }, end: { x: MARGIN + contentW, y: rowTop - h }, thickness: 0.4, color: GRAY_LINE });
      y = rowTop - h;
    });
    y -= 12;

    if (f.dispositivos && f.dispositivos.length > 0) drawDispositivos(f);

    // Recomendaciones
    if (f.recomendaciones) {
      const recL = wrapText(f.recomendaciones, font, 9, contentW - 16);
      const h = 18 + recL.length * 13 + 8;
      espacio(h + 6);
      boxBorder(MARGIN, y, contentW, h);
      boxTitle(MARGIN, contentW, y, 18, 'Acciones correctivas recomendadas');
      let ry = y - 18 - 11;
      recL.forEach((l) => { page.drawText(l, { x: MARGIN + 8, y: ry, size: 9, font, color: NAVY }); ry -= 13; });
      y -= h + 10;
    }

    // Nota de alcance y firmas
    const notaL = wrapText(
      `${f.nota} Este formato registra la inspección y pruebas realizadas en la fecha indicada; no constituye un dictamen ni una certificación de cumplimiento normativo.`,
      font, 7, contentW,
    );
    const firmasH = 14 + 10 + 60 + 8;
    espacio(notaL.length * 9 + 8 + firmasH);
    notaL.forEach((l) => { page.drawText(l, { x: MARGIN, y, size: 7, font, color: GRAY_TEXT }); y -= 9; });
    y -= 14;
    await drawSignature(MARGIN, 'Responsable técnico', data.firmaIngNombre, data.firmaIngData);
    await drawFirmaCliente(MARGIN + sigW + 16, 'Cliente / responsable del sitio');
    y -= 18 + 60;
    pie();

    // Resumen por tipo y registro de pruebas por dispositivo (NFPA 72 14.6).
    function drawDispositivos(fm: FormatoLlenado) {
      const lista = fm.dispositivos || [];
      function tituloSeccion(t: string) {
        page.drawText(t, { x: MARGIN, y: y - 10, size: 10, font: display, color: NAVY });
        y -= 16;
      }

      // --- Resumen por tipo
      const porTipo = resumenPorTipo(lista);
      const tot = resumenDispositivos(lista);
      const colsR = [
        { label: 'TIPO DE DISPOSITIVO', w: 0.4 },
        { label: 'TOTAL', w: 0.12 },
        { label: 'PASAN', w: 0.12 },
        { label: 'FALLAN', w: 0.12 },
        { label: 'SIN PROBAR', w: 0.12 },
        { label: '% PROBADO', w: 0.12 },
      ];
      espacio(16 + 16 + (porTipo.length + 1) * 14 + 10);
      tituloSeccion('Resumen de pruebas por tipo de dispositivo');
      const encR = () => {
        page.drawRectangle({ x: MARGIN, y: y - 16, width: contentW, height: 16, color: NAVY });
        let cx = MARGIN;
        colsR.forEach((c) => { page.drawText(c.label, { x: cx + 5, y: y - 11, size: 6.8, font: bold, color: WHITE }); cx += contentW * c.w; });
        y -= 16;
      };
      encR();
      const filaR = (label: string, x: { total: number; pasa: number; falla: number; noProbado: number }, negrita: boolean, k: number) => {
        const h = 14;
        if (k % 2 === 1) page.drawRectangle({ x: MARGIN, y: y - h, width: contentW, height: h, color: rgb(0.96, 0.97, 0.97) });
        const pct = x.total ? Math.round(((x.pasa + x.falla) / x.total) * 100) : 0;
        const vals = [label, String(x.total), String(x.pasa), String(x.falla), String(x.noProbado), `${pct}%`];
        let cx = MARGIN;
        vals.forEach((v, m) => {
          const color = m === 3 && x.falla ? ROJO : m === 4 && x.noProbado ? ROJO : m === 2 ? VERDE : NAVY;
          page.drawText(v, { x: cx + 5, y: y - 10, size: 8, font: negrita || (m > 0 && m < 5 && v !== '0') ? bold : font, color, maxWidth: contentW * colsR[m].w - 8 });
          cx += contentW * colsR[m].w;
        });
        page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + contentW, y: y - h }, thickness: 0.4, color: GRAY_LINE });
        y -= h;
      };
      porTipo.forEach((x, k) => filaR(x.tipo.label, x, false, k));
      filaR('TOTAL', tot, true, porTipo.length);
      y -= 14;

      // --- Registro por dispositivo
      const cols = [
        { label: '#', w: 0.05 },
        { label: 'TIPO', w: 0.15 },
        { label: 'DIRECCIÓN', w: 0.1 },
        { label: 'UBICACIÓN', w: 0.24 },
        { label: 'MÉTODO DE PRUEBA', w: 0.25 },
        { label: 'MEDICIÓN', w: 0.09 },
        { label: 'RESULTADO', w: 0.12 },
      ];
      const enc = () => {
        page.drawRectangle({ x: MARGIN, y: y - 16, width: contentW, height: 16, color: NAVY });
        let cx = MARGIN;
        cols.forEach((c) => { page.drawText(c.label, { x: cx + 4, y: y - 11, size: 6.5, font: bold, color: WHITE }); cx += contentW * c.w; });
        y -= 16;
      };
      espacio(16 + 16 + 30);
      tituloSeccion('Registro de pruebas por dispositivo');
      enc();
      const w = (k: number) => contentW * cols[k].w - 8;
      lista.forEach((d, i) => {
        const t = tipoDispositivo(d.tipo);
        const celdas = [
          [String(i + 1)],
          wrapText(t?.label || d.tipo, font, 7.2, w(1)),
          wrapText(d.direccion || '—', bold, 7.5, w(2)),
          wrapText(d.ubicacion || '—', font, 7.5, w(3)),
          wrapText(d.metodo || '—', font, 6.8, w(4)),
          wrapText(d.valor || '—', font, 7.2, w(5)),
        ];
        const obs = d.resultado && d.resultado !== 'pasa' && d.nota
          ? wrapText(`${d.resultado === 'falla' ? 'Falla' : 'Sin probar'}: ${d.nota}`, bold, 7, contentW - contentW * cols[0].w - 8)
          : [];
        const h = 6 + Math.max(...celdas.map((c) => c.length)) * 9 + obs.length * 9 + 5;
        if (espacio(h)) enc();
        const top = y;
        if (i % 2 === 1) page.drawRectangle({ x: MARGIN, y: top - h, width: contentW, height: h, color: rgb(0.96, 0.97, 0.97) });
        let cx = MARGIN;
        celdas.forEach((lines, k) => {
          const size = k === 4 ? 6.8 : k === 1 || k === 5 ? 7.2 : 7.5;
          const fnt = k === 0 || k === 2 ? bold : font;
          lines.forEach((l, m) => page.drawText(l, { x: cx + 4, y: top - 11 - m * 9, size, font: fnt, color: k === 4 ? GRAY_TEXT : NAVY }));
          cx += contentW * cols[k].w;
        });
        const res = d.resultado ? ETIQUETA_RESULTADO_DISP[d.resultado] : 'Sin marcar';
        const color = d.resultado === 'pasa' ? VERDE : d.resultado ? ROJO : GRAY_TEXT;
        const bw = bold.widthOfTextAtSize(res, 7) + 10;
        page.drawRectangle({ x: cx + 3, y: top - 15, width: bw, height: 12, color, opacity: d.resultado === 'no_probado' ? 0.75 : d.resultado ? 1 : 0.15 });
        page.drawText(res, { x: cx + 8, y: top - 11.5, size: 7, font: bold, color: d.resultado ? WHITE : GRAY_TEXT });
        const obsY = top - 6 - Math.max(...celdas.map((c) => c.length)) * 9 - 5;
        obs.forEach((l, m) => page.drawText(l, { x: MARGIN + contentW * cols[0].w + 4, y: obsY - m * 9, size: 7, font: bold, color: ROJO }));
        page.drawLine({ start: { x: MARGIN, y: top - h }, end: { x: MARGIN + contentW, y: top - h }, thickness: 0.4, color: GRAY_LINE });
        y = top - h;
      });
      y -= 12;
    }
  }

  // ================= CONSTANCIA DE FIRMA A DISTANCIA =================
  // Solo cuando el cliente firmó por enlace después de que existió la
  // constancia (los reportes firmados antes no tienen huella).
  if (data.firmaClienteData && data.firmaRemota?.huella) {
    await drawConstanciaFirma();
  }

  // Hoja con los datos que se registraron al firmar (quién, cuándo, desde
  // dónde) y si el reporte sigue igual que cuando se firmó.
  async function drawConstanciaFirma() {
    const fr = data.firmaRemota;
    const verificacion = await verificarFirma();

    newPage();
    page.drawText('Constancia de firma a distancia', { x: MARGIN, y: y - 14, size: 16, font: display, color: NAVY });
    page.drawText(`Anexo al reporte de servicio · Folio ${folio} · ${report.empresa_cliente || ''}`, { x: MARGIN, y: y - 28, size: 8, font, color: GRAY_TEXT, maxWidth: contentW });
    y -= 40;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 1.5, color: NAVY });
    y -= 16;

    const explicacion = `El cliente firmó este reporte desde un enlace personal que ${MARCA.nombre} le envió. Al firmar quedaron registrados los datos de abajo. La huella digital se calcula con lo que el cliente vio antes de firmar (cliente, folio, fecha, trabajo realizado, equipos, formatos y observaciones), su nombre, su firma y la hora exacta: si cualquiera de esos datos cambia después, la huella ya no coincide.`;
    for (const linea of wrapText(explicacion, font, 9, contentW)) {
      page.drawText(linea, { x: MARGIN, y, size: 9, font, color: NAVY });
      y -= 12;
    }
    y -= 10;

    // Resultado de la comprobación, en un recuadro de color.
    let colorCaja = GRAY_TEXT;
    let textoCaja = 'No se pudo comprobar la huella al generar este PDF. Vuelve a descargarlo más tarde.';
    if (verificacion === true) {
      colorCaja = VERDE;
      textoCaja = 'Verificado: el reporte y la firma están exactamente como el cliente los firmó.';
    } else if (verificacion === false) {
      colorCaja = ROJO;
      textoCaja = 'Atención: el reporte o la firma cambiaron después de que el cliente firmó. Este contenido no es el que se firmó.';
    }
    const lineasCaja = wrapText(textoCaja, bold, 9.5, contentW - 20);
    const altoCaja = 14 + lineasCaja.length * 13;
    page.drawRectangle({ x: MARGIN, y: y - altoCaja, width: contentW, height: altoCaja, color: colorCaja, opacity: 0.12, borderColor: colorCaja, borderWidth: 1 });
    lineasCaja.forEach((linea, i) => {
      page.drawText(linea, { x: MARGIN + 10, y: y - 16 - i * 13, size: 9.5, font: bold, color: colorCaja });
    });
    y -= altoCaja + 18;

    // Datos registrados, uno por renglón.
    const huella = String(fr.huella);
    const filas: [string, string[]][] = [
      ['Firmó', [data.firmaClienteNombre || '—']],
      ['Fecha y hora', [fr.firmadoEn ? `${fechaHoraEnMexico(fr.firmadoEn)} (hora del centro de México)` : '—']],
      ['Dirección IP', [fr.ip || '—']],
      ['Dispositivo', [dispositivoCorto(fr.dispositivo)]],
      ['Enlace enviado', [fr.creadoEn ? fechaHoraEnMexico(fr.creadoEn) : '—']],
      ['Enlace válido hasta', [fr.venceEn ? fechaHoraEnMexico(fr.venceEn) : '—']],
      ['Huella digital (SHA-256)', [huella.slice(0, 32), huella.slice(32)]],
    ];
    const anchoEtiqueta = 140;
    for (const [etiqueta, valores] of filas) {
      const alto = 8 + valores.length * 12;
      page.drawText(etiqueta.toUpperCase(), { x: MARGIN, y: y - 11, size: 7, font: bold, color: GRAY_TEXT });
      valores.forEach((valor, i) => {
        page.drawText(valor, { x: MARGIN + anchoEtiqueta, y: y - 11 - i * 12, size: 9.5, font: etiqueta === 'Firmó' ? bold : font, color: NAVY, maxWidth: contentW - anchoEtiqueta });
      });
      y -= alto;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.4, color: GRAY_LINE });
      y -= 4;
    }

    // El navegador tal como lo reportó, en letra chica, por si hay que revisarlo.
    const navegadorCompleto = String(fr.dispositivo || '');
    const parentesis = navegadorCompleto.indexOf(' (');
    if (parentesis !== -1) {
      y -= 4;
      const detalle = `Navegador reportado: ${navegadorCompleto.slice(parentesis + 2, -1)}`;
      for (const linea of wrapText(detalle, font, 6.5, contentW).slice(0, 3)) {
        page.drawText(linea, { x: MARGIN, y, size: 6.5, font, color: GRAY_TEXT });
        y -= 8;
      }
    }
    y -= 14;

    // La firma tal como quedó guardada.
    page.drawText('FIRMA REGISTRADA', { x: MARGIN, y, size: 7, font: bold, color: GRAY_TEXT });
    y -= 6;
    const anchoFirma = 220;
    const altoFirma = 80;
    boxBorder(MARGIN, y, anchoFirma, altoFirma);
    try {
      const bytes = Uint8Array.from(Buffer.from(String(data.firmaClienteData).split(',')[1], 'base64'));
      const img = await pdfDoc.embedPng(bytes);
      const escala = Math.min((anchoFirma - 10) / img.width, (altoFirma - 10) / img.height);
      const w = img.width * escala;
      const h = img.height * escala;
      page.drawImage(img, { x: MARGIN + (anchoFirma - w) / 2, y: y - altoFirma + (altoFirma - h) / 2, width: w, height: h });
    } catch {
      // si la imagen falla, queda el recuadro vacío; los datos de arriba siguen
    }
    y -= altoFirma + 20;

    const aclaracion = `Esta constancia es un registro técnico de cómo y cuándo se firmó. No sustituye a la firma electrónica avanzada (e.firma del SAT). Para cualquier duda sobre este documento comunícate con ${MARCA.nombre} al ${MARCA.telefonos}.`;
    for (const linea of wrapText(aclaracion, font, 7.5, contentW)) {
      page.drawText(linea, { x: MARGIN, y, size: 7.5, font, color: GRAY_TEXT });
      y -= 10;
    }

    page.drawText(`Generado el ${new Date().toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })} · ${MARCA.nombre} · Folio ${folio} · Constancia de firma`, {
      x: MARGIN, y: MARGIN / 2, size: 6.5, font, color: GRAY_TEXT,
    });
  }

  // true = la huella coincide, false = cambió, null = no se pudo revisar
  // (sin conexión a la base o el reporte no tiene constancia).
  async function verificarFirma(): Promise<boolean | null> {
    if (!supabase) return null;
    try {
      const { data: resultado, error } = await supabase.rpc('firma_remota_verificar', { p_report_id: report.id });
      if (error) {
        console.error('[reporte-pdf] firma_remota_verificar:', error.message);
        return null;
      }
      if (!resultado) return null;
      return resultado.coincide === true;
    } catch (err: any) {
      console.error('[reporte-pdf] No se pudo verificar la firma:', err?.message);
      return null;
    }
  }

  return pdfDoc.save();
}
