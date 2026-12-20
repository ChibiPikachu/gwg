import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn('Supabase URL or Anon Key is missing. Real-time database features will be disabled. Please set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your settings.');
}

export const supabase = isSupabaseConfigured 
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        lock: async <R>(_name: string, _acquireTimeout: number, fn: () => Promise<R>): Promise<R> => {
          return await fn();
        },
      }
    })
  : null as any;

export const isUuid = (val: string): boolean => {
  if (!val || typeof val !== 'string') return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
};

export const buildProfileOrFilter = (key: string): string => {
  if (!key) return 'steamid.eq.none';
  const cleanKey = String(key).trim();
  const cleanDiscordId = cleanKey.startsWith('discord_') ? cleanKey.replace('discord_', '') : cleanKey;
  const prefixedDiscordId = `discord_${cleanDiscordId}`;
  if (isUuid(cleanKey)) {
    return `id.eq.${cleanKey},steamid.eq.${cleanKey},discord_id.eq.${cleanKey},discord_id.eq.${cleanDiscordId}`;
  }
  return `steamid.eq.${cleanKey},steamid.eq.${prefixedDiscordId},discord_id.eq.${cleanKey},discord_id.eq.${cleanDiscordId}`;
};

export async function fetchAllRows<T = any>(
  buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize: number = 1000
): Promise<{ data: T[]; error: any }> {
  const allRows: T[] = [];
  let from = 0;
  while (true) {
    const to = from + pageSize - 1;
    const { data, error } = await buildQuery(from, to);
    if (error) return { data: allRows, error };
    if (!data || data.length === 0) break;
    allRows.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }
  return { data: allRows, error: null };
}

