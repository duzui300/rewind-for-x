(() => {
  'use strict';

  function defaultSleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function createActionQueue({
    execute,
    delayRange = [1500, 2800],
    sleep = defaultSleep,
    rand = Math.random,
    onProgress = () => {},
    onItemSuccess = () => {},
  }) {
    let state = {
      status: 'idle',
      total: 0,
      completed: 0,
      succeeded: 0,
      failed: 0,
      currentLabel: '',
      error: '',
      results: [],
    };
    let cancelRequested = false;

    function snapshot() {
      return {
        ...state,
        results: state.results.map((r) => ({ ...r })),
      };
    }

    function emit() {
      onProgress(snapshot());
    }

    function nextDelay() {
      const [min, max] = delayRange;
      if (max <= min) return Math.max(0, min);
      return Math.round(min + rand() * (max - min));
    }

    async function run(tasks) {
      if (state.status === 'running') {
        return { ok: false, error: 'queue_busy', state: snapshot() };
      }
      const list = Array.isArray(tasks) ? tasks : [];
      cancelRequested = false;
      state = {
        status: list.length ? 'running' : 'done',
        total: list.length,
        completed: 0,
        succeeded: 0,
        failed: 0,
        currentLabel: '',
        error: '',
        results: [],
      };
      emit();
      if (!list.length) return { ok: true, state: snapshot() };

      for (let i = 0; i < list.length; i++) {
        if (cancelRequested) {
          state.status = 'cancelled';
          state.currentLabel = '';
          emit();
          return { ok: false, state: snapshot() };
        }

        const task = list[i];
        state.currentLabel = task.label || task.id || '';
        emit();

        let res;
        try {
          res = await execute(task);
        } catch (e) {
          res =
            e?.name === 'AbortError'
              ? { ok: false, status: 0, error: 'aborted', aborted: true }
              : { ok: false, status: 0, error: String(e?.message || e || 'unknown_error'), network: true };
        }

        if (res?.aborted) {
          state.status = 'cancelled';
          state.currentLabel = '';
          emit();
          return { ok: false, state: snapshot() };
        }

        const status = Number(res?.status || 0);
        if (res?.ok) {
          state.succeeded++;
          state.completed++;
          state.results.push({ id: task.id, kind: task.kind, ok: true, status });
          try {
            await onItemSuccess(task, res);
          } catch {}
        } else if (res?.network) {
          state.failed++;
          state.completed++;
          state.status = 'network_error';
          state.error = res?.error || 'Network error';
          state.currentLabel = '';
          state.results.push({ id: task.id, kind: task.kind, ok: false, status, error: state.error });
          emit();
          return { ok: false, state: snapshot() };
        } else if (status === 429) {
          state.failed++;
          state.completed++;
          state.status = 'rate_limited';
          state.error = res?.error || 'HTTP 429 rate limited by X';
          state.currentLabel = '';
          state.results.push({ id: task.id, kind: task.kind, ok: false, status, error: state.error });
          emit();
          return { ok: false, state: snapshot() };
        } else if (status === 401 || status === 403) {
          state.failed++;
          state.completed++;
          state.status = 'auth_error';
          state.error = res?.error || `HTTP ${status} session auth error`;
          state.currentLabel = '';
          state.results.push({ id: task.id, kind: task.kind, ok: false, status, error: state.error });
          emit();
          return { ok: false, state: snapshot() };
        } else {
          state.failed++;
          state.completed++;
          const err = res?.error || `HTTP ${status || 'error'}`;
          state.results.push({ id: task.id, kind: task.kind, ok: false, status, error: err });
        }

        emit();

        if (i + 1 < list.length && !cancelRequested) {
          const waitMs = nextDelay();
          if (waitMs > 0) await sleep(waitMs);
        }
      }

      state.status = cancelRequested ? 'cancelled' : 'done';
      state.currentLabel = '';
      emit();
      return { ok: state.status === 'done' && state.failed === 0, state: snapshot() };
    }

    function cancel() {
      if (state.status === 'running') {
        cancelRequested = true;
      }
    }

    return {
      run,
      cancel,
      getState: snapshot,
    };
  }

  function evaluateGraphqlResponse(httpStatus, json, opName) {
    if (httpStatus === 429) return { ok: false, status: 429, error: 'HTTP 429 rate limited' };
    if (httpStatus === 401 || httpStatus === 403) return { ok: false, status: httpStatus, error: `HTTP ${httpStatus}` };
    if (httpStatus < 200 || httpStatus >= 300) return { ok: false, status: httpStatus, error: `HTTP ${httpStatus}` };

    const errs = Array.isArray(json?.errors) ? json.errors : [];
    if (errs.length > 0) {
      const codes = errs.map((e) => Number(e?.code ?? e?.extensions?.code ?? 0));
      const msg = errs.map((e) => e?.message || `code ${e?.code ?? e?.extensions?.code}`).join('; ');
      if (codes.some((c) => c === 88 || c === 429)) {
        return { ok: false, status: 429, error: `GraphQL rate limit: ${msg}` };
      }
      if (codes.some((c) => c === 32 || c === 64 || c === 326 || c === 353)) {
        return { ok: false, status: 401, error: `GraphQL auth error: ${msg}` };
      }
      return { ok: false, status: 200, error: `GraphQL error: ${msg}` };
    }

    if (opName === 'DeleteBookmark') {
      const val = json?.data?.tweet_bookmark_delete;
      if (val !== 'Done') {
        return { ok: false, status: 200, error: `Unconfirmed DeleteBookmark result: ${String(val)}` };
      }
    }
    return { ok: true, status: httpStatus, data: json };
  }

  function evaluateUnfollowResponse(httpStatus, json, expected = {}) {
    if (httpStatus === 429) return { ok: false, status: 429, error: 'HTTP 429 rate limited' };
    if (httpStatus === 401 || httpStatus === 403) return { ok: false, status: httpStatus, error: `HTTP ${httpStatus}` };
    if (httpStatus < 200 || httpStatus >= 300) return { ok: false, status: httpStatus, error: `HTTP ${httpStatus}` };

    const errs = Array.isArray(json?.errors) ? json.errors : [];
    if (errs.length > 0) {
      const codes = errs.map((e) => Number(e?.code ?? e?.extensions?.code ?? 0));
      const msg = errs.map((e) => e?.message || `code ${e?.code ?? e?.extensions?.code}`).join('; ');
      if (codes.some((c) => c === 88 || c === 429)) {
        return { ok: false, status: 429, error: `Unfollow rate limit: ${msg}` };
      }
      if (codes.some((c) => c === 32 || c === 64 || c === 326 || c === 353)) {
        return { ok: false, status: 401, error: `Unfollow auth error: ${msg}` };
      }
      return { ok: false, status: 200, error: `Unfollow error: ${msg}` };
    }

    const uid = String(json?.id_str || json?.id || '');
    const handle = String(json?.screen_name || '').replace(/^@/, '');
    const wantUid = String(expected.userId || '');
    const wantHandle = String(expected.handle || '').replace(/^@/, '');
    if (!uid && !handle) return { ok: false, status: 200, error: 'Unconfirmed unfollow response' };
    if (wantUid && uid && uid !== wantUid) {
      return { ok: false, status: 200, error: 'Unfollow response did not match the requested user' };
    }
    if (wantHandle && handle && handle.toLowerCase() !== wantHandle.toLowerCase()) {
      return { ok: false, status: 200, error: 'Unfollow response did not match the requested user' };
    }
    if (wantUid && !uid && (!wantHandle || handle.toLowerCase() !== wantHandle.toLowerCase())) {
      return { ok: false, status: 200, error: 'Unconfirmed unfollow response' };
    }
    if (wantHandle && !handle && !wantUid) {
      return { ok: false, status: 200, error: 'Unconfirmed unfollow response' };
    }
    return { ok: true, status: httpStatus, data: json };
  }

  const api = { createActionQueue, evaluateGraphqlResponse, evaluateUnfollowResponse };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { actions: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
