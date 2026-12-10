// One key per company: capitals, spaces, punctuation and a Ltd / Limited /
// plc / LLC / UC / DAC ending don't make a different company. Pure, so the
// phone can use it to say "already on the list as …".
export function companyKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+(ltd|limited|plc|llc|uc|dac|co)$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
