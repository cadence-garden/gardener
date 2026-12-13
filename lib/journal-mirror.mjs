import { createHash } from 'node:crypto';

const HASH = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_.@/-]{1,256}$/;
const SCOPE = 'selected-journal-only';
const hash = value => createHash('sha256').update(value, 'utf8').digest('hex');
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
const fail = reason => ({ ok: false, status: 'held', reason, liveCloud: 'unverified' });
const keys = (value, allowed) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => allowed.includes(key));
const id = value => typeof value === 'string' && ID.test(value);
const digest = value => typeof value === 'string' && HASH.test(value);

export function journalContentHash(content) {
  if (typeof content !== 'string') throw new TypeError('Journal content must be a string.');
  return hash(content);
}

function bindingHash(binding) {
  return hash(JSON.stringify([
    binding.journalId, binding.mirrorKey, binding.objectId,
    binding.destination.provider, binding.destination.account, binding.destination.container,
    binding.visibility, binding.authority.reference, binding.authority.scope,
  ]));
}

/** Pure validation only: no filesystem, adapter, provider or content output. */
export function preflightJournalMirror({ binding, journal, previousState = null } = {}) {
  if (!binding || binding.enabled === false) return { ok: true, status: 'disabled', liveCloud: 'unverified' };
  if (!keys(binding, ['enabled', 'journalId', 'mirrorKey', 'objectId', 'destination', 'visibility', 'authority', 'mode', 'revision', 'contentHash'])
      || binding.enabled !== true || !['create', 'update'].includes(binding.mode)
      || ![binding.journalId, binding.mirrorKey, binding.objectId].every(id)
      || !keys(binding.destination, ['provider', 'account', 'container'])
      || !['provider', 'account', 'container'].every(key => id(binding.destination[key]))
      || !id(binding.visibility)
      || !keys(binding.authority, ['confirmed', 'reference', 'scope'])
      || binding.authority.confirmed !== true || !id(binding.authority.reference)
      || binding.authority.scope !== SCOPE) return fail('invalid-binding');
  if (binding.mode === 'update' && (!id(binding.revision) || !digest(binding.contentHash))) return fail('missing-update-precondition');
  if (binding.mode === 'create' && (binding.revision !== undefined || binding.contentHash !== undefined)) return fail('invalid-create-precondition');
  if (!keys(journal, ['journalId', 'changeId', 'committed', 'receipt', 'scope', 'selected', 'content', 'beforeHash', 'afterHash'])
      || journal.journalId !== binding.journalId || !id(journal.changeId) || journal.committed !== true
      || !id(journal.receipt) || journal.scope !== SCOPE || journal.selected !== true
      || typeof journal.content !== 'string' || !digest(journal.beforeHash) || !digest(journal.afterHash)
      || journalContentHash(journal.content) !== journal.afterHash) return fail('invalid-journal-change');
  if (journal.beforeHash === journal.afterHash) return { ok: true, status: 'no-change', liveCloud: 'unverified' };
  const target = bindingHash(binding);
  if (previousState !== null) {
    if (!keys(previousState, ['schemaVersion', 'target', 'objectId', 'changeId', 'desiredHash', 'baseHash', 'baseRevision', 'revision', 'operation', 'phase', 'operationId'])
        || previousState.schemaVersion !== 1 || previousState.target !== target
        || previousState.objectId !== binding.objectId || !id(previousState.changeId)
        || !digest(previousState.desiredHash) || !digest(previousState.operationId)
        || previousState.operationId !== hash(JSON.stringify([target, previousState.changeId, previousState.desiredHash]))
        || !['create', 'update'].includes(previousState.operation)
        || !['pending', 'verified'].includes(previousState.phase)
        || !(previousState.baseHash === null || digest(previousState.baseHash))
        || !(previousState.baseRevision === null || id(previousState.baseRevision))
        || !(previousState.revision === null || id(previousState.revision))
        || (previousState.operation === 'update' && (!previousState.baseHash || !previousState.baseRevision))
        || (previousState.operation === 'create' && (previousState.baseHash !== null || previousState.baseRevision !== null))
        || (previousState.phase === 'verified' && !previousState.revision)) return fail('invalid-state');
    if (previousState.phase === 'pending' && (previousState.changeId !== journal.changeId || previousState.desiredHash !== journal.afterHash)) return fail('unresolved-prior-write');
    if (previousState.changeId === journal.changeId && previousState.desiredHash !== journal.afterHash) return fail('change-identity-conflict');
    if (previousState.phase === 'verified' && previousState.changeId !== journal.changeId && previousState.desiredHash !== journal.beforeHash) return fail('journal-chain-conflict');
  }
  return { ok: true, status: 'ready', target, contentHash: journal.afterHash, liveCloud: 'unverified' };
}

function remoteHash(remote) {
  if (typeof remote.content === 'string') {
    const result = journalContentHash(remote.content);
    if (remote.contentHash !== undefined && remote.contentHash !== result) return null;
    return result;
  }
  return digest(remote.contentHash) ? remote.contentHash : null;
}

function validRemote(remote, binding) {
  return remote && remote.objectId === binding.objectId && remote.mirrorKey === binding.mirrorKey
    && remote.journalId === binding.journalId && remote.visibility === binding.visibility
    && remote.destination?.provider === binding.destination.provider
    && remote.destination?.account === binding.destination.account
    && remote.destination?.container === binding.destination.container
    && id(remote.revision) && remoteHash(remote) !== null;
}

