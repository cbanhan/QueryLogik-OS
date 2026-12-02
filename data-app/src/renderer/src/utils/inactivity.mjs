export const CONNECTION_IDLE_MS = 60 * 60 * 1000

// Wall-clock time includes sleep. Check expiry before accepting wake-up input.
export function createInactivityTracker(onExpire, now = Date.now, timeoutMs = CONNECTION_IDLE_MS) {
  let lastActivity = now()
  let expired = false
  function check() {
    if (timeoutMs !== null && !expired && now() - lastActivity >= timeoutMs) {
      expired = true
      onExpire()
    }
    return expired
  }
  return {
    check,
    activity() { if (!check()) lastActivity = now() }
  }
}
