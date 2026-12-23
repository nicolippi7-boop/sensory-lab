import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Loader2, RefreshCw, Trash2, UserPlus, Users } from 'lucide-react';
import type { SensoryTest } from '../types';
import type { PanelistAssignment, PanelistInput, PanelistProfile, PanelistProvisionResult } from '../services/isolatedDataService';

interface PanelistManagerProps {
  tests: SensoryTest[];
  onBack: () => void;
  onLoadPanelists: () => Promise<PanelistProfile[]>;
  onCreatePanelists: (panelists: PanelistInput[]) => Promise<PanelistProvisionResult[]>;
  onResetPassword: (username: string, password: string) => Promise<void>;
  onAssignToTest: (testId: string, username: string) => Promise<void>;
  onRevokeAssignment: (assignmentId: string) => Promise<void>;
  onDeletePanelist: (username: string) => Promise<void>;
}

interface ProvisionDisplayResult extends PanelistProvisionResult {
  assignmentError?: string;
}

type RosterEntry = Omit<PanelistInput, 'requestId'>;

const parseRoster = (value: string): RosterEntry[] => {
  const rows = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (rows[0]?.toLowerCase() === 'nome;cognome;password') rows.shift();
  if (rows.length === 0) throw new Error('Inserisci almeno una riga.');
  if (rows.length > 100) throw new Error('Puoi creare al massimo 100 account per volta.');

  return rows.map((row, index) => {
    const fields = row.split(';');
    const firstName = fields[0]?.trim() || '';
    const lastName = fields[1]?.trim() || '';
    const password = fields.slice(2).join(';').trim();
    if (fields.length < 3 || !firstName || !lastName || !password) {
      throw new Error(`Riga ${index + 1}: usa il formato Nome;Cognome;Password.`);
    }
    if (password.length < 8) {
      throw new Error(`Riga ${index + 1}: la password deve contenere almeno 8 caratteri.`);
    }
    return { firstName, lastName, password };
  });
};

const getProvisioningRequestIds = async (rows: RosterEntry[]): Promise<{ ids: string[]; storageKey: string }> => {
  const identity = rows
    .map(row => `${row.firstName.toLowerCase()}\u0000${row.lastName.toLowerCase()}`)
    .join('\u0001');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const storageKey = `sensory-lab:panelist-provision:${fingerprint}`;
  const savedIds = sessionStorage.getItem(storageKey);

  if (savedIds) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(savedIds);
    } catch {
      throw new Error('Chiavi di riprova non valide nella sessione del browser. Ricarica la pagina e riprova.');
    }
    if (
      !Array.isArray(parsed)
      || parsed.length !== rows.length
      || parsed.some(id => typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
    ) {
      throw new Error('Le chiavi di riprova non corrispondono alla lista. Ricarica la pagina e riprova.');
    }
    return { ids: parsed, storageKey };
  }

  const ids = rows.map(() => crypto.randomUUID());
  sessionStorage.setItem(storageKey, JSON.stringify(ids));
  return { ids, storageKey };
};

