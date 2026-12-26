/*
 * Privacy and terms. The plain-language preview notice covers browser storage and the optional
 * API configuration without assuming a deployed service or its retention policy.
 */
import { Link } from 'react-router';
import { PageHeader } from '../components/layout';
import { Notice } from '../components/feedback';
import { teamApiUrl } from '../data/team';
import { CrmConsentControl } from '../components/crm';
import { CRM_ORIGIN } from '../lib/crm-tracking';

const TEAM_HOST = new URL(teamApiUrl()).host;
const CRM_HOST = new URL(CRM_ORIGIN).host;

const SITE_REPO = 'https://github.com/Pick-Your-AI/pick-your-ai-website';
const ORG_URL = 'https://github.com/Pick-Your-AI';
const ORG_REPO = 'https://github.com/Pick-Your-AI/.github';
const NEUTRALITY_DRAFT =
  'https://github.com/Pick-Your-AI/pick-your-ai-sustainability/blob/main/docs/policies/vendor-neutrality-and-sponsorship-ethics-draft.md';

export default function LegalPage() {
  return (
    <div className="app-page">
      <PageHeader compact breadcrumb="LEGAL" eyebrow="LEGAL" title="Privacy and terms">
        A plain-language notice for the Pick Your AI preview. Last updated{' '}
        <time dateTime="2026-12-24">2026-12-24</time>.
      </PageHeader>
      <div className="container legal-content">
        <Notice title="Preview notice.">
          This page describes how the preview works today. It will be revised before the site uses
          real catalog data or adds any feature that changes what is collected.
        </Notice>

        <section className="method-chapter" aria-labelledby="privacy">
          <div className="chapter-index">01 / PRIVACY</div>
          <h2 id="privacy">Privacy</h2>
          <ul className="legal-list">
            <li>
              <strong>No accounts.</strong> You do not sign up or sign in.
            </li>
            <li>
              <strong>No cookies, analytics or trackers by default.</strong> The site loads no
              analytics, advertising or third-party scripts unless you turn on CRM recognition,
              described below. Typefaces are self-hosted.
            </li>
            <li>
              <strong>Browser storage and API requests.</strong> By default, builds are saved in
              this browser. Preferences such as the colour theme also use browser storage under keys
              starting with <code className="mono">pyai.</code>. In API mode, build identifiers,
              revisions and analysis parameters are sent to the configured API, which may use
              another origin. When remote build saving is enabled, complete build snapshots are also
              sent there. Clearing your site data removes browser-stored copies, preferences and the
              local list used by My Builds. In remote-saving mode, any remaining API-stored builds
              will disappear from My Builds and cannot be rediscovered there without a separately
              retained build ID or share link. Clearing browser data does not request deletion of
              those builds from the API.
            </li>
            <li>
              <strong>Team page.</strong> Opening the{' '}
              <Link className="text-link" to="/team">
                Team page
              </Link>{' '}
              loads approved member profiles and photos from the Pick Your AI Discord bot, which
              runs on Cloudflare Workers at <code className="mono">{TEAM_HOST}</code>. Like any web
              host, it can observe connection metadata such as your IP address and user agent. The
              request sends no cookies, builds or preferences. No other page contacts it.
            </li>
            <li>
              <strong>Share links carry the build in the URL fragment</strong> (the part after{' '}
              <code className="mono">#</code>). Browsers do not send the fragment to the server, so
              the build is only visible to people you give the link to.
            </li>
            <li>
              <strong>Server logs.</strong> Like most websites, the hosting provider&apos;s web
              servers may record standard request logs, such as IP address, user agent, requested
              page and time, for operation and security. If API mode uses a separately operated API
              host, that host can also observe connection and request metadata, including the client
              IP address and requested API routes, and may log it. This notice does not assert a
              particular retention policy for either host.
            </li>
            <li id="crm">
              <strong>Optional CRM recognition.</strong> Off unless you turn it on. If you arrive
              from one of our emails, the site asks once whether it may load the script of our CRM
              (Mautic, at <code className="mono">{CRM_HOST}</code>). If you allow it, that script
              sets cookies and browser storage, records the pages you visit on this site, and can
              show a short note meant for you. Pages opened from a share link are not recorded, so a
              shared build stays in your browser. The CRM links these visits to the contact record
              we hold for you, which is how we know what to show. Turning it off stops the script
              from the next page load and removes what it stored on this site. Forms and pages on{' '}
              <code className="mono">{CRM_HOST}</code> have their own{' '}
              <a className="text-link" href={`${CRM_ORIGIN}/privacy`}>
                privacy notice for contacts
              </a>
              .
              <CrmConsentControl />
            </li>
          </ul>
        </section>

        <section className="method-chapter" aria-labelledby="terms">
          <div className="chapter-index">02 / TERMS OF USE</div>
          <h2 id="terms">Terms of use</h2>
          <ul className="legal-list">
            <li>
              The preview is provided <strong>as is, without warranty</strong> of any kind. It may
              change or be unavailable at any time.
            </li>
            <li>
              The demo data is <strong>synthetic</strong>. Nothing on the site is advice, a
              recommendation, a price quote or a statement about a real product. Verify anything
              important with the relevant vendor before you rely on it.
            </li>
            <li>
              Pick Your AI is independent. Naming a vendor or product in future catalog data does
              not imply any affiliation, sponsorship or endorsement.
            </li>
            <li>
              The website source code is available under the{' '}
              <a className="text-link" href={`${SITE_REPO}/blob/main/LICENSE`}>
                MIT licence
              </a>
              .
            </li>
          </ul>
        </section>

        <section className="method-chapter" aria-labelledby="discord-bot">
          <div className="chapter-index">03 / DISCORD BOT</div>
          <h2 id="discord-bot">Pick Your AI Sync (Discord bot)</h2>
          <p>
            Pick Your AI Sync runs only in the Pick Your AI Discord server. It keeps the
            server&apos;s roles, categories and channels in step with the teams of the{' '}
            <a className="text-link" href={ORG_URL}>
              Pick-Your-AI GitHub organization
            </a>
            , and grants contributors access as they join teams. It cannot be added to other
            servers.
          </p>

          <h3 id="discord-bot-privacy">Bot privacy</h3>
          <ul className="legal-list">
            <li>
              <strong>What it uses.</strong> Your Discord user ID, username and server roles, your
              GitHub username and the organization teams you belong to, and the link between your
              Discord and GitHub accounts.
            </li>
            <li>
              <strong>What it does not read.</strong> The bot does not read direct messages, voice,
              or your other Discord servers. It reads message content only in threads of the
              #resources channel (to check links, below), and, for /search, in pinned messages of
              non-sensitive channels and in public knowledge channels that maintainers have
              explicitly added to the search allowlist (none by default). Regular chat anywhere else
              is never archived or logged.
            </li>
            <li>
              <strong>/search.</strong> The /search command looks things up in a search index the
              bot keeps in Cloudflare D1 and can rebuild at any time. The index holds Pick Your AI
              GitHub documentation; for #resources, each curated link&apos;s address, the fetched
              page&apos;s title, description and a short excerpt, and the thread name; channel and
              thread names and pinned messages from non-sensitive channels; and messages from
              allowlisted public knowledge channels only. It never indexes &quot;Still missing&quot;
              status posts or lead, moderator, owner, internal or other sensitive channels. A
              message deleted in Discord is removed from the index immediately; deleted channels and
              threads, unpinned messages and channels taken off the allowlist drop out at the next
              hourly sync. Cloudflare keeps restorable backups of the index for up to 30 days, after
              which removed entries are gone.
            </li>
            <li>
              <strong>How /search answers.</strong> Replies are private (only you see them) and show
              only what you can already open in Discord and GitHub. Search is deterministic: no AI
              model sees your query or the matched text. Raw queries are never logged; a query is
              kept for 15 minutes so you can page through results, and is deleted within the hour
              after that.
            </li>
            <li>
              <strong>#resources links.</strong> In #resources threads the bot reads each post to
              find its links. It removes posts without a link, and posts whose link is broken or
              belongs in another thread. It fetches each linked page and sends the page&apos;s
              address, title and a short excerpt, with the thread names, to TypeSafe, whose Jev
              model judges whether the link fits the thread. The text of your post is never stored
              or logged; only the link details above, with the thread name, go into the /search
              index. The links wait in a queue for at most a day until they are checked.
            </li>
            <li>
              <strong>How links are made.</strong> A Discord account is linked to a GitHub username
              only when it was given by you, or confirmed by you or an organization maintainer. An
              unconfirmed link never grants access.
            </li>
            <li>
              <strong>What it posts.</strong> Each team channel may have one pinned post listing the
              GitHub usernames of team members who are not in the server or not linked yet. It never
              posts Discord usernames, real names or contact details, and it does not ping anyone.
            </li>
            <li>
              <strong>Where data is kept.</strong> Links are stored as an encrypted GitHub Actions
              secret and in maintainers&apos; private configuration, never in a public repository.
              Run logs record counts, not names. Data is not sold, shared for advertising or used to
              train models.
            </li>
            <li>
              <strong>Removal.</strong> When you leave a GitHub team the bot removes the matching
              role. To have your link deleted, message an organization maintainer in Discord. The
              bot only manages roles it created for GitHub teams; other roles are left alone.
            </li>
          </ul>

          <h3 id="discord-bot-terms">Bot terms</h3>
          <ul className="legal-list">
            <li>
              Roles and channel access mirror GitHub team membership. Team membership is decided on
              GitHub by the organization&apos;s maintainers, not by the bot.
            </li>
            <li>
              Once the production bot is enabled, <strong>Pick Your AI Noise</strong> only allows
              server-muting or voice-disconnecting members currently listed by a server Admin or
              Moderator; adding or removing a member takes effect immediately, and listed members
              remain subject to server moderation rules.
            </li>
            <li>
              Use of the server and the bot is subject to Discord&apos;s Terms of Service and the{' '}
              <a className="text-link" href={`${ORG_REPO}/blob/main/CODE_OF_CONDUCT.md`}>
                Pick Your AI Code of Conduct
              </a>
              .
            </li>
            <li>
              The bot is provided <strong>as is, without warranty</strong>, may change or stop at
              any time, and is not for use outside the Pick Your AI server.
            </li>
          </ul>

          <h3 id="discord-noise-bot">Pick Your AI Noise (voice allowlist bot)</h3>
          <p>
            Pick Your AI Noise is a single-purpose voice control bot running on Cloudflare Workers
            at <code className="mono">noise.pickyour.ai</code> for the Pick Your AI Discord server.
            Once the production bot is enabled, Server Admins and Moderators maintain an allowlist
            of members whom anyone in the server may server-mute or disconnect from voice—and nobody
            else.
          </p>
          <ul className="legal-list">
            <li>
              <strong>What it stores.</strong> Strictly partitioned by Discord server ID in
              Cloudflare D1: the active allowlist (<code className="mono">noise_targets</code>:
              listed user ID, adding Admin/Moderator user ID, timestamp, and optional short note),
              an audit log (<code className="mono">action_audit</code>: action type, invoking user
              ID, target user ID, optional reason, outcome, Discord HTTP status, and timestamp), and
              short-lived cooldown counters (<code className="mono">rate_limits</code>).
            </li>
            <li>
              <strong>How long records are kept.</strong> Active allowlist entries remain until
              removed. Audit log entries older than <strong>90 days</strong> are pruned on the next
              daily cleanup or sooner on a write. A separate cap limits the audit log to
              <strong> 1,000</strong> entries per server. Cooldown counters expire automatically
              within minutes. Cloudflare D1 backups can retain recoverable copies for up to 30 days
              after a row is actually deleted.
            </li>
            <li>
              <strong>What it does not access.</strong> The bot runs without a Gateway WebSocket or
              privileged intents (<code className="mono">MESSAGE_CONTENT</code>,{' '}
              <code className="mono">GUILD_MEMBERS</code>, and{' '}
              <code className="mono">GUILD_PRESENCES</code> are all off). It never reads messages or
              direct messages, never captures or processes voice audio, never kicks, bans, times
              out, or edits roles or channels, and never sends data to AI models or sells or trains
              on data.
            </li>
            <li>
              <strong>Logs and audit trail.</strong> Cloudflare Workers invocation logs and traces
              are disabled and query strings are redacted so Discord interaction tokens are never
              logged. The bot sends an attribution reason with eligible requests using{' '}
              <code className="mono">X-Audit-Log-Reason</code>. Discord can merge disconnects into
              one native Server Audit Log entry and keep only the first reason. Discord keeps its
              native audit entries for 45 days.
            </li>
            <li>
              <strong>Removal and record deletion.</strong> Once the production bot is enabled,
              Server Admins and Moderators can remove any member at any time with{' '}
              <code className="mono">/noise-admin remove</code>, immediately revoking voice
              mute/disconnect access. To ask to be taken off the list, or to ask for your stored
              allowlist and audit records in the bot&apos;s D1 database to be deleted, message a
              server moderator or organization maintainer in Discord.
            </li>
          </ul>
        </section>

        <section className="method-chapter" aria-labelledby="neutrality">
          <div className="chapter-index">04 / NEUTRALITY AND CONFLICTS</div>
          <h2 id="neutrality">Neutrality and conflict-of-interest policy</h2>
          <ul className="legal-list">
            <li>
              <strong>No paid placement.</strong> Listing order, scores, compatibility results and
              comparison eligibility never depend on money, free credits or other support.
            </li>
            <li>
              <strong>We do not sell models.</strong> Pick Your AI does not sell models and carries
              no affiliate links, referral links or tracking.
            </li>
            <li>
              <strong>Separate acknowledgment for support.</strong> Any future sponsorship or grant
              support is acknowledged separately from catalog rankings, scores and compatibility
              results.
            </li>
            <li>
              <strong>Team-linked providers.</strong> Any provider linked to a Pick Your AI team
              member is listed and checked by the same rules and evidence requirements as every
              other provider, with the linked member recused from decisions on that provider&apos;s
              record.
            </li>
            <li>
              <strong>Disclosed relationships.</strong> Because the catalog currently runs on
              synthetic demo data, no real provider listings or per-listing disclosures are
              published yet. Once real catalog data is introduced, any team-linked relationship (for
              example VerdantBloom if listed) will be disclosed both on the provider&apos;s listing
              and in this register.
            </li>
            <li>
              <strong>Policy status.</strong> This summary reflects the{' '}
              <a className="text-link" href={NEUTRALITY_DRAFT}>
                vendor neutrality and sponsorship ethics draft
              </a>
              , which is proposed and not yet formally adopted.
            </li>
          </ul>
        </section>

        <section className="method-chapter" aria-labelledby="contact">
          <div className="chapter-index">05 / CONTACT</div>
          <h2 id="contact">Contact</h2>
          <p>
            For questions about this notice, open an issue on{' '}
            <a className="text-link" href={`${SITE_REPO}/issues`}>
              the website&apos;s GitHub issue tracker
            </a>
            . Please do not post personal information there.
          </p>
        </section>
      </div>
    </div>
  );
}
