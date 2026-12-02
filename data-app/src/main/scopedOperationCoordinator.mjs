export function createScopedOperationCoordinator() {
  const pendingByScope = new Map()

  return {
    run(scopeKey, operation) {
      const pending = pendingByScope.get(scopeKey)
      if (pending) return pending

      let trackedPromise
      trackedPromise = (async () => {
        try {
          return await operation()
        } finally {
          if (pendingByScope.get(scopeKey) === trackedPromise) {
            pendingByScope.delete(scopeKey)
          }
        }
      })()
      pendingByScope.set(scopeKey, trackedPromise)
      return trackedPromise
    }
  }
}
