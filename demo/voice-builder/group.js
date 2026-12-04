// Repeatable groups of slots (schema.json `groups`): the same steps answered once per member, such
// as several models (deployments) on one machine. Generic: nothing here knows what a member is.
//
// Values are one flat map. Member 0 keeps the plain slot ids, so a session with one member is
// stored exactly as before; member k > 0 stores its answers as `<slot>@<k>`. Every other step is
// shared by all members. The engine works on one member at a time through a projection: the shared
// answers plus that member's answers under the plain ids.
import schema from './schema.json' with { type: 'json' };

export const GROUP = schema.groups?.[0] ?? null;
const MEMBER_SLOTS = new Set(GROUP?.slots ?? []);
export const MAX_MEMBERS = GROUP?.max ?? 1;

export const isMemberSlot = (id) => MEMBER_SLOTS.has(id);
/** Stored key of a member's answer: `model` for member 0, `model@2` for member 2. */
export const keyFor = (id, k = 0) => (k && MEMBER_SLOTS.has(id) ? `${id}@${k}` : id);
/** `model@2` → { id: 'model', k: 2 }; `hw` → { id: 'hw', k: 0 }. */
export function splitKey(key) {
  const m = /^(.+)@(\d+)$/.exec(key);
  return m ? { id: m[1], k: Number(m[2]) } : { id: key, k: 0 };
}
/** Public name of member k ('d0', 'd1', …) and back; plain numbers are accepted too. */
export const memberKey = (k) => `${GROUP?.key ?? 'm'}${k}`;
export function memberIndex(name) {
  const m = /(\d+)$/.exec(String(name ?? ''));
  return m ? Number(m[1]) : null;
}

/** Indices of the members that hold any answer (member 0 always exists), ascending. */
export function membersOf(values) {
  const ks = new Set([0]);
  for (const key of Object.keys(values)) {
    const { id, k } = splitKey(key);
    if (k && MEMBER_SLOTS.has(id)) ks.add(k); // an unknown `garbage@1` is no member
  }
  return [...ks].sort((a, b) => a - b);
}

/** The values as member k sees them: shared answers, and its own answers under the plain ids. */
export function project(values, k = 0) {
  const out = {};
  for (const [key, v] of Object.entries(values)) {
    if (key.includes('@')) continue;
    if (k && MEMBER_SLOTS.has(key)) continue;
    out[key] = v;
  }
  if (k)
    for (const id of MEMBER_SLOTS) {
      const v = values[`${id}@${k}`];
      if (v != null) out[id] = v;
    }
  return out;
}

/** Write member k's projected values (`view`) back into the full values. */
export function embed(full, k, view) {
  const out = {};
  for (const [key, v] of Object.entries(full)) {
    const s = splitKey(key);
    // Kept: other members' own answers. Replaced by the view: shared answers and member k's own.
    const own = MEMBER_SLOTS.has(s.id) ? s.k === k : s.k === 0;
    if (!own) out[key] = v;
  }
  for (const [id, v] of Object.entries(view)) if (v != null) out[keyFor(id, k)] = v;
  return out;
}

/** Remove member k: later members move up one place (member 1 becomes member 0 when k is 0). */
export function removeMember(values, k) {
  const out = {};
  for (const [key, v] of Object.entries(values)) {
    const s = splitKey(key);
    if (!MEMBER_SLOTS.has(s.id)) {
      out[key] = v;
      continue;
    }
    if (s.k === k) continue;
    out[keyFor(s.id, s.k > k ? s.k - 1 : s.k)] = v;
  }
  return out;
}