/** Provider-neutral orchestration. All I/O is explicitly injected; never discovers credentials. */
export async function mirrorJournalUpdate({ binding, journal, previousState = null, adapter, persistState } = {}) {
  // Snapshot caller inputs before awaiting untrusted I/O or callbacks.
  try {
    binding = structuredClone(binding);
    journal = structuredClone(journal);
    previousState = structuredClone(previousState);
  } catch { return fail('invalid-input'); }
  const preflight = preflightJournalMirror({ binding, journal, previousState });
  if (preflight.status !== 'ready') return preflight;
  if (!adapter || adapter.capabilities?.conditionalWrites !== true
      || adapter.capabilities?.authoritativeReads !== true
      || adapter.capabilities?.versionHistory !== true
      || typeof adapter.lookup !== 'function' || typeof adapter.read !== 'function'
      || typeof persistState !== 'function') return fail('adapter-unavailable');
  const identity = { destination: binding.destination, objectId: binding.objectId,
    mirrorKey: binding.mirrorKey, journalId: binding.journalId, visibility: binding.visibility };
  const read = () => adapter.read(structuredClone(identity));
  const save = async state => {
    const stateHash = hash(canonical(state));
    try {
      const receipt = await persistState(structuredClone(state), { stateHash });
      return receipt?.saved === true && receipt.stateHash === stateHash;
    } catch { return false; }
  };
  let matches;
  let remote;
  try {
    matches = await adapter.lookup(structuredClone(identity));
    if (matches?.complete !== true || !Array.isArray(matches.objectIds)
        || matches.objectIds.some(value => !id(value))) return fail('lookup-unverified');
    // Preserve every object even when the adapter exposes delete/trash methods.
    if (matches.objectIds.length > 1) return fail('duplicate-mirrors');
    if (matches.objectIds.length === 1 && matches.objectIds[0] !== binding.objectId) return fail('identity-conflict');
    remote = await read();
  } catch { return fail('read-unavailable'); }
  if (remote !== null && !validRemote(remote, binding)) return fail('remote-scope-or-content-unverified');
  if ((remote === null) !== (matches.objectIds.length === 0)) return fail('lookup-read-conflict');
  const desiredHash = journal.afterHash;
  const replay = previousState?.changeId === journal.changeId;
  let state = replay ? previousState : null;
  const finish = async () => {
    try {
      const finalMatches = await adapter.lookup(structuredClone(identity));
      if (finalMatches?.complete !== true || !Array.isArray(finalMatches.objectIds)) return { ...fail('lookup-unverified'), state };
      if (finalMatches.objectIds.length > 1) return { ...fail('duplicate-mirrors'), state };
      if (finalMatches.objectIds.length !== 1 || finalMatches.objectIds[0] !== binding.objectId) return { ...fail('identity-conflict'), state };
    } catch { return { ...fail('lookup-unverified'), state }; }
    const verified = { ...state, phase: 'verified', revision: remote.revision };
    if (!(await save(verified))) return { ...fail('checkpoint-unverified'), state, remoteVerified: true };
    return { ok: true, status: 'verified', state: verified, liveCloud: 'unverified' };
  };
  if (replay && remote && remoteHash(remote) === desiredHash) return finish();
  if (replay && state.phase === 'verified') return fail('remote-drift');
  if (replay && state.operation === 'create') return { ...fail('uncertain-create-preserved'), state };

  if (!state) {
    const operation = previousState?.phase === 'verified' ? 'update' : binding.mode;
    state = {
      schemaVersion: 1, target: preflight.target, objectId: binding.objectId,
      changeId: journal.changeId, desiredHash,
      baseHash: previousState?.desiredHash ?? binding.contentHash ?? null,
      baseRevision: previousState?.revision ?? binding.revision ?? null,
      revision: null, operation, phase: 'pending',
      operationId: hash(JSON.stringify([preflight.target, journal.changeId, desiredHash])),
    };
  }
  if (state.operation === 'create') {
    if (remote !== null || matches.objectIds.length) return fail('existing-object-preserved');
    if (adapter.capabilities?.stableCreateIdentity !== true || typeof adapter.create !== 'function') return fail('safe-create-unavailable');
  } else {
    if (!remote || remote.revision !== state.baseRevision || remoteHash(remote) !== state.baseHash) return { ...fail('stale-revision'), state };
    if (typeof adapter.update !== 'function') return fail('safe-update-unavailable');
  }
  if (!(await save(state))) return { ...fail('checkpoint-unverified'), state };
  let writeFailed = false;
  try {
    const request = { ...structuredClone(identity), content: journal.content, contentHash: desiredHash,
      operationId: state.operationId, preserveHistory: true };
    if (state.operation === 'create') await adapter.create({ ...request, ifAbsent: true });
    else await adapter.update({ ...request, ifRevision: state.baseRevision });
  } catch { writeFailed = true; }
  // A successful transport receipt (or its size) is never content verification.
  // Even an exception may follow an applied write; reconcile the same object first.
  try { remote = await read(); }
  catch { return { ...fail('write-outcome-uncertain'), state }; }
  if (remote !== null && !validRemote(remote, binding)) return { ...fail('readback-unverified'), state };
  if (remote && remoteHash(remote) === desiredHash) return finish();
  return { ...fail(writeFailed ? 'write-outcome-uncertain' : 'readback-mismatch'), state };
}
