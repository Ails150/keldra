// The fields the superadmin instance configuration screen shows and edits.
export const SHOWN_CONFIG_FIELDS = ["terminology", "escalation_cadences", "gate_structure", "blocker_taxonomy", "sequence"] as const;

/** Apply only the shown fields from `incoming` on top of the existing settings. Pure. */
export function mergeShownFields(existing: Record<string, unknown> | null | undefined, incoming: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(existing ?? {}) };
  for (const k of SHOWN_CONFIG_FIELDS) if (Object.prototype.hasOwnProperty.call(incoming, k)) merged[k] = incoming[k];
  return merged;
}
