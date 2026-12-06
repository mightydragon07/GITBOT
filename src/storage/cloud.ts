import type { SupabaseClient } from '@supabase/supabase-js';
import { migrate } from '../migrate';
import type { Database } from '../types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const TABLE = 'veritas_documents';

/** Cloud sync is only offered when the deployment has Supabase keys configured. */
export const cloudConfigured = Boolean(URL && KEY);

let clientPromise: Promise<SupabaseClient> | null = null;

/** Loads the Supabase SDK on demand so local-only deployments never download it. */
function client(): Promise<SupabaseClient> {
  if (!cloudConfigured) return Promise.reject(new Error('Cloud sync is not configured.'));
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL!, KEY!, { auth: { persistSession: true, detectSessionInUrl: true } }),
  );
  return clientPromise;
}

export interface CloudUser {
  id: string;
  email: string;
}

export async function currentUser(): Promise<CloudUser | null> {
  if (!cloudConfigured) return null;
  const sb = await client();
  const { data } = await sb.auth.getSession();
  const user = data.session?.user;
  return user ? { id: user.id, email: user.email ?? '' } : null;
}

export async function onAuthChange(cb: (user: CloudUser | null) => void): Promise<void> {
  if (!cloudConfigured) return;
  const sb = await client();
  sb.auth.onAuthStateChange((_event, session) => {
    const user = session?.user;
    cb(user ? { id: user.id, email: user.email ?? '' } : null);
  });
}

export async function sendMagicLink(email: string): Promise<void> {
  const sb = await client();
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
  if (error) throw error;
}

export async function signOut(): Promise<void> {
  const sb = await client();
  const { error } = await sb.auth.signOut();
  if (error) throw error;
}

export async function pull(): Promise<Database | null> {
  const sb = await client();
  const { data, error } = await sb.from(TABLE).select('data').maybeSingle();
  if (error) throw error;
  return data ? migrate(data.data) : null;
}

export async function push(db: Database): Promise<void> {
  const sb = await client();
  const user = await currentUser();
  if (!user) throw new Error('Not signed in.');
  const { error } = await sb.from(TABLE).upsert({ user_id: user.id, data: db, updated_at: db.updatedAt });
  if (error) throw error;
}
