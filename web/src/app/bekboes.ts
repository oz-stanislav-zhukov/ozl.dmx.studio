// Canonical identity check for the BEKBOES DW-8BLL 18CH fixture.
// The catalog name may vary in separators/case, so matching is done on a
// normalized form. Only this canonical profile gets the motor parking
// control; do not widen it to other fixtures without operator validation.
export function isCanonicalBekboes(profileName: string | undefined): boolean {
  if (!profileName) return false
  const normalized = profileName.toLowerCase().replace(/[\s_-]+/g, '')
  return normalized.includes('bekboes') && normalized.includes('dw8bll')
}