/**
 * ============================================================================
 * Session Context Provider - React-level session management
 * ============================================================================
 * 
 * This context manages authentication state throughout the application.
 * CRITICAL FOR DATA ISOLATION:
 * - Provides user ID to all child components via context
 * - Ensures all data fetches include user ID in queries
 * - Prevents access to protected routes without authentication
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { AuthUser, Session, SessionContextType, UserRole } from '../types';
import {
  fetchUserRole,
  loginUser,
  logoutUser,
  supabase,
  toAppSession,
  toAuthUser
} from '../services/authService';

// Create context with undefined default
const SessionContext = createContext<SessionContextType | undefined>(undefined);

interface SessionProviderProps {
  children: React.ReactNode;
}

/**
 * SessionProvider component - Wraps entire app
 * CRITICAL: Must be at root level to provide session to all components
 */
export const SessionProvider: React.FC<SessionProviderProps> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<UserRole | null>(null);
  const [roleLoading, setRoleLoading] = useState(true);
  const [initializing, setInitializing] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Supabase owns persistence and refresh; mirror its auth state into React.
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, authSession) => {
      setSession(authSession ? toAppSession(authSession) : null);
      setUser(authSession ? toAuthUser(authSession.user) : null);
      setInitializing(false);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let active = true;
    if (!user?.id) {
      setRole(null);
      setRoleLoading(false);
      setError(null);
      return () => { active = false; };
    }

    setRole(null);
    setRoleLoading(true);
    void fetchUserRole(user.id)
      .then(nextRole => {
        if (active) {
          setRole(nextRole);
          setError(null);
        }
      })
      .catch(err => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Impossibile caricare il ruolo utente.');
          console.error('Profile role loading error:', err);
        }
      })
      .finally(() => {
        if (active) setRoleLoading(false);
      });

    return () => { active = false; };
  }, [user?.id]);

  // Login handler
  const handleLogin = useCallback(async (usernameOrEmail: string, password: string) => {
    try {
      setError(null);
      setLoading(true);

      // Login and get session
      const result = await loginUser(usernameOrEmail, password);
      setSession(result.session);
      setUser(result.user);
    } catch (err: any) {
      const errorMessage = err.message || 'Login failed';
      setError(errorMessage);
      console.error('Login error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  // Logout handler
  const handleLogout = useCallback(async () => {
    try {
      setError(null);
      setLoading(true);

      // Sign out from Supabase
      await logoutUser();

    } catch (err: any) {
      const errorMessage = err.message || 'Logout failed';
      setError(errorMessage);
      console.error('Logout error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  // Check if authenticated
  const isAuthenticated = useCallback((): boolean => {
    return user !== null;
  }, [user]);

  const value: SessionContextType = {
    user,
    session,
    role,
    roleLoading,
    initializing,
    loading,
    error,
    login: handleLogin,
    logout: handleLogout,
    isAuthenticated
  };

  return (
    <SessionContext.Provider value={value}>
      {children}
    </SessionContext.Provider>
  );
};

/**
 * Hook to access session context
 * CRITICAL: Must be called from component inside SessionProvider
 */
export const useSession = (): SessionContextType => {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error('useSession must be used inside SessionProvider');
  }
  return context;
};

/**
 * Hook to get current user
 */
export const useUser = (): AuthUser | null => {
  const { user } = useSession();
  return user;
};

/**
 * Hook to get current user ID
 * CRITICAL: This ID must be included in all data queries for isolation
 */
export const useUserId = (): string | null => {
  const { user } = useSession();
  return user?.id || null;
};

/**
 * Hook to check if user is authenticated
 */
export const useIsAuthenticated = (): boolean => {
  const { isAuthenticated } = useSession();
  return isAuthenticated();
};
