// Conditions in schema.json use the research contract's rule-expression format
// (contracts/v1/schemas/ruleset.schema.json): all, any, not, implies, exists, eq, ne, lt, lte, gt,
// gte, in, contains, intersects, subset_of; operands { literal } or { ref }.
//
// The demo's ref scopes:
//   { ref: { scope: 'answer', slot } }           a decided slot value
//   { ref: { scope: 'context', pointer } }       JSON pointer into the derived context (see providers.js)
//   { ref: { scope: 'item', pointer } }          JSON pointer into the option or row being rendered
//   { ref: { scope: 'option', pointer } }        JSON pointer into the option itself (`/recommended`)
//   { ref: { scope: 'changed', slot } }          true when the slot's value changed this turn
//   { ref: { scope: 'changedAny', slot } }       same, for any member of a repeatable group (group.js):
//                                                "users" changed for any model on the machine
//   { ref: { scope: 'catalog', kind, pointer } }   the contract's own scopes (canonical.js): the
//   { ref: { scope: 'selection', kind, pointer } } catalog record or selection of that kind
//
// As in the contract, a missing value is unknown, and unknown is never true: callers treat it as false.
export const UNKNOWN = undefined;

export function pointerGet(root, pointer) {
  if (!pointer || pointer === '/') return root;
  let v = root;
  for (const raw of pointer.split('/').slice(1)) {
    if (v == null) return UNKNOWN;
    v = v[raw.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return v ?? UNKNOWN;
}

function operand(o, env) {
  if (o == null) return UNKNOWN;
  if ('literal' in o) return o.literal;
  const r = o.ref;
  if (!r) throw new Error(`Unsupported operand ${JSON.stringify(o)}`);
  if (r.scope === 'answer') return env.answers?.[r.slot] ?? UNKNOWN;
  if (r.scope === 'changed') return Boolean(env.changed?.has(r.slot));
  if (r.scope === 'changedAny') return Boolean((env.changedAny ?? env.changed)?.has(r.slot));
  if (r.scope === 'context') return pointerGet(env.context, r.pointer);
  if (r.scope === 'item') return pointerGet(env.item, r.pointer);
  if (r.scope === 'option') return pointerGet(env.option, r.pointer);
  if (r.scope === 'catalog') return pointerGet(env.catalog?.[r.kind], r.pointer);
  if (r.scope === 'selection') return pointerGet(env.selection?.[r.kind], r.pointer);
  throw new Error(`Unknown ref scope ${r.scope}`);
}

const same = (a, b) =>
  typeof a === 'number' || typeof b === 'number'
    ? Number(a) === Number(b)
    : String(a) === String(b);
const has = (list, x) => Array.isArray(list) && list.some((y) => same(x, y));

/** true | false | undefined (unknown) */
export function evaluate(e, env) {
  if (e === true || e === false) return e;
  if (e == null) return true;
  switch (e.op) {
    case 'all': {
      const vs = e.args.map((a) => evaluate(a, env));
      return vs.includes(false) ? false : vs.includes(UNKNOWN) ? UNKNOWN : true;
    }
    case 'any': {
      const vs = e.args.map((a) => evaluate(a, env));
      return vs.includes(true) ? true : vs.includes(UNKNOWN) ? UNKNOWN : false;
    }
    case 'not': {
      const v = evaluate(e.arg, env);
      return v === UNKNOWN ? UNKNOWN : !v;
    }
    case 'implies': {
      const a = evaluate(e.if, env);
      return a === false ? true : a === UNKNOWN ? UNKNOWN : evaluate(e.then, env);
    }
    case 'exists': {
      const v = operand(e.value, env);
      return v !== UNKNOWN && v !== null && v !== false;
    }
  }
  const l = operand(e.left, env);
  const r = operand(e.right, env);
  if (l === UNKNOWN || r === UNKNOWN) return UNKNOWN;
  switch (e.op) {
    case 'eq':
      return same(l, r);
    case 'ne':
      return !same(l, r);
    case 'lt':
      return Number(l) < Number(r);
    case 'lte':
      return Number(l) <= Number(r);
    case 'gt':
      return Number(l) > Number(r);
    case 'gte':
      return Number(l) >= Number(r);
    case 'in':
      return has(r, l);
    case 'contains':
      return typeof l === 'string' ? l.includes(r) : has(l, r);
    case 'intersects':
      return Array.isArray(l) && l.some((x) => has(r, x));
    case 'subset_of':
      return Array.isArray(l) && l.every((x) => has(r, x));
  }
  throw new Error(`Unknown op ${e.op}`);
}

export const holds = (e, env) => evaluate(e, env) === true;
