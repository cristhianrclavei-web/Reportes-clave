import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createAdminClient, hayClienteAdmin } from '@/lib/supabaseAdmin';
import { generateReportPdf } from '@/lib/generateReportPdf';

export const dynamic = 'force-dynamic';

// El PDF del reporte para el cliente que tiene el enlace de firma, sin
// sesión: antes de firmar para leerlo completo y después para guardar su
// copia firmada (con la hoja «Constancia de firma»). El token decide: si
// firma_remota_info() no lo reconoce o el enlace venció sin firmar, no hay
// PDF. El reporte se lee con la llave del servidor, solo el de ese token.
export async function GET(_request: NextRequest, props: { params: Promise<{ token: string }> }) {
  const { token } = await props.params;
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { data: info, error: errorInfo } = await anon.rpc('firma_remota_info', { p_token: token });
  if (errorInfo) console.error('firma_remota_info:', errorInfo.message);
  const estado = (info as { estado?: string } | null)?.estado;
  if (errorInfo || !info || (estado !== 'pendiente' && estado !== 'firmado')) {
    return NextResponse.json({ error: 'Enlace no válido o vencido.' }, { status: 404 });
  }
  if (!hayClienteAdmin()) {
    console.error('firmar-pdf: falta SUPABASE_SECRET_KEY en el servidor');
    return NextResponse.json({ error: 'No se pudo preparar el PDF. Avisa a quien te mandó el enlace.' }, { status: 500 });
  }

  const admin = createAdminClient();
  const { data: report, error } = await admin
    .from('reports')
    .select('id, created_at, empresa_cliente, fecha, tipo_servicio, sub_tipo_servicio, data, created_by, profiles!reports_created_by_profiles_fkey(full_name)')
    .filter('data->firmaRemota->>token', 'eq', token.toLowerCase())
    .limit(1)
    .maybeSingle();
  if (error || !report) {
    if (error) console.error('firmar-pdf: leer reporte:', error.message);
    return NextResponse.json({ error: 'No se encontró el reporte de este enlace.' }, { status: 404 });
  }

  let pdf: Uint8Array;
  try {
    pdf = await generateReportPdf(report as any, admin);
  } catch (err: any) {
    console.error('[firmar-pdf] Error generando PDF:', err?.message);
    return NextResponse.json({ error: 'No se pudo generar el PDF. Intenta de nuevo en un momento.' }, { status: 500 });
  }

  const cliente = (report.empresa_cliente || 'cliente').replace(/[^a-z0-9]+/gi, '-');
  // Nombre distinto ya firmado: si el teléfono guardó antes el PDF sin firma,
  // no abre ese archivo viejo en lugar de la copia firmada.
  const prefijo = estado === 'firmado' ? 'reporte-firmado' : 'reporte-sin-firmar';
  return new NextResponse(new Uint8Array(pdf), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${prefijo}-${report.fecha}-${cliente}.pdf"`,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
