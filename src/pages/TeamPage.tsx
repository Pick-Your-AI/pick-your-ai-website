/*
 * Team. Approved contributor profiles, loaded live from the Pick Your AI Discord bridge when the page
 * opens (see src/data/team.ts). Members write their own profile in Discord with `/profile`; an
 * organization owner or a Marketing lead approves it before it appears here.
 *
 * Everything in a card is member-written text, rendered as text. Links open in a new tab without a
 * referrer, and only http(s) links and https photos are shown.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { EmptyState, ErrorState, Loading } from '../components/feedback';
import { Icon } from '../components/icon';
import { PageHeader } from '../components/layout';
import {
  fetchTeam,
  initials,
  isRetryableTeamError,
  LINK_LABELS,
  type TeamMember,
} from '../data/team';
import '../styles/team.css';

function Avatar({ member }: { member: TeamMember }) {
  // A photo that fails to load (host down, removed, blocked) falls back to the initials.
  const [failed, setFailed] = useState(false);
  if (member.photo && !failed)
    return (
      <img
        className="team-photo"
        src={member.photo}
        alt=""
        width={96}
        height={96}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  return (
    <span className="team-photo team-placeholder" aria-hidden="true">
      {initials(member.name)}
    </span>
  );
}

function MemberCard({ member }: { member: TeamMember }) {
  const { contributions, outside, funFact } = member.highlights;
  const headingId = `team-${member.id}`;
  return (
    <article className="team-card" aria-labelledby={headingId}>
      <div className="team-card-head">
        <Avatar member={member} />
        <div>
          <h2 id={headingId}>{member.name}</h2>
          {member.role ? <p className="team-role">{member.role}</p> : null}
        </div>
      </div>
      {member.teams.length ? (
        <ul className="team-tags" aria-label="Teams">
          {member.teams.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      ) : null}
      {member.bio ? <p className="team-bio">{member.bio}</p> : null}
      {contributions.length || outside || funFact ? (
        <dl className="team-highlights">
          {contributions.length ? (
            <div>
              <dt>Contributions</dt>
              <dd>
                <ul>
                  {contributions.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null}
          {outside ? (
            <div>
              <dt>Outside Pick Your AI</dt>
              <dd>{outside}</dd>
            </div>
          ) : null}
          {funFact ? (
            <div>
              <dt>Fun fact</dt>
              <dd>{funFact}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {member.links.length ? (
        <ul className="team-links" aria-label={`${member.name} elsewhere`}>
          {member.links.map((l) => (
            <li key={l.key}>
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                {LINK_LABELS[l.key]}
                <Icon name="arrow-up-right" />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

export default function TeamPage({
  load = () => fetchTeam(),
}: {
  load?: () => ReturnType<typeof fetchTeam>;
}) {
  const q = useQuery({
    queryKey: ['team'],
    queryFn: load,
    staleTime: 5 * 60_000,
    retry: (count, error) => count < 1 && isRetryableTeamError(error),
  });
  return (
    <div className="app-page">
      <PageHeader breadcrumb="TEAM" eyebrow="THE PEOPLE" title="Meet the team">
        The volunteers building Pick Your AI. Each profile is written by the member and approved
        before it appears here.
      </PageHeader>
      <div className="container team-content">
        {q.isPending ? (
          <Loading label="Loading the team…" />
        ) : q.isError ? (
          <ErrorState
            title="The team list didn't load"
            error={q.error}
            onRetry={isRetryableTeamError(q.error) ? () => void q.refetch() : undefined}
          />
        ) : q.data.members.length === 0 ? (
          <EmptyState title="No profiles yet">
            Contributors can add theirs from the Pick Your AI Discord server.{' '}
            <Link to="/about">Learn about the project</Link>.
          </EmptyState>
        ) : (
          <div className="team-grid">
            {q.data.members.map((m) => (
              <MemberCard key={m.id} member={m} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
