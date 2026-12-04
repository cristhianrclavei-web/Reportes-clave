import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient, hayClienteAdmin } from '@/lib/supabaseAdmin';
import { nombreParaComparar } from '@/lib/nombrePersona';

// Quién puede salir en «Atentamente» del PDF: las personas que aprueban
// cotizaciones (permiso can_approve_cotizacion), no quien la captura.
export type FirmanteSugerido = { nombre: string; correo: string };

// Solo en el servidor: el correo de cada cuenta vive en auth y la sesión
// normal no lo puede leer. Si la persona ya firmó cotizaciones con otro
// correo (p. ej. el de la empresa), se usa el último que escribió.
export async function cargarFirmantesCotizacion(supabase: SupabaseClient): Promise<FirmanteSugerido[]> {
  const { data: perfiles, error } = await supabase
    .from('profiles')
    .select('id, full_name')
    .eq('can_approve_cotizacion', true)
    .neq('activo', false)
    .order('full_name');
  if (error || !perfiles) return [];

  const correoDeCuenta = new Map<string, string>();
  if (hayClienteAdmin()) {
    const { data } = await createAdminClient().auth.admin.listUsers({ perPage: 1000 });
    for (const u of data?.users || []) correoDeCuenta.set(u.id, u.email || '');
  }

  const { data: usadas } = await supabase
    .from('cotizaciones')
    .select('firmante_nombre, firmante_correo')
    .not('firmante_correo', 'is', null)
    .order('created_at', { ascending: false })
    .limit(300);
  const ultimoCorreoPorNombre = new Map<string, string>();
  for (const c of usadas || []) {
    const nombre = (c.firmante_nombre || '').trim().toLowerCase();
    if (nombre && !ultimoCorreoPorNombre.has(nombre)) ultimoCorreoPorNombre.set(nombre, c.firmante_correo);
  }

  return perfiles
    .filter((p) => (p.full_name || '').trim())
    .map((p) => {
      const nombre = p.full_name.trim();
      const correo = ultimoCorreoPorNombre.get(nombre.toLowerCase()) || correoDeCuenta.get(p.id) || '';
      return { nombre, correo };
    });
}

// El puesto (de su perfil) de quien firma «Atentamente» en la cotización.
// Se busca por nombre porque la cotización guarda el nombre escrito, que
// puede venir con o sin título («Clara Zepeda», «Lic. Ma. Clara Zepeda»).
// null si no se encuentra; el PDF sale igual, sin puesto.
export async function puestoDelFirmante(supabase: SupabaseClient, firmanteNombre: string | null | undefined): Promise<string | null> {
  const buscado = nombreParaComparar(firmanteNombre);
  if (!buscado) return null;
  const { data, error } = await supabase
    .from('profiles')
    .select('full_name, puesto')
    .not('puesto', 'is', null);
  if (error) {
    console.error('[cotizacion-pdf] No se pudo leer el puesto del firmante:', error.message);
    return null;
  }
  const perfil = (data || []).find((p) => nombreParaComparar(p.full_name) === buscado);
  return perfil?.puesto?.trim() || null;
}
