import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const aliasDomain = 'panelist.sensory-lab.example.com';
const maxPanelistsPerRequest = 100;

type PanelistInput = {
  firstName: string;
  lastName: string;
  password: string;
  requestId: string;
};

type ProvisionResult = {
  ok: boolean;
  firstName: string;
  lastName: string;
  username?: string;
  alreadyExists?: boolean;
  error?: string;
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const normalizeNamePart = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '');

const usernameBaseFor = (firstName: string, lastName: string): string => {
  const first = normalizeNamePart(firstName);
  const last = normalizeNamePart(lastName);
  const base = [first, last].filter(Boolean).join('.');
  return (base || `panelista.${crypto.randomUUID().slice(0, 8)}`).slice(0, 54).replace(/\.+$/g, '');
};

const isDuplicateError = (message: string): boolean =>
  /already (?:exists|registered)|duplicate key|unique constraint|already been registered/i.test(message);

const getAvailableUsername = (base: string, used: Set<string>): string => {
  if (!used.has(base)) return base;

  for (let suffix = 2; suffix <= 10000; suffix += 1) {
    const tail = `.${suffix}`;
    const candidate = `${base.slice(0, 63 - tail.length).replace(/\.+$/g, '')}${tail}`;
    if (!used.has(candidate)) return candidate;
  }

  throw new Error('Impossibile trovare uno username libero per questo nominativo.');
};

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return jsonResponse({ error: 'Metodo non supportato.' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse({ error: 'Configurazione server Supabase incompleta.' }, 500);
  }

  const authorization = request.headers.get('Authorization');
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return jsonResponse({ error: 'Autenticazione richiesta.' }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return jsonResponse({ error: 'Sessione non valida.' }, 401);

  const { data: profile, error: profileError } = await admin
    .from('user_profiles')
    .select('role')
    .eq('id', authData.user.id)
    .single();

  if (profileError) return jsonResponse({ error: 'Impossibile verificare il ruolo Panel Leader.' }, 500);
  if (profile.role !== 'organizer') return jsonResponse({ error: 'Operazione riservata al Panel Leader.' }, 403);

  let requestBody: unknown;
  try {
    requestBody = await request.json();
  } catch {
    return jsonResponse({ error: 'Richiesta JSON non valida.' }, 400);
  }
  if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody)) {
    return jsonResponse({ error: 'La richiesta deve essere un oggetto JSON.' }, 400);
  }
  const body = requestBody as Record<string, unknown>;

  if (body.action === 'reset-password') {
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[a-z0-9]+([.-][a-z0-9]+)*$/.test(username) || password.length < 8 || password.length > 128) {
      return jsonResponse({ error: 'Username o password non validi. La password deve avere almeno 8 caratteri.' }, 400);
    }

    const { data: panelist, error: lookupError } = await admin
      .from('user_profiles')
      .select('id')
      .eq('username', username)
      .eq('role', 'panelist')
      .single();
    if (lookupError || !panelist) return jsonResponse({ error: 'Panelista non trovato.' }, 404);

    const { error: updateError } = await admin.auth.admin.updateUserById(panelist.id, { password });
    if (updateError) return jsonResponse({ error: `Reimpostazione password non riuscita: ${updateError.message}` }, 400);
    return jsonResponse({ ok: true });
  }

  if (body.action === 'delete-account') {
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    if (!/^[a-z0-9]+([.-][a-z0-9]+)*$/.test(username)) {
      return jsonResponse({ error: 'Username non valido.' }, 400);
    }

    const { data: panelist, error: lookupError } = await admin
      .from('user_profiles')
      .select('id')
      .eq('username', username)
      .eq('role', 'panelist')
      .maybeSingle();
    if (lookupError) return jsonResponse({ error: 'Impossibile verificare il panelista.' }, 500);
    if (!panelist) return jsonResponse({ ok: true, alreadyDeleted: true });

    const { error: deleteError } = await admin.auth.admin.deleteUser(panelist.id);
    if (deleteError) {
      const { data: remainingPanelist, error: verificationError } = await admin
        .from('user_profiles')
        .select('id')
        .eq('id', panelist.id)
        .maybeSingle();
      if (verificationError) {
        return jsonResponse({ error: 'Cancellazione non confermata e impossibile da verificare.' }, 500);
      }
      if (remainingPanelist) {
        return jsonResponse({ error: `Cancellazione account non riuscita: ${deleteError.message}` }, 400);
      }
      return jsonResponse({ ok: true, alreadyDeleted: true });
    }
    return jsonResponse({ ok: true });
  }

  if (body.action !== 'create') return jsonResponse({ error: 'Operazione non riconosciuta.' }, 400);

  const panelists = body.panelists;
  if (!Array.isArray(panelists) || panelists.length < 1 || panelists.length > maxPanelistsPerRequest) {
    return jsonResponse({ error: `Inserisci da 1 a ${maxPanelistsPerRequest} panelisti per richiesta.` }, 400);
  }

  const usedUsernames = new Set<string>();
  for (let offset = 0; ; offset += 1000) {
    const { data: existingProfiles, error: existingError } = await admin
      .from('user_profiles')
      .select('username')
      .not('username', 'is', null)
      .order('id', { ascending: true })
      .range(offset, offset + 999);
    if (existingError) return jsonResponse({ error: 'Impossibile controllare gli username già presenti.' }, 500);

    for (const profile of existingProfiles || []) {
      if (typeof profile.username === 'string') usedUsernames.add(profile.username.toLowerCase());
    }
    if (!existingProfiles || existingProfiles.length < 1000) break;
  }
  const results: ProvisionResult[] = [];
  for (const candidate of panelists as PanelistInput[]) {
    const firstName = typeof candidate?.firstName === 'string' ? candidate.firstName.trim() : '';
    const lastName = typeof candidate?.lastName === 'string' ? candidate.lastName.trim() : '';
    const password = typeof candidate?.password === 'string' ? candidate.password : '';
    const requestId = typeof candidate?.requestId === 'string' ? candidate.requestId : '';

    if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80) {
      results.push({ ok: false, firstName, lastName, error: 'Nome e cognome sono obbligatori (massimo 80 caratteri).' });
      continue;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      results.push({ ok: false, firstName, lastName, error: 'Identificativo di richiesta non valido.' });
      continue;
    }
    if (password.length < 8 || password.length > 128) {
      results.push({ ok: false, firstName, lastName, error: 'La password deve avere tra 8 e 128 caratteri.' });
      continue;
    }

    const { data: previousRequest, error: previousRequestError } = await admin
      .from('user_profiles')
      .select('username, first_name, last_name')
      .eq('provisioning_request_id', requestId)
      .maybeSingle();
    if (previousRequestError) {
      results.push({ ok: false, firstName, lastName, error: 'Impossibile controllare una richiesta precedente.' });
      continue;
    }
    if (previousRequest) {
      if (
        previousRequest.first_name?.toLowerCase() !== firstName.toLowerCase()
        || previousRequest.last_name?.toLowerCase() !== lastName.toLowerCase()
      ) {
        results.push({ ok: false, firstName, lastName, error: 'Identificativo già utilizzato per un altro panelista.' });
      } else {
        const username = previousRequest.username as string;
        usedUsernames.add(username.toLowerCase());
        results.push({ ok: true, firstName, lastName, username, alreadyExists: true });
      }
      continue;
    }

    const base = usernameBaseFor(firstName, lastName);
    let createdUsername: string | undefined;
    let alreadyExists = false;
    let replaceUnconsumedReservation = false;
    let creationError = 'Creazione account non riuscita.';
    for (let attempt = 0; attempt < 6; attempt += 1) {
      let username: string;
      try {
        username = getAvailableUsername(base, usedUsernames);
      } catch (error) {
        creationError = error instanceof Error ? error.message : creationError;
        break;
      }

      const { data: reservedUsername, error: reservationError } = await admin.rpc(
        'prepare_panelist_provisioning_request',
        {
          p_request_id: requestId,
          p_requested_by: authData.user.id,
          p_username: username,
          p_first_name: firstName,
          p_last_name: lastName,
          p_replace_unconsumed: replaceUnconsumedReservation,
        },
      );
      if (reservationError) {
        creationError = reservationError.message;
        break;
      }
      if (typeof reservedUsername !== 'string') {
        creationError = 'Risposta non valida durante la preparazione dell’account.';
        break;
      }
      username = reservedUsername;

      const { error } = await admin.auth.admin.createUser({
        email: `${username}@${aliasDomain}`,
        password,
        email_confirm: true,
        user_metadata: {
          username,
          first_name: firstName,
          last_name: lastName,
          display_name: `${firstName} ${lastName}`,
          provisioning_request_id: requestId,
        },
      });

      if (!error) {
        createdUsername = username;
        usedUsernames.add(username);
        break;
      }

      const { data: concurrentRequest, error: requestLookupError } = await admin
        .from('user_profiles')
        .select('username, first_name, last_name')
        .eq('provisioning_request_id', requestId)
        .maybeSingle();
      if (requestLookupError) {
        creationError = 'Impossibile verificare una richiesta concorrente.';
        break;
      }
      if (concurrentRequest) {
        if (
          concurrentRequest.first_name?.toLowerCase() !== firstName.toLowerCase()
          || concurrentRequest.last_name?.toLowerCase() !== lastName.toLowerCase()
        ) {
          creationError = 'Identificativo già utilizzato per un altro panelista.';
          break;
        }
        createdUsername = concurrentRequest.username as string;
        alreadyExists = true;
        usedUsernames.add(createdUsername.toLowerCase());
        break;
      }

      if (isDuplicateError(error.message)) {
        usedUsernames.add(username);
        replaceUnconsumedReservation = true;
        creationError = 'Conflitto durante la creazione concorrente; riprova questa riga.';
        continue;
      }

      if (/database error creating new user/i.test(error.message)) {
        await new Promise(resolve => setTimeout(resolve, 50));
        const { data: conflictingProfile, error: conflictLookupError } = await admin
          .from('user_profiles')
          .select('id')
          .eq('username', username)
          .maybeSingle();
        if (conflictLookupError) {
          creationError = 'Impossibile verificare il conflitto di username.';
          break;
        }
        if (conflictingProfile) {
          usedUsernames.add(username);
          replaceUnconsumedReservation = true;
          creationError = 'Conflitto durante la creazione concorrente; riprova questa riga.';
          continue;
        }
      }

      creationError = error.message;
      break;
    }

    results.push(createdUsername
      ? { ok: true, firstName, lastName, username: createdUsername, alreadyExists }
      : { ok: false, firstName, lastName, error: creationError });
  }

  return jsonResponse({ results });
});
