import { Link } from 'react-router';
import { PartsHead } from '../../components/PartsHead';
import { Loading } from '../../components/feedback';

/*
 * The line under the h1 states the payoff, not the caveat. The synthetic-data warning is carried by
 * the standing demo banner on every route, and repeated at each point of claim (the table foot, the
 * monthly figure, the export envelope), so repeating it here would only pre-empt the reason to stay.
 * No numeral: `coverage()` needs five kinds in API mode and up to eight when self-hosted or hybrid.
 */
export const BUILDER_DESCRIPTION =
  'Make the required choices and you have a stack: what it costs, what conflicts, and the rule behind every verdict.';

/** Keep the page identity visible while either editor code or build data loads. */
export function BuilderLoading() {
  return (
    <div className="app-page parts-page">
      <div className="container">
        <PartsHead
          crumbs={
            <>
              <Link to="/">Pick Your AI</Link> <span>/</span> Builder
            </>
          }
          title="Choose your parts"
          description={BUILDER_DESCRIPTION}
        />
        <Loading label="Loading the parts register…" />
      </div>
    </div>
  );
}
