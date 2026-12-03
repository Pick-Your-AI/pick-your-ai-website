// The research contract's engine rules, evaluated on the demo catalog. Whether an inference engine
// can run a file on a machine is decided by the published rules in
// contracts/v1/baseline/core-ruleset.json (read as data, never copied or edited), with the
// contract's three-valued outcomes: pass, fail, unknown (and skipped when a rule does not apply).
// An engine counts as able to run a file only when every one of these rules passes; unknown is
// never a pass. The catalog's runtime relation (estimator.js `runs`: MLX only on Metal) can only
// narrow that further, never admit what the contract rules do not.
import ruleset from '../../contracts/v1/baseline/core-ruleset.json' with { type: 'json' };
import { evaluate, UNKNOWN } from './expressions.js';

/** The contract rules about an engine and the file and machine it runs (by id). */
export const ENGINE_RULE_IDS = ['rule.engine.model.format', 'rule.engine.accelerator.backend'];
const RULES = ENGINE_RULE_IDS.map((id) => {
  const rule = ruleset.rules.find((r) => r.id === id);
  if (!rule) throw new Error(`Contract rule ${id} is missing from core-ruleset.json`);
  return rule;
});

// An empty or missing list is not known, so a rule reading it is unknown rather than failed.
const known = (list) => (list?.length ? [...new Set(list)] : UNKNOWN);

/** The catalog records as the contract's catalog and selection scopes see them. */
function envOf(engine, format, hw) {
  const runtimes = engine.runtimes ?? [{ formats: engine.formats, backends: engine.backends }];
  return {
    catalog: {
      deployment_mode: { spec: { mode: 'self_hosted' } },
      model: { spec: { model_formats: known(format ? [format] : []) } },
      inference_engine: {
        id: engine.id,
        spec: {
          model_formats: known(runtimes.flatMap((r) => r.formats ?? [])),
          backends: known(runtimes.flatMap((r) => r.backends ?? [])),
        },
      },
      accelerator: { spec: { backends: known(hw.backends ?? (hw.backend ? [hw.backend] : [])) } },
    },
    selection: { inference_engine: { id: engine.id } },
  };
}

/** Each engine rule's outcome for this engine, file format and machine. */
export function engineOutcomes(engine, format, hw) {
  const env = envOf(engine, format, hw);
  return RULES.map((rule) => {
    const applies = evaluate(rule.applies_when, env);
    const result =
      applies === true ? evaluate(rule.assert, env) : applies === false ? null : UNKNOWN;
    return {
      ruleId: rule.id,
      outcome:
        result === null ? 'skipped' : result === UNKNOWN ? 'unknown' : result ? 'pass' : 'fail',
    };
  });
}

const passed = new Map();
/** Every engine rule passes (or does not apply): the contract admits this engine here. */
export function engineRulesPass(engine, format, hw) {
  const key = `${engine.id}|${format}|${(hw.backends ?? [hw.backend]).join(',')}`;
  if (!passed.has(key))
    passed.set(
      key,
      engineOutcomes(engine, format, hw).every((o) => ['pass', 'skipped'].includes(o.outcome)),
    );
  return passed.get(key);
}
