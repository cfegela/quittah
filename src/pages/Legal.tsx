import type { ReactNode } from "react";
import { Link } from "../router";

// Edit these when the operator's legal details change.
const OPERATOR = "Simplah Software";
const OPERATOR_URL = "https://simplah.com";
const CONTACT_EMAIL = "privacy@quittah.com";
const EFFECTIVE_DATE = "January 2, 2027";
const MIN_AGE = 21;

function Mail() {
  return <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
}

function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="legal-page">
      <header className="topbar">
        <Link href="/" className="brand">
          <img src="/logo-mark.svg" alt="" width={34} height={34} />
          <span>Quittah</span>
        </Link>
      </header>
      <article className="card legal">
        <h1>{title}</h1>
        <p className="muted small">Effective {EFFECTIVE_DATE}</p>
        {children}
      </article>
      <LegalFooter />
    </div>
  );
}

export function LegalFooter({ links = true }: { links?: boolean }) {
  return (
    <footer className="legal-footer">
      <p className="copyright">
        &copy; 2026{" "}
        <a href={OPERATOR_URL} target="_blank" rel="noopener">
          {OPERATOR}
        </a>
      </p>
      {links && (
        <nav className="legal-links" aria-label="Legal">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
        </nav>
      )}
    </footer>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout title="Privacy Policy">
      <p>
        {OPERATOR} (“we,” “us”) runs quittah.com, a harm reduction game where players log daily habits and
        compete in leagues. This policy explains what we collect, how we use it, and the choices you have. Some of what
        you log is sensitive, so we keep collection to what the game needs and never sell it.
      </p>

      <h2>What we collect</h2>
      <h3>From your Google account</h3>
      <p>
        When you sign in with Google we receive your <strong>name</strong>, <strong>email address</strong>, and
        Google’s account identifier for you. Google also sends the address of your profile photo, which we don’t
        store. We don’t request access to your contacts, files, calendar, or anything else in your Google account.
      </p>
      <h3>What you log</h3>
      <ul>
        <li>
          <strong>Activity entries</strong>: the date and type of each item you record. The types are alcoholic drinks,
          red wine, THC use, time on social &amp; network media, exercise, reading, hobbies, chores, healthcare &amp; wellbeing (such as taking medications), sleep, restaurant meals, salads, and sexual activity. We store
          only that you logged the activity and when, never amounts, substances, medication names, partners, or notes.
        </li>
        <li>
          <strong>Personal activities</strong>: the names you give your own personal activities, whether each is a
          green or red flag, and the date of each time you log one. They aren’t scored, and only you can see them:
          never other players or commissioners.
        </li>
        <li>
          <strong>Logged days</strong>: which days you’ve logged at least one activity for, used to decide whether to send a reminder.
        </li>
        <li>
          <strong>Your timezone</strong>, used to decide when your days and weeks begin and end.
        </li>
        <li>
          <strong>Leagues</strong>: the names of leagues you create and which leagues you belong to.
        </li>
        <li>
          <strong>Messages</strong>: what you post on a league’s message board, when you posted or edited it, and
          when you last read each board (to show unread counts).
        </li>
        <li>
          <strong>Reminder and summary emails</strong>: whether reminders and weekly summaries are on for you, and a
          record of which ones we sent and when, so you never get the same one twice.
        </li>
      </ul>
      <h3>Collected automatically</h3>
      <p>
        Our hosting provider, Cloudflare, records standard request logs (for example IP address, browser type, the page
        requested, and the time) to operate and secure the service. We don’t use third-party analytics, advertising, or
        tracking pixels.
      </p>

      <h2>How we use it</h2>
      <ul>
        <li>To sign you in and keep you signed in.</li>
        <li>To calculate your daily and weekly scores.</li>
        <li>
          To show league leaderboards and keep them updated in real time, and to keep each finished season’s final
          standings (players’ names and scores) on the league page. Deleting your account removes you from them.
        </li>
        <li>
          To email you a reminder when a day isn’t logged yet: at 8:30pm if today isn’t logged, and at 9am if yesterday
          still isn’t logged. Reminders are on by default, go only to players who’ve been active in the
          last two weeks, and never include what you logged.
        </li>
        <li>
          To email you a weekly summary on Monday morning: a short recap of your last week, written by AI from your
          activity counts and points. If you have personal activities, it also says how many times you logged
          green and red flags, and the email lists them by name (only you get it). To write it, those counts and
          points (not your name, email address, league names, or the names of custom or personal activities) are processed by Cloudflare’s Workers AI service, which doesn’t keep them after writing the summary or use them to train AI models. Summaries are on
          by default and go to every player who was signed up that week.
        </li>
        <li>To keep the service secure, prevent abuse, and fix problems.</li>
      </ul>
      <p>We don’t use your information for advertising, and we don’t sell or rent it to anyone.</p>

      <h2>Who can see your information</h2>
      <ul>
        <li>
          <strong>Other members of your leagues</strong> see your name and your score in that league, and what you
          post on its message board. They do <strong>not</strong> see which activities you logged, your email
          address, or your timezone. A league’s messages are visible only to its members.
        </li>
        <li>
          <strong>Anyone with a league’s invite link</strong> who signs in can see that league’s name and member count
          before joining.
        </li>
        <li>
          <strong>Service providers</strong> that run the service for us: Cloudflare (hosting, database, network, email
          delivery, and the AI that writes weekly summaries) and Google (sign-in). They process data on our behalf under their own security and privacy commitments.
        </li>
        <li>
          <strong>Legal requirements</strong>: we may disclose information if required by law, or to protect the
          rights, safety, or property of our users or others.
        </li>
      </ul>

      <h2>Google user data</h2>
      <p>
        Quittah’s use and transfer of information received from Google APIs adheres to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. We use your Google profile information only to create and identify
        your Quittah account.
      </p>

      <h2>Sensitive information</h2>
      <p>
        Logging alcohol, THC, medications, or sexual activity is entirely optional. Only log what you’re comfortable
        storing. Quittah isn’t a healthcare provider, and what you log isn’t a medical record. If you’re in a place
        where an activity you might log is illegal, please consider that before recording it.
      </p>

      <h2>Cookies</h2>
      <p>We use only the cookies needed for sign-in:</p>
      <ul>
        <li>
          <code>quittah_session</code> keeps you signed in for up to 30 days. Only a hashed copy of it is stored on our
          side.
        </li>
        <li>
          <code>quittah_oauth</code> protects the sign-in process. It lasts up to 10 minutes.
        </li>
      </ul>

      <h2>How long we keep it</h2>
      <p>
        We keep your account and logs while your account exists, so that running totals stay accurate.
        When you delete your account, your profile, entries, check-ins, sessions, and league memberships are removed
        from our database immediately. Leagues you created pass to another member, or are deleted if no one else is in
        them. Copies may remain in our database provider’s point-in-time backups for up to 30 days, and in Cloudflare’s
        request logs for their standard retention period, before they’re gone for good.
      </p>

      <h2>Your choices</h2>
      <ul>
        <li>
          <strong>Delete your account</strong> at any time from Settings → Delete my account. Your messages are deleted
          with it.
        </li>
        <li>
          <strong>Edit or delete your messages</strong> at any time. A league’s commissioner and co-commissioners can
          also delete messages posted in it.
        </li>
        <li>
          <strong>Remove entries</strong> from today or yesterday with the − button on the tracker.
        </li>
        <li>
          <strong>Leave a league</strong> at any time. Your scores leave with you.
        </li>
        <li>
          <strong>Turn off reminder or weekly summary emails</strong> in Settings, or with the link at the bottom of any
          of those emails.
        </li>
        <li>
          <strong>Access or correct</strong> your information, or ask a privacy question, by emailing <Mail />.
          Depending on where you live, you may have additional rights under local law. Email us and we’ll help.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        All traffic is encrypted with HTTPS, session tokens are stored only in hashed form, and leaderboards are
        visible only to league members. No system is perfectly secure, but we work to protect your information and
        will notify affected users of a breach as required by law.
      </p>

      <h2>Age requirement</h2>
      <p>
        Quittah is for adults {MIN_AGE} and older and isn’t directed at anyone younger. If we learn that someone under{" "}
        {MIN_AGE} has an account, we’ll delete it.
      </p>

      <h2>Changes to this policy</h2>
      <p>
        If we change this policy, we’ll post the new version on this page and update the effective date above. For
        material changes, we’ll also give notice on quittah.com before they take effect.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests: <Mail />.
      </p>
    </LegalLayout>
  );
}

