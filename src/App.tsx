import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { SensoryTest, JudgeResult, ViewState } from './types';
import { SessionProvider, useUserId, useSession } from './contexts/SessionContext';
import { AdminDashboard } from './components/AdminDashboard';
import { TestRunner } from './components/TestRunner';
import { AuthPage } from './components/AuthPage';
import { ChefHat, RefreshCw } from 'lucide-react';
import './styles/slider.css';
import {
  fetchUserTests,
  createUserTest,
  updateUserTest,
  deleteUserTest,
  fetchTestResults,
  submitTestResult,
  startTestAssignment,
  createTestInvite,
  redeemTestInvite,
  assignTestToUsername,
  deleteTestResults,
  fetchPanelists,
  fetchPanelistDisplayName,
  createPanelistAccounts,
  resetPanelistPassword,
  revokeTestAssignment,
  deletePanelistAccount
} from './services/isolatedDataService';

const App: React.FC = () => {
  return (
    <SessionProvider>
      <AppContent />
    </SessionProvider>
  );
};

const AppContent: React.FC = () => {
  const userId = useUserId();
  const { isAuthenticated, initializing: authInitializing, role, roleLoading, error: authError, logout } = useSession();
  const [view, setView] = useState<ViewState>('HOME');
  const [panelistName, setPanelistName] = useState('');
  const [panelistNameLoading, setPanelistNameLoading] = useState(false);
  const [panelistNameError, setPanelistNameError] = useState<string | null>(null);
  const [activeTestId, setActiveTestId] = useState('');

  const [tests, setTests] = useState<SensoryTest[]>([]);
  const [results, setResults] = useState<JudgeResult[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [hasLoadedTests, setHasLoadedTests] = useState(false);
  const dataFetchIdRef = useRef(0);
  const inviteTokenRef = useRef(new URLSearchParams(window.location.search).get('invite'));
  const inviteHandledRef = useRef(false);
  const authenticated = isAuthenticated();

  useEffect(() => {
    dataFetchIdRef.current += 1;
    setTests([]);
    setResults([]);
    setHasLoadedTests(false);
    setDataError(null);
  }, [userId]);

  useEffect(() => {
    let active = true;
    if (role !== 'panelist' || !userId) {
      setPanelistName('');
      setPanelistNameError(null);
      setPanelistNameLoading(false);
      return () => { active = false; };
    }

    setPanelistName('');
    setPanelistNameError(null);
    setPanelistNameLoading(true);
    void fetchPanelistDisplayName(userId)
      .then(name => {
        if (active) setPanelistName(name);
      })
      .catch(error => {
        if (active) {
          setPanelistNameError(error instanceof Error
            ? error.message
            : 'Impossibile caricare il nome associato al profilo panelista.');
        }
      })
      .finally(() => {
        if (active) setPanelistNameLoading(false);
      });

    return () => { active = false; };
  }, [role, userId]);

  const fetchAllData = useCallback(async (silent = false) => {
    if (!authenticated || !userId || !role) return;
    const requestId = ++dataFetchIdRef.current;
    if (!silent) setIsRefreshing(true);
    try {
      setDataError(null);
      // Fetch user's tests using isolated service
      const testsData = await fetchUserTests(userId, role);
      if (requestId !== dataFetchIdRef.current) return;
      setTests(testsData);
      setHasLoadedTests(true);

      const allResults: JudgeResult[] = [];
      const failedTests: string[] = [];
      for (const test of role === 'organizer' ? testsData : []) {
        try {
          const testResults = await fetchTestResults(test.id, userId);
          if (requestId !== dataFetchIdRef.current) return;
          allResults.push(...testResults);
        } catch (err) {
          if (requestId !== dataFetchIdRef.current) return;
          console.error(`Errore fetch risultati test ${test.id}:`, err);
          failedTests.push(test.name);
        }
      }
      if (requestId !== dataFetchIdRef.current) return;
      setResults(allResults);
      if (failedTests.length > 0) {
        setDataError(`Impossibile caricare i risultati di: ${failedTests.join(', ')}`);
      }
    } catch (err) { 
      if (requestId !== dataFetchIdRef.current) return;
      console.error("Errore fetch:", err);
      setDataError(err instanceof Error ? err.message : 'Errore durante il caricamento dei dati.');
    } 
    finally { 
      if (requestId === dataFetchIdRef.current) setIsRefreshing(false);
    }
  }, [authenticated, userId, role]);

  useEffect(() => {
    if (!authenticated || !userId || !role) return;
    void fetchAllData();
    const interval = setInterval(() => {
      if (view === 'ADMIN_DASHBOARD' || view === 'HOME') void fetchAllData(true);
    }, 15000);
    return () => clearInterval(interval);
  }, [authenticated, userId, role, view, fetchAllData]);

  useEffect(() => {
    if (!role || roleLoading) return;
    if (role === 'panelist' && view === 'ADMIN_DASHBOARD') setView('HOME');
    if (role === 'organizer' && view === 'JUDGE_RUNNER') setView('HOME');
  }, [role, roleLoading, view]);

  useEffect(() => {
    const token = inviteTokenRef.current;
    if (!authenticated || roleLoading || role !== 'panelist' || !token || inviteHandledRef.current) return;
    inviteHandledRef.current = true;
    void redeemTestInvite(token)
      .then(async () => {
        inviteTokenRef.current = null;
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url);
        await fetchAllData();
        setDataError(null);
      })
      .catch(error => {
        inviteHandledRef.current = false;
        setDataError(error instanceof Error ? error.message : 'Impossibile riscattare il link di invito.');
      });
  }, [authenticated, role, roleLoading, fetchAllData]);

  useEffect(() => {
    if (!authenticated || roleLoading || !hasLoadedTests || view !== 'JUDGE_RUNNER') return;
    const activeTest = tests.find(test =>
      test.id === activeTestId
      && test.status === 'active'
      && test.assignmentStatus !== 'completed'
    );
    if (!activeTest) {
      setActiveTestId('');
      setView('HOME');
    }
  }, [authenticated, roleLoading, hasLoadedTests, view, tests, activeTestId]);

  if (authInitializing) {
    return <div className="min-h-screen flex items-center justify-center text-slate-600">Caricamento sessione...</div>;
  }

  if (!authenticated) {
    return <AuthPage onAuthSuccess={() => {}} />;
  }

  if (!userId) {
    return <div className="min-h-screen flex items-center justify-center text-slate-600">Caricamento sessione...</div>;
  }
  if (roleLoading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-600">Caricamento profilo...</div>;
  }
  if (!role) {
    return <div role="alert" className="min-h-screen flex items-center justify-center p-8 text-red-700">{authError || 'Profilo utente non disponibile.'}</div>;
  }

  const handleCreateTest = async (test: SensoryTest) => {
    try {
      setLoading(true);
      // Create test using isolated service with userId
      const newTest: Omit<SensoryTest, 'userId' | 'createdAt'> = {
        id: test.id,
        name: test.name,
        type: test.type,
        status: test.status,
        config: test.config
      };
      await createUserTest(newTest, userId);
      await fetchAllData();
    } catch (err) { 
      console.error(err);
      setDataError(`Errore creazione test: ${err instanceof Error ? err.message : 'errore inatteso'}`);
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const handleComplete = async (res: JudgeResult) => {
    try {
      setLoading(true);
      const activeTest = tests.find(test => test.id === res.testId);
      if (!activeTest?.assignmentId) throw new Error('Assegnazione non disponibile.');
      // Submit result using isolated service
      const resultToSubmit: Omit<JudgeResult, 'id' | 'userId' | 'testUserId' | 'submittedAt'> & { assignmentId: string } = {
        testId: res.testId,
        assignmentId: activeTest.assignmentId,
        judgeName: panelistName,
        triangleSelection: res.triangleSelection,
        triangleResponse: res.triangleResponse,
        pairedSelection: res.pairedSelection,
        qdaRatings: res.qdaRatings,
        flashAttributes: res.flashAttributes,
        cataSelection: res.cataSelection,
        rataSelection: res.rataSelection,
        nappingData: res.nappingData,
        sortingGroups: res.sortingGroups,
        tdsLogs: res.tdsLogs,
        tdsStartTime: res.tdsStartTime,
        tdsEndTime: res.tdsEndTime,
        tiLogs: res.tiLogs,
        generalNotes: res.generalNotes,
        productNotes: res.productNotes
      };
      
      await submitTestResult(resultToSubmit, userId);
      await fetchAllData();
      
      // --- PULIZIA LOCAL STORAGE A FINE TEST ---
      localStorage.removeItem(`sensoryTest_${activeTest.assignmentId}_${panelistName}`);
      
      setView('HOME');
      setActiveTestId('');
      alert("✅ Test inviato!");
    } catch (err) {
      console.error(err);
      alert(`Errore: ${err instanceof Error ? err.message : 'errore inatteso'}`);
    } finally {
      setLoading(false);
    }
  };

  const handleStartAssignment = async (test: SensoryTest) => {
    if (!test.assignmentId) {
      setDataError('Assegnazione del test non trovata.');
      return;
    }
    try {
      setLoading(true);
      await startTestAssignment(test.assignmentId);
      setActiveTestId(test.id);
      setView('JUDGE_RUNNER');
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Impossibile avviare il test.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      setDataError(error instanceof Error ? error.message : "Impossibile uscire dall'account.");
    }
  };

  return (
    <div className="font-inter min-h-screen bg-slate-50 text-slate-900">
      {isRefreshing && <div className="fixed top-4 right-4 z-50 animate-spin text-indigo-600"><RefreshCw size={20} /></div>}
      {loading && <div className="fixed top-4 left-4 z-50 rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-600 shadow">Salvataggio...</div>}
      {dataError && <div role="alert" className="fixed bottom-4 left-4 z-50 max-w-lg rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 shadow">{dataError}</div>}

      {view === 'HOME' && (
        role === 'organizer' ? (
          <div className="min-h-screen bg-slate-900 flex items-center justify-center p-8">
            <div className="bg-white p-12 rounded-[48px] max-w-xl w-full shadow-2xl">
              <div className="bg-indigo-100 w-16 h-16 rounded-3xl flex items-center justify-center text-indigo-600 mb-8"><ChefHat size={40} /></div>
              <p className="text-sm font-bold uppercase tracking-widest text-indigo-600 mb-2">Panel Leader</p>
              <h2 className="text-4xl font-black mb-4 tracking-tighter">Gestione test</h2>
              <p className="text-slate-500 mb-8">Crea sessioni, assegna panelisti e consulta le risposte.</p>
              <div className="space-y-3">
                <button onClick={() => setView('ADMIN_DASHBOARD')} className="w-full py-5 bg-indigo-600 text-white font-bold rounded-3xl shadow-xl">APRI DASHBOARD</button>
                <button onClick={() => void handleLogout()} className="w-full py-3 text-sm font-bold text-slate-500">Esci</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="min-h-screen bg-slate-100 p-6 md:p-12">
            <div className="max-w-3xl mx-auto">
              <div className="bg-white rounded-3xl p-8 shadow-sm mb-6">
                <p className="text-sm font-bold uppercase tracking-widest text-indigo-600 mb-2">Area panelista</p>
                <h2 className="text-3xl font-black mb-2">I miei test</h2>
                <p className="text-slate-500 mb-6">Sono mostrati solo i test assegnati al tuo account.</p>
                <button onClick={() => void handleLogout()} className="mb-6 text-sm font-bold text-slate-500">Esci</button>
                <label className="block text-sm font-bold text-slate-600 mb-2" htmlFor="panelist-name">Nome associato alle risposte</label>
                <input
                  id="panelist-name"
                  value={panelistName}
                  readOnly
                  placeholder={panelistNameLoading ? 'Caricamento nome...' : 'Nome non disponibile'}
                  className="w-full rounded-2xl bg-slate-100 p-4 text-slate-600 outline-none"
                />
                {panelistNameError && <p role="alert" className="mt-2 text-sm text-red-700">{panelistNameError}</p>}
              </div>
              {!hasLoadedTests ? (
                <div className="p-8 text-center text-slate-500">Caricamento dei test assegnati...</div>
              ) : tests.length === 0 ? (
                <div className="bg-white rounded-3xl p-8 text-center text-slate-500">Non hai ancora test assegnati. Usa il link di invito ricevuto o contatta il Panel Leader.</div>
              ) : (
                <div className="space-y-4">
                  {tests.map(test => {
                    const completed = test.assignmentStatus === 'completed';
                    const unavailable = test.status !== 'active';
                    return (
                      <div key={test.assignmentId} className="bg-white rounded-3xl p-6 flex items-center justify-between gap-4 shadow-sm">
                        <div>
                          <h3 className="font-black text-lg">{test.name}</h3>
                          <p className="text-sm text-slate-500">{completed ? 'Completato' : unavailable ? 'Sessione chiusa' : test.assignmentStatus === 'active' ? 'In corso' : 'Da iniziare'}</p>
                        </div>
                        <button
                          disabled={completed || unavailable || loading || panelistNameLoading || !panelistName.trim()}
                          onClick={() => void handleStartAssignment(test)}
                          className="shrink-0 rounded-2xl bg-indigo-600 px-5 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {test.assignmentStatus === 'active' ? 'Riprendi' : 'Inizia'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )
      )}

      {view === 'JUDGE_RUNNER' && role === 'panelist' && activeTestId && tests.length > 0 && (
        <TestRunner 
          test={tests.find(t => t.id === activeTestId)!}
          judgeName={panelistName}
          onComplete={handleComplete}
          onExit={() => {
            setView('HOME');
          }}
        />
      )}

      {view === 'ADMIN_DASHBOARD' && role === 'organizer' && (
        <AdminDashboard 
          tests={tests} 
          results={results} 
          onCreateTest={handleCreateTest}
          onUpdateTest={async (updated) => {
            try {
              setLoading(true);
              const updates: Partial<Omit<SensoryTest, 'id' | 'userId' | 'createdAt'>> = {
                name: updated.name,
                status: updated.status,
                config: updated.config,
                type: updated.type
              };
              await updateUserTest(updated.id, updates, userId);
              await fetchAllData();
            } catch (err) {
              console.error(err);
              setDataError(`Errore aggiornamento test: ${err instanceof Error ? err.message : 'errore inatteso'}`);
              throw err;
            } finally {
              setLoading(false);
            }
          }}
          onDeleteTest={async (id) => {
            try {
              setLoading(true);
              await deleteUserTest(id, userId);
              await fetchAllData();
            } catch (err) {
              console.error(err);
              setDataError(`Errore eliminazione test: ${err instanceof Error ? err.message : 'errore inatteso'}`);
              throw err;
            } finally {
              setLoading(false);
            }
          }}
          onResetResults={async (testId) => {
            await deleteTestResults(testId, userId);
            await fetchAllData();
          }}
          onNavigate={() => setView('HOME')}
          onLogout={handleLogout}
          onCreateInvite={createTestInvite}
          onAssignPanelist={assignTestToUsername}
          onLoadPanelists={fetchPanelists}
          onCreatePanelists={createPanelistAccounts}
          onResetPanelistPassword={resetPanelistPassword}
          onRevokePanelistAssignment={revokeTestAssignment}
          onDeletePanelist={deletePanelistAccount}
        />
      )}
    </div>
  );
};

export default App;