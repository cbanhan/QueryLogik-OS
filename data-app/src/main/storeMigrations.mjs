export function migrateModelChoicesToOpus5(data) {
  if (data.modelChoicesMigratedToOpus5) return false

  // Opus 4.8 is selectable again. Keep this legacy marker migration as a
  // no-op so stores that predate the marker preserve their saved choice.
  data.modelChoicesMigratedToOpus5 = true
  return true
}

export function migrateModelChoicesToSonnet5(data) {
  let changed = !data.modelChoicesDefaultMigratedToSonnet5

  if (data.modelChoices && typeof data.modelChoices === 'object' && !Array.isArray(data.modelChoices)) {
    const nextModelChoices = { ...data.modelChoices }
    for (const [key, model] of Object.entries(nextModelChoices)) {
      if (model === 'claude-sonnet-4-6') {
        nextModelChoices[key] = 'claude-sonnet-5'
        changed = true
      }
    }
    data.modelChoices = nextModelChoices
  }

  data.modelChoicesDefaultMigratedToSonnet5 = true
  return changed
}

const LEGACY_PRODUCT_LICENSE_FIELDS = [
  'licenseKey',
  'licenseKeyEncrypted',
  'licenseActivationId',
  'licenseLastValidatedAt'
]

export function removeLegacyProductLicenseState(data) {
  let changed = !data.productLicenseStateRemoved

  for (const field of LEGACY_PRODUCT_LICENSE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(data, field)) changed = true
    delete data[field]
  }
  data.productLicenseStateRemoved = true
  return changed
}
