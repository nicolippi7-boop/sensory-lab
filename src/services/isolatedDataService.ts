/**
 * ============================================================================
 * Isolated Data Service - User-scoped database queries
 * ============================================================================
 * 
 * CRITICAL FOR DATA ISOLATION:
 * Organizer queries include the authenticated owner ID; panelist queries use
 * the assignment-scoped view. RLS and server-side RPCs enforce both paths.
 * 
 * This prevents cross-user data leakage and ensures multi-user safety
 */

import { supabase } from './authService';
import type { SensoryTest, JudgeResult, UserRole } from '../types';

const TESTS_TABLE = 'sensory_tests';
const RESULTS_TABLE = 'judge_results';
const INVITE_TOKEN_BYTES = 32;

export interface PanelistInput {
  firstName: string;
  lastName: string;
  password: string;
  requestId: string;
}

export interface PanelistProvisionResult {
  ok: boolean;
  firstName: string;
  lastName: string;
  username?: string;
  alreadyExists?: boolean;
  error?: string;
}

export interface PanelistProfile {
  id: string;
  username: string;
  firstName: string;
  lastName: string;
  assignments: PanelistAssignment[];
}

export interface PanelistAssignment {
  id: string;
  testId: string;
  status: NonNullable<SensoryTest['assignmentStatus']>;
}

interface SensoryTestRow {
  id: string;
  userid: string;
  name: string;
  type: SensoryTest['type'];
  createdat: string;
  status: SensoryTest['status'];
  config: SensoryTest['config'];
  assignment_id?: string;
  assignment_status?: SensoryTest['assignmentStatus'];
  sample_order?: SensoryTest['sampleOrder'];
}

interface JudgeResultRow {
  id: string;
  testid: string;
  userid: string;
  testuserid: string;
  judgename: string;
  submittedat: string;
  responses: Partial<JudgeResult> | null;
  triangleselection: string | null;
  pairedselection: string | null;
  assignment_id: string | null;
}

// ============================================================================
// Validation Helper - Ensure userId is always present
// ============================================================================

/**
 * Validates that an authenticated user ID exists before scoped operations.
 */
const validateUserId = (userId: string | null): void => {
  if (!userId) {
    throw new Error('User context required: userId is missing. User must be authenticated.');
  }
};

const mapTestRow = (row: SensoryTestRow, correctOddSampleCode?: string | null): SensoryTest => ({
  id: row.id,
  userId: row.userid,
  name: row.name,
  type: row.type,
  createdAt: row.createdat,
  status: row.status,
  config: {
    ...row.config,
    ...(correctOddSampleCode ? { correctOddSampleCode } : {})
  },
  assignmentId: row.assignment_id,
  assignmentStatus: row.assignment_status,
  sampleOrder: row.sample_order
});

const mapResultRow = (row: JudgeResultRow): JudgeResult => {
  const responses: Partial<JudgeResult> = row.responses || {};

  return {
    ...responses,
    id: row.id,
    testId: row.testid,
    userId: row.userid,
    testUserId: row.testuserid,
    judgeName: row.judgename,
    submittedAt: row.submittedat,
    triangleSelection: row.triangleselection ?? responses.triangleSelection,
    pairedSelection: row.pairedselection ?? responses.pairedSelection,
    assignmentId: row.assignment_id ?? undefined
  };
};

const includePrivateCodes = async (rows: SensoryTestRow[]): Promise<SensoryTest[]> => {
  if (rows.length === 0) return [];

  const { data, error } = await supabase
    .from('test_private_config')
    .select('test_id, correct_odd_sample_code')
    .in('test_id', rows.map(row => row.id));

  if (error) throw error;

  const privateCodes = new Map(
    (data || []).map(row => [row.test_id as string, row.correct_odd_sample_code as string | null])
  );
  return rows.map(row => mapTestRow(row, privateCodes.get(row.id)));
};

// ============================================================================
// Test Management - User-scoped queries
// ============================================================================

/**
 * Fetch all tests for the current user
 * CRITICAL DATA ISOLATION:
 * - Uses the lowercase column name created by the SQL schema
 * - Never returns tests from other users
 * - Returns empty array if user has no tests
 */
