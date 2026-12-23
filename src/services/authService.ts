/**
 * ============================================================================
 * Authentication Service - Core Session Management
 * ============================================================================
 * 
 * This service handles all authentication operations and session management.
 * CRITICAL FOR DATA ISOLATION:
 * - All Supabase calls include user context validation
 * - Supabase Auth owns session persistence, validation, and refresh
 * - User ID is extracted from authenticated session and used for all data queries
 */

import { createClient } from '@supabase/supabase-js';
import type { AuthSession as SupabaseSession, AuthUser as SupabaseUser } from '@supabase/supabase-js';
import type { Session, AuthUser, UserRole } from '../types';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('ERROR: Supabase environment variables are missing!');
}

// ============================================================================
// Supabase Client - Foundation for secure, user-scoped queries
// ============================================================================
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const toAppSession = (session: SupabaseSession): Session => ({
  userId: session.user.id,
  email: session.user.email || '',
  token: session.access_token,
  expiresAt: (session.expires_at ?? Math.floor(Date.now() / 1000 + session.expires_in)) * 1000
});

export const toAuthUser = (user: SupabaseUser): AuthUser => ({
  id: user.id,
  email: user.email || '',
  created_at: user.created_at || new Date().toISOString(),
  last_sign_in_at: user.last_sign_in_at,
  displayName: typeof user.user_metadata?.display_name === 'string'
    ? user.user_metadata.display_name
    : undefined
});

interface AuthenticationResult {
  session: Session;
  user: AuthUser;
}

// ============================================================================
// Authentication Functions - Login
// ============================================================================

/**
 * Login by panelist username or organizer email.
 * CRITICAL DATA ISOLATION:
 * - Validates credentials against Supabase Auth
 * - Returns secure session with user ID for all subsequent queries
 */
export const loginUser = async (usernameOrEmail: string, password: string): Promise<AuthenticationResult> => {
  try {
    const login = usernameOrEmail.trim();
    const email = login.includes('@')
      ? login
      : `${login.toLowerCase()}@panelist.sensory-lab.example.com`;
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password
    });

    if (error) throw error;
    if (!data.user || !data.session) {
      throw new Error('Login failed: Invalid response from server');
    }

    return {
      session: toAppSession(data.session),
      user: toAuthUser(data.user)
    };
  } catch (error) {
    console.error('Login error:', error);
    throw error;
  }
};

/**
 * Logout user and let Supabase clear its persisted auth session
 */
export const logoutUser = async (): Promise<void> => {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
};

/**
 * Get current authenticated user
 * CRITICAL: Validates session is still valid
 * Returns user object with ID that must be used for all data queries
 */
export const getCurrentUser = async (): Promise<AuthUser | null> => {
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error) throw error;
  return user ? toAuthUser(user) : null;
};

/**
 * Get current session from Supabase Auth
 */
export const getCurrentSession = async (): Promise<Session | null> => {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) throw error;
  return session ? toAppSession(session) : null;
};

export const fetchUserRole = async (userId: string): Promise<UserRole> => {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('role')
    .eq('id', userId)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      throw new Error('Profilo utente non trovato o non visibile in user_profiles. Verifica che esista una riga per questo account e che SELECT/RLS permetta la lettura del proprio profilo.');
    }
    if (error.code === '42501' || error.code === '401') {
      throw new Error(`Supabase ha negato la lettura del ruolo (${error.code}). Verifica il grant SELECT e la policy RLS su user_profiles.`);
    }
    throw new Error(`Lettura del ruolo fallita su Supabase (${error.code}): ${error.message}`);
  }
  if (!data || (data.role !== 'panelist' && data.role !== 'organizer')) {
    const roleHint = data?.role === 'judge'
      ? ' Il database usa ancora il ruolo judge: applica la migrazione panelist_assignments.'
      : '';
    throw new Error(`Ruolo utente non valido.${roleHint} Contatta il Panel Leader.`);
  }
  return data.role;
};

/**
 * Refresh auth session if needed
 * CRITICAL: Handles token refresh to maintain session validity
 */
export const refreshAuthSession = async (): Promise<Session | null> => {
  const { data, error } = await supabase.auth.refreshSession();
  if (error) throw error;
  return data.session ? toAppSession(data.session) : null;
};