export const PanelistManager: React.FC<PanelistManagerProps> = ({
  tests,
  onBack,
  onLoadPanelists,
  onCreatePanelists,
  onResetPassword,
  onAssignToTest,
  onRevokeAssignment,
  onDeletePanelist
}) => {
  const [roster, setRoster] = useState('');
  const [testId, setTestId] = useState('');
  const [panelists, setPanelists] = useState<PanelistProfile[]>([]);
  const [results, setResults] = useState<ProvisionDisplayResult[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetUsername, setResetUsername] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [resetFailed, setResetFailed] = useState(false);
  const [panelistAction, setPanelistAction] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionFailed, setActionFailed] = useState(false);
  const panelistActionLock = useRef(false);

  const loadPanelists = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      setPanelists(await onLoadPanelists());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Impossibile caricare i panelisti.');
    } finally {
      setLoadingList(false);
    }
  }, [onLoadPanelists]);

  useEffect(() => {
    void loadPanelists();
  }, [loadPanelists]);

  const handleCreate = async () => {
    setError(null);
    setResults([]);
    let rows: RosterEntry[];
    try {
      rows = parseRoster(roster);
    } catch (parseError) {
      setError(parseError instanceof Error ? parseError.message : 'Formato della lista non valido.');
      return;
    }

    setSaving(true);
    try {
      const { ids, storageKey } = await getProvisioningRequestIds(rows);
      const created = await onCreatePanelists(rows.map((row, index) => ({
        ...row,
        requestId: ids[index]
      })));
      const withAssignments: ProvisionDisplayResult[] = [];
      for (const result of created) {
        let assignmentError: string | undefined;
        if (result.ok && result.username && testId) {
          try {
            await onAssignToTest(testId, result.username);
          } catch (assignError) {
            assignmentError = assignError instanceof Error ? assignError.message : 'Assegnazione non riuscita.';
          }
        }
        withAssignments.push({ ...result, assignmentError });
      }
      setResults(withAssignments);
      setRoster('');
      if (created.every(result => result.ok)) sessionStorage.removeItem(storageKey);
      await loadPanelists();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Creazione degli account non riuscita.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async (username: string) => {
    setResetMessage(null);
    setResetFailed(false);
    if (newPassword.length < 8) {
      setResetMessage('La password deve contenere almeno 8 caratteri.');
      setResetFailed(true);
      return;
    }
    try {
      await onResetPassword(username, newPassword);
      setNewPassword('');
      setResetUsername(null);
      setResetMessage(`Password aggiornata per ${username}.`);
    } catch (resetError) {
      setResetMessage(resetError instanceof Error ? resetError.message : 'Reimpostazione password non riuscita.');
      setResetFailed(true);
    }
  };

  const handleRevokeAssignment = async (panelist: PanelistProfile, assignment: PanelistAssignment) => {
    if (assignment.status === 'revoked' || panelistActionLock.current) return;
    const testName = tests.find(test => test.id === assignment.testId)?.name || assignment.testId;
    if (!window.confirm(`Revocare il test "${testName}" per ${panelist.firstName} ${panelist.lastName}? Le risposte già inviate resteranno disponibili.`)) return;

    panelistActionLock.current = true;
    setPanelistAction(`revoke-${assignment.id}`);
    setActionMessage(null);
    try {
      await onRevokeAssignment(assignment.id);
      setActionMessage(`Assegnazione di "${testName}" revocata per ${panelist.username}. Le risposte già inviate sono state conservate.`);
      setActionFailed(false);
      await loadPanelists();
    } catch (actionError) {
      setActionMessage(actionError instanceof Error ? actionError.message : 'Revoca dell’assegnazione non riuscita.');
      setActionFailed(true);
    } finally {
      setPanelistAction(null);
      panelistActionLock.current = false;
    }
  };

  const handleDeletePanelist = async (panelist: PanelistProfile) => {
    if (panelistActionLock.current) return;
    const fullName = `${panelist.firstName} ${panelist.lastName}`.trim();
    if (!window.confirm(`Cancellare definitivamente l’account "${panelist.username}"${fullName ? ` (${fullName})` : ''}?\n\nL’operazione elimina anche tutte le assegnazioni e le risposte di questo panelista e non può essere annullata.`)) return;

    panelistActionLock.current = true;
    setPanelistAction(`delete-${panelist.id}`);
    setActionMessage(null);
    try {
      await onDeletePanelist(panelist.username);
      if (resetUsername === panelist.username) {
        setResetUsername(null);
        setNewPassword('');
      }
      setActionMessage(`Account ${panelist.username} cancellato definitivamente, incluse assegnazioni e risposte.`);
      setActionFailed(false);
      await loadPanelists();
    } catch (actionError) {
      setActionMessage(actionError instanceof Error ? actionError.message : 'Cancellazione dell’account non riuscita.');
      setActionFailed(true);
    } finally {
      setPanelistAction(null);
      panelistActionLock.current = false;
    }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <button onClick={onBack} className="mb-6 flex items-center gap-2 font-bold text-slate-500 hover:text-indigo-600">
        <ArrowLeft size={20} /> Dashboard
      </button>
      <div className="mb-8 flex items-center gap-4">
        <div className="rounded-2xl bg-indigo-100 p-3 text-indigo-600"><Users size={28} /></div>
        <div>
          <h2 className="text-3xl font-black">Gestione panelisti</h2>
          <p className="text-slate-500">Gestisci account, assegnazioni ai test e password dei panelisti.</p>
        </div>
      </div>

      <section className="mb-8 rounded-3xl bg-white p-6 shadow-sm md:p-8">
        <h3 className="mb-2 text-xl font-black">Crea account panelista</h3>
        <p className="mb-4 text-sm text-slate-500">
          Una riga per persona nel formato <code>Nome;Cognome;Password</code>. La password non viene salvata in chiaro né inviata via email.
        </p>
        <textarea
          value={roster}
          onChange={event => setRoster(event.target.value)}
          disabled={saving}
          rows={7}
          placeholder={'Nome;Cognome;Password\nMaria;Rossi;PasswordSicura1\nLuca;Bianchi;PasswordSicura2'}
          className="mb-4 w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
        />
        <div className="mb-4">
          <label htmlFor="panelist-test" className="mb-2 block text-sm font-bold text-slate-700">
            Assegna questo test a tutti i nuovi account (facoltativo)
          </label>
          <select
            id="panelist-test"
            value={testId}
            onChange={event => setTestId(event.target.value)}
            disabled={saving}
            className="w-full rounded-xl border border-slate-200 bg-white p-3"
          >
            <option value="">Non assegnare ora</option>
            {tests.filter(test => test.status === 'active').map(test => (
              <option key={test.id} value={test.id}>{test.name}</option>
            ))}
          </select>
        </div>
        <button
          onClick={() => void handleCreate()}
          disabled={saving || !roster.trim()}
          className="flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? <Loader2 size={18} className="animate-spin" /> : <UserPlus size={18} />}
          {saving ? 'Creazione account...' : 'Crea account'}
        </button>
      </section>

      {error && <p role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>}

      {results.length > 0 && (
        <section className="mb-8 rounded-3xl bg-white p-6 shadow-sm md:p-8">
          <h3 className="mb-4 text-xl font-black">Esito creazione</h3>
          <div className="space-y-2">
            {results.map((result, index) => (
              <div key={`${result.firstName}-${result.lastName}-${index}`} className="rounded-xl bg-slate-50 p-3 text-sm">
                <strong>{result.firstName} {result.lastName}</strong>
                {result.ok ? (
                  <span className="ml-2 text-green-700">
                    {result.alreadyExists ? 'Già creato; password invariata. ' : ''}
                    Username: <code>{result.username}</code>
                  </span>
                ) : (
                  <span className="ml-2 text-red-700">{result.error}</span>
                )}
                {result.assignmentError && <p className="mt-1 text-amber-700">Account creato, assegnazione non riuscita: {result.assignmentError}</p>}
                {result.ok && testId && !result.assignmentError && <p className="mt-1 text-green-700">Test assegnato.</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-3xl bg-white p-6 shadow-sm md:p-8">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-xl font-black">Panelisti registrati</h3>
          <button onClick={() => void loadPanelists()} disabled={loadingList} className="rounded-xl p-2 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50" aria-label="Aggiorna elenco">
            {loadingList ? <Loader2 size={20} className="animate-spin" /> : <RefreshCw size={20} />}
          </button>
        </div>
        {loadingList ? (
          <p className="text-slate-500">Caricamento elenco...</p>
        ) : panelists.length === 0 ? (
          <p className="text-slate-500">Non ci sono ancora account creati dal Panel Leader.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {panelists.map(panelist => (
              <div key={panelist.id} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-bold">{panelist.firstName} {panelist.lastName}</p>
                    <p className="font-mono text-sm text-indigo-700">{panelist.username}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        setResetUsername(resetUsername === panelist.username ? null : panelist.username);
                        setNewPassword('');
                        setResetMessage(null);
                        setResetFailed(false);
                      }}
                      disabled={panelistAction !== null}
                      className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold text-slate-600 hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-50"
                    >
                      <KeyRound size={16} /> Reimposta password
                    </button>
                    <button
                      onClick={() => void handleDeletePanelist(panelist)}
                      disabled={panelistAction !== null}
                      className="flex items-center gap-2 rounded-xl border border-red-200 px-3 py-2 text-sm font-bold text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      {panelistAction === `delete-${panelist.id}` ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                      Cancella account
                    </button>
                  </div>
                </div>
                {panelist.assignments.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Test assegnati</p>
                    {panelist.assignments.map(assignment => {
                      const testName = tests.find(test => test.id === assignment.testId)?.name || assignment.testId;
                      const statusLabel = assignment.status === 'invited'
                        ? 'Da iniziare'
                        : assignment.status === 'active'
                          ? 'In corso'
                          : assignment.status === 'completed'
                            ? 'Completato'
                            : 'Revocato';
                      return (
                        <div key={assignment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                          <span className="font-medium text-slate-700">{testName} <span className="ml-1 text-slate-500">· {statusLabel}</span></span>
                          {assignment.status !== 'revoked' && (
                            <button
                              onClick={() => void handleRevokeAssignment(panelist, assignment)}
                              disabled={panelistAction !== null}
                              className="rounded-lg px-3 py-1.5 font-bold text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                            >
                              {panelistAction === `revoke-${assignment.id}` ? 'Revoca...' : 'Revoca assegnazione'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-3 text-sm text-slate-500">Nessun test assegnato.</p>
                )}
                {resetUsername === panelist.username && (
                  <div className="mt-3 flex w-full flex-wrap gap-2">
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={newPassword}
                      onChange={event => setNewPassword(event.target.value)}
                      disabled={panelistAction !== null}
                      placeholder="Nuova password (almeno 8 caratteri)"
                      className="min-w-[220px] flex-1 rounded-xl border border-slate-200 p-3"
                    />
                    <button onClick={() => void handleResetPassword(panelist.username)} disabled={panelistAction !== null} className="rounded-xl bg-slate-800 px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                      Salva password
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {resetMessage && <p role={resetFailed ? 'alert' : 'status'} className={`mt-3 text-sm ${resetFailed ? 'text-red-700' : 'text-green-700'}`}>{resetMessage}</p>}
        {actionMessage && <p role={actionFailed ? 'alert' : 'status'} className={`mt-3 text-sm ${actionFailed ? 'text-red-700' : 'text-green-700'}`}>{actionMessage}</p>}
      </section>
    </div>
  );
};