export const fetchUserTests = async (userId: string | null, role: UserRole): Promise<SensoryTest[]> => {
  validateUserId(userId);

  try {
    if (role === 'panelist') {
      const { data, error } = await supabase
        .from('panelist_tests')
        .select('*')
        .order('createdat', { ascending: false });

      if (error) throw error;
      return (data || []).map(row => mapTestRow({
        id: row.id,
        userid: row.owner_user_id,
        name: row.name,
        type: row.type,
        createdat: row.createdat,
        status: row.status,
        config: row.config,
        assignment_id: row.assignment_id,
        assignment_status: row.assignment_status,
        sample_order: row.sample_order
      }));
    }

    const { data, error } = await supabase
      .from(TESTS_TABLE)
      .select('*')
      .eq('userid', userId!)
      .order('createdat', { ascending: false });

    if (error) throw error;
    return await includePrivateCodes((data || []) as SensoryTestRow[]);
  } catch (error) {
    console.error('Error fetching tests:', error);
    throw error;
  }
};

export const createTestInvite = async (testId: string): Promise<string> => {
  const tokenBytes = new Uint8Array(INVITE_TOKEN_BYTES);
  crypto.getRandomValues(tokenBytes);
  const token = Array.from(tokenBytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const tokenHash = await hashInviteToken(token);
  const { error } = await supabase.rpc('create_test_invite', {
    p_test_id: testId,
    p_token_hash: tokenHash,
    p_max_uses: 500,
    p_expires_in_days: 90
  });
  if (error) throw error;

  const inviteUrl = new URL(window.location.href);
  inviteUrl.search = '';
  inviteUrl.hash = '';
  inviteUrl.searchParams.set('invite', token);
  return inviteUrl.toString();
};

const hashInviteToken = async (token: string): Promise<string> => {
  const tokenData = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', tokenData);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
};

export const redeemTestInvite = async (token: string): Promise<{ assignmentId: string; testId: string }> => {
  const { data, error } = await supabase.rpc('redeem_test_invite', {
    p_token_hash: await hashInviteToken(token)
  });
  if (error) throw error;

  const redeemed = Array.isArray(data) ? data[0] : data;
  if (!redeemed?.assignment_id || !redeemed?.test_id) {
    throw new Error('Il link di invito non è valido o non è più disponibile.');
  }
  return { assignmentId: redeemed.assignment_id, testId: redeemed.test_id };
};

export const startTestAssignment = async (assignmentId: string): Promise<void> => {
  const { error } = await supabase.rpc('start_test_assignment', {
    p_assignment_id: assignmentId
  });
  if (error) throw error;
};

export const assignTestToUsername = async (testId: string, username: string): Promise<void> => {
  const { error } = await supabase.rpc('assign_test_to_username', {
    p_test_id: testId,
    p_username: username.trim()
  });
  if (error) throw error;
};

export const revokeTestAssignment = async (assignmentId: string): Promise<void> => {
  const { error } = await supabase.rpc('revoke_test_assignment', {
    p_assignment_id: assignmentId
  });
  if (error) throw error;
};

export const fetchPanelists = async (): Promise<PanelistProfile[]> => {
  const { data, error } = await supabase
    .from('user_profiles')
    .select('id, username, first_name, last_name')
    .eq('role', 'panelist')
    .not('username', 'is', null)
    .order('last_name', { ascending: true })
    .order('first_name', { ascending: true });

  if (error) throw error;
  const rows = data || [];
  if (rows.length === 0) return [];

  const assignments = [];
  for (let offset = 0; ; offset += 1000) {
    const { data: assignmentPage, error: assignmentError } = await supabase
      .from('test_assignments')
      .select('id, test_id, user_id, status')
      .in('user_id', rows.map(row => row.id as string))
      .order('assigned_at', { ascending: false })
      .range(offset, offset + 999);
    if (assignmentError) throw assignmentError;
    assignments.push(...(assignmentPage || []));
    if (!assignmentPage || assignmentPage.length < 1000) break;
  }

  return rows.map(row => ({
    id: row.id as string,
    username: row.username as string,
    firstName: row.first_name || '',
    lastName: row.last_name || '',
    assignments: assignments
      .filter(assignment => assignment.user_id === row.id)
      .map(assignment => ({
        id: assignment.id as string,
        testId: assignment.test_id as string,
        status: assignment.status as PanelistAssignment['status']
      }))
  }));
};

export const fetchPanelistDisplayName = async (userId: string | null): Promise<string> => {
  validateUserId(userId);

  const { data, error } = await supabase
    .from('user_profiles')
    .select('first_name, last_name, displayname')
    .eq('id', userId)
    .eq('role', 'panelist')
    .single();

  if (error) throw error;

  const fullName = [data.first_name, data.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .map(part => part.trim())
    .join(' ');
  const displayName = fullName || (typeof data.displayname === 'string' ? data.displayname.trim() : '');
  if (!displayName || displayName.length > 120) {
    throw new Error('Il profilo panelista deve contenere un nome valido (massimo 120 caratteri). Contatta il Panel Leader per aggiornare i dati.');
  }

  return displayName;
};

export const createPanelistAccounts = async (
  panelists: PanelistInput[]
): Promise<PanelistProvisionResult[]> => {
  const { data, error } = await supabase.functions.invoke<{ results: PanelistProvisionResult[] }>(
    'manage-panelists',
    { body: { action: 'create', panelists } }
  );
  if (error) throw error;
  if (!data || !Array.isArray(data.results)) {
    throw new Error('Risposta non valida durante la creazione degli account.');
  }
  return data.results;
};

export const resetPanelistPassword = async (username: string, password: string): Promise<void> => {
  const { data, error } = await supabase.functions.invoke<{ ok: boolean; error?: string }>(
    'manage-panelists',
    { body: { action: 'reset-password', username, password } }
  );
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || 'Reimpostazione password non riuscita.');
};

export const deletePanelistAccount = async (username: string): Promise<void> => {
  const { data, error } = await supabase.functions.invoke<{ ok: boolean; error?: string }>(
    'manage-panelists',
    { body: { action: 'delete-account', username } }
  );
  if (error) throw error;
  if (!data?.ok) throw new Error(data?.error || 'Cancellazione account non riuscita.');
};

/**
 * Fetch a specific test for the current user
 * CRITICAL DATA ISOLATION:
 * - Filters by BOTH id AND userId
 * - Prevents accessing another user's test via direct ID
 */
export const fetchUserTest = async (testId: string, userId: string | null): Promise<SensoryTest | null> => {
  validateUserId(userId);

  try {
    const { data, error } = await supabase
      .from(TESTS_TABLE)
      .select('*')
      .eq('id', testId)
      .eq('userid', userId!)
      .single();

    if (error && error.code === 'PGRST116') {
      // No matching test found - either doesn't exist or belongs to different user
      return null;
    }

    if (error) throw error;

    const [test] = await includePrivateCodes([data as SensoryTestRow]);
    return test;
  } catch (error) {
    console.error('Error fetching test:', error);
    throw error;
  }
};

/**
 * Create a new test for the current user
 * CRITICAL DATA ISOLATION:
 * - Automatically associates test with userId
 * - User cannot create tests for other users
 */
export const createUserTest = async (
  testData: Omit<SensoryTest, 'userId' | 'createdAt'>,
  userId: string | null
): Promise<SensoryTest> => {
  validateUserId(userId);

  try {
    const { correctOddSampleCode, ...config } = testData.config;
    const { error } = await supabase.rpc('create_sensory_test', {
      p_id: testData.id,
      p_name: testData.name,
      p_type: testData.type,
      p_status: testData.status,
      p_config: config,
      p_correct_odd_sample_code: correctOddSampleCode || null
    });
    if (error) throw error;

    const created = await fetchUserTest(testData.id, userId);
    if (!created) throw new Error('Created test could not be loaded');
    return created;
  } catch (error) {
    console.error('Error creating test:', error);
    throw error;
  }
};

/**
 * Update an existing test (only if owned by user)
 * CRITICAL DATA ISOLATION:
 * - Validates ownership before update
 * - Filters by userId to prevent cross-user updates
 */
export const updateUserTest = async (
  testId: string,
  updates: Partial<Omit<SensoryTest, 'id' | 'userId' | 'createdAt'>>,
  userId: string | null
): Promise<SensoryTest> => {
  validateUserId(userId);

  try {
    // First verify the test belongs to this user
    const existingTest = await fetchUserTest(testId, userId);
    if (!existingTest) {
      throw new Error('Test not found or access denied');
    }

    const nextTest = { ...existingTest, ...updates };
    const { correctOddSampleCode, ...config } = nextTest.config;
    const { error } = await supabase.rpc('update_sensory_test', {
      p_id: testId,
      p_name: nextTest.name,
      p_type: nextTest.type,
      p_status: nextTest.status,
      p_config: config,
      p_correct_odd_sample_code: correctOddSampleCode || null
    });
    if (error) throw error;

    const updatedTest = await fetchUserTest(testId, userId);
    if (!updatedTest) throw new Error('Updated test could not be loaded');
    return updatedTest;
  } catch (error) {
    console.error('Error updating test:', error);
    throw error;
  }
};

/**
 * Delete a test (only if owned by user)
 * CRITICAL DATA ISOLATION:
 * - Only user who created test can delete it
 * - Filters by userId to prevent cross-user deletion
 */
export const deleteUserTest = async (testId: string, userId: string | null): Promise<void> => {
  validateUserId(userId);

  try {
    // Verify ownership before deletion
    const existingTest = await fetchUserTest(testId, userId);
    if (!existingTest) {
      throw new Error('Test not found or access denied');
    }

    const { error } = await supabase
      .from(TESTS_TABLE)
      .delete()
      .eq('id', testId)
      .eq('userid', userId!);

    if (error) throw error;
  } catch (error) {
    console.error('Error deleting test:', error);
    throw error;
  }
};

// ============================================================================
// Results Management - User-scoped queries
// ============================================================================

/**
 * Fetch all results for a specific test (only tests owned by user)
 * CRITICAL DATA ISOLATION:
 * - Verifies test ownership before fetching results
 * - Returns only results for user's own tests
 * - Prevents accessing results from other users' tests
 */
export const fetchTestResults = async (testId: string, userId: string | null): Promise<JudgeResult[]> => {
  validateUserId(userId);

  try {
    // CRITICAL: Verify user owns the test before fetching its results
    const test = await fetchUserTest(testId, userId);
    if (!test) {
      throw new Error('Test not found or access denied');
    }

    const { data, error } = await supabase
      .from(RESULTS_TABLE)
      .select('*')
      .eq('testid', testId)
      .eq('testuserid', userId!)
      .order('submittedat', { ascending: false });

    if (error) throw error;

    return (data || []).map(mapResultRow);
  } catch (error) {
    console.error('Error fetching test results:', error);
    throw error;
  }
};

/**
 * Submit a result for a test
 * CRITICAL DATA ISOLATION:
 * - Associates result with both submitting user (userId) and test owner (testUserId)
 * - Result can only be submitted to active tests
 */
export const submitTestResult = async (
  result: Omit<JudgeResult, 'id' | 'userId' | 'testUserId' | 'submittedAt'> & { assignmentId: string },
  userId: string | null
): Promise<JudgeResult> => {
  validateUserId(userId);

  try {
    const responses = {
      triangleResponse: result.triangleResponse,
      qdaRatings: result.qdaRatings,
      flashAttributes: result.flashAttributes,
      cataSelection: result.cataSelection,
      rataSelection: result.rataSelection,
      nappingData: result.nappingData,
      sortingGroups: result.sortingGroups,
      tdsLogs: result.tdsLogs,
      tdsStartTime: result.tdsStartTime,
      tdsEndTime: result.tdsEndTime,
      tiLogs: result.tiLogs,
      generalNotes: result.generalNotes,
      productNotes: result.productNotes
    };

    const { data: resultId, error: submitError } = await supabase.rpc('submit_assignment_result', {
      p_assignment_id: result.assignmentId,
      p_judge_name: result.judgeName,
      p_responses: responses,
      p_triangle_selection: result.triangleSelection || null,
      p_paired_selection: result.pairedSelection || null
    });

    if (submitError) throw submitError;

    const { data, error } = await supabase
      .from(RESULTS_TABLE)
      .select('*')
      .eq('id', resultId)
      .single();

    if (error) throw error;

    return mapResultRow(data);
  } catch (error) {
    console.error('Error submitting test result:', error);
    throw error;
  }
};

/**
 * Fetch results submitted by current user (for their own review)
 * CRITICAL DATA ISOLATION:
 * - Returns only results submitted by this user
 * - Useful for judge to see their own submissions
 */
export const fetchUserSubmittedResults = async (userId: string | null): Promise<JudgeResult[]> => {
  validateUserId(userId);

  try {
    const { data, error } = await supabase
      .from(RESULTS_TABLE)
      .select('*')
      .eq('userid', userId!)
      .order('submittedat', { ascending: false });

    if (error) throw error;

    return (data || []).map(mapResultRow);
  } catch (error) {
    console.error('Error fetching submitted results:', error);
    throw error;
  }
};

/**
 * Delete all results for a specific test (only if owned by user)
 * CRITICAL DATA ISOLATION:
 * - Only test owner can delete results from their tests
 * - Verifies test ownership before deletion
 */
export const deleteTestResults = async (testId: string, userId: string | null): Promise<void> => {
  validateUserId(userId);

  try {
    // CRITICAL: Verify user owns the test before deleting its results
    const test = await fetchUserTest(testId, userId);
    if (!test) {
      throw new Error('Test not found or access denied');
    }

    // Delete all results for this test that belongs to user
    const { error } = await supabase.rpc('reset_test_results', { p_test_id: testId });

    if (error) throw error;
  } catch (error) {
    console.error('Error deleting test results:', error);
    throw error;
  }
};
