export type DataSource = 'local' | 'cloud'

export const env = {
  dataSource: ((import.meta.env.VITE_DATA_SOURCE as string | undefined) === 'cloud' ? 'cloud' : 'local') as DataSource,
  apiBase: ((import.meta.env.VITE_API_BASE as string | undefined) ?? '').replace(/\/$/, ''),
  supabaseUrl: (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '',
  /** Clave pública (publishable/anon). Las claves secretas NUNCA van en el frontend. */
  supabaseKey: (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined) ?? '',
}
