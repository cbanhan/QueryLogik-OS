// Build-time settings only. Installed apps never select an edition from environment variables.
export function validateDistribution(config) {
  if (!config || !['official', 'community'].includes(config.edition)) throw new Error('Invalid distribution')
  const community = config.edition === 'community'
  const expected = community
    ? { name: 'QueryLogik Community', appId: 'com.querylogik.community', userData: 'querylogik-community' }
    : { name: 'QueryLogik', appId: 'com.querylogik.app', userData: 'querylogik' }
  for (const [key, value] of Object.entries(expected)) {
    if (config[key] !== value) throw new Error(`Invalid distribution ${key}`)
  }
  if (community && (config.updateUrl !== null || config.reportUrl !== null)) {
    throw new Error('Community builds cannot use managed services')
  }
  if (!community && (!config.updateUrl?.startsWith('https://') || !config.reportUrl?.startsWith('https://'))) {
    throw new Error('Official builds require HTTPS service URLs')
  }
  return Object.freeze({ ...config, managedServices: !community })
}

export function updateCapability(distribution, isPackaged) {
  return distribution.managedServices && isPackaged
}
