/**
 * ============================================================================
 * Authentication Components - Username/Email Login UI
 * ============================================================================
 * 
 * These components handle user authentication flow.
 * CRITICAL FOR DATA ISOLATION:
 * - Login validates credentials with Supabase Auth
 * - Creates secure session with unique user ID
 * - Session must be validated before accessing any data
 */

import React, { useState } from 'react';
import { useSession } from '../contexts/SessionContext';
import { LogIn, AlertCircle, Loader2, ChefHat } from 'lucide-react';

interface AuthPageProps {
  onAuthSuccess: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({ onAuthSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  
  const { login } = useSession();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLocalError(null);

    try {
      await login(username, password);

      // Success - navigate to main app
      onAuthSuccess();
    } catch (err: any) {
      setLocalError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="bg-white rounded-3xl p-10 shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-center mb-8">
            <div className="bg-indigo-100 w-16 h-16 rounded-3xl flex items-center justify-center text-indigo-600">
              <ChefHat size={40} />
            </div>
          </div>

          <h1 className="text-3xl font-black text-center mb-2">Sensory Lab</h1>
          <p className="text-center text-slate-600 mb-8">
            Access your sensory testing panel
          </p>

          {/* Error Message */}
          {localError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex gap-3">
              <AlertCircle className="text-red-600 flex-shrink-0" size={20} />
              <p className="text-red-700 text-sm">{localError}</p>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4 mb-6">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Username o email Panel Leader
              </label>
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="nome.cognome"
                required
                disabled={loading}
                autoCapitalize="none"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:opacity-50"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-2">
                Password
              </label>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                required
                disabled={loading}
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={loading || !username || !password}
              className="w-full py-3 bg-indigo-600 text-white font-semibold rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition"
            >
              {loading ? (
                <>
                  <Loader2 size={20} className="animate-spin" />
                  Signing in...
                </>
              ) : (
                <>
                  <LogIn size={20} />
                  Sign In
                </>
              )}
            </button>
          </form>

          <div className="mt-8 p-4 bg-indigo-50 rounded-lg">
            <p className="text-xs text-indigo-700 leading-relaxed">
              Gli account dei panelisti vengono creati dal Panel Leader. Accedi con il tuo username e la password che ti è stata consegnata.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default AuthPage;