export function TermsPage() {
  return (
    <LegalLayout title="Terms of Service">
      <p>
        These terms are an agreement between you and {OPERATOR} (“we,” “us”) for your use of quittah.com
        (the “Service”). By signing in or using the Service, you agree to these terms and to our{" "}
        <Link href="/privacy">Privacy Policy</Link>. If you don’t agree, please don’t use the Service.
      </p>

      <h2>1. Who can use Quittah</h2>
      <p>
        You must be at least <strong>{MIN_AGE} years old</strong> to use the Service. You need a Google account to sign
        in, and you’re responsible for activity on your account. Use one account per person, and only your own.
      </p>

      <h2>2. What Quittah is, and isn’t</h2>
      <p>
        Quittah is a game that encourages healthier habits through points and friendly competition.{" "}
        <strong>
          It isn’t medical, mental-health, or addiction treatment, and nothing in it is medical advice.
        </strong>{" "}
        Points and scoring rules are game mechanics, not health recommendations. Talk to a qualified professional about
        your health, your medications, and any substance use. Don’t change or stop a prescribed medication because of
        the game.
      </p>
      <p>
        If you’re struggling with alcohol or drug use in the US, the SAMHSA National Helpline is free, confidential, and
        open 24/7 at <a href="tel:18006624357">1-800-662-4357</a>. In a crisis, call or text{" "}
        <a href="tel:988">988</a>, or call your local emergency number.
      </p>

      <h2>3. Following the law</h2>
      <p>
        Quittah doesn’t encourage or facilitate the use of alcohol, cannabis, or any other substance. Laws on those
        substances vary by place, and you’re responsible for following the laws that apply to you. Never drive or
        operate machinery while impaired.
      </p>

      <h2>4. The honor system</h2>
      <p>
        Scores depend on players logging honestly. We don’t verify entries, and scores and rankings may be wrong.
        Quittah doesn’t offer prizes. Any bets, prizes, or stakes players arrange among themselves are entirely their own
        responsibility and aren’t part of the Service.
      </p>

      <h2>5. Acceptable use</h2>
      <p>You agree not to:</p>
      <ul>
        <li>Harass, threaten, or embarrass other players, including through league names.</li>
        <li>Create league names that are hateful, sexually explicit, or that impersonate others.</li>
        <li>Access another person’s account, or share access to yours.</li>
        <li>
          Interfere with the Service, for example by overloading it, probing it for vulnerabilities without
          permission, or scraping it.
        </li>
        <li>Use the Service for anything unlawful.</li>
      </ul>
      <p>
        We may remove content, or suspend or close accounts, that violate these terms.
      </p>

      <h2>6. Your data</h2>
      <p>
        You own what you log. You give us permission to store and process it only as needed to run the Service, as
        described in the <Link href="/privacy">Privacy Policy</Link>. You can delete your account at any time from
        Settings.
      </p>

      <h2>7. Changes and availability</h2>
      <p>
        The Service is provided free of charge, and it may change, including the scoring rules. We may suspend or
        discontinue it. If we change these terms, we’ll post the new version on this page and update the effective
        date. For material changes, we’ll also give notice on quittah.com. Continuing to use the Service after that
        means you accept the updated terms.
      </p>

      <h2>8. Disclaimers</h2>
      <p>
        The Service is provided <strong>“as is” and “as available,”</strong> without warranties of any kind, express or
        implied, including warranties of merchantability, fitness for a particular purpose, and non-infringement. We
        don’t promise that the Service will be uninterrupted, error-free, or secure, or that scores will be accurate.
      </p>

      <h2>9. Limitation of liability</h2>
      <p>
        To the fullest extent permitted by law, {OPERATOR} won’t be liable for any indirect, incidental, special,
        consequential, or punitive damages, or for any loss of data, health outcomes, or decisions you make based on the
        Service. Our total liability for any claim relating to the Service won’t exceed $50 USD. Some places don’t allow
        these limits, so they may not all apply to you.
      </p>

      <h2>10. Ending your use</h2>
      <p>
        You can stop using the Service and delete your account at any time. We may suspend or end your access if you
        break these terms or if we discontinue the Service. Sections 4, 8, and 9 continue to apply after your use ends.
      </p>

      <h2>11. Contact</h2>
      <p>
        Questions about these terms: <Mail />.
      </p>
    </LegalLayout>
  );
}
