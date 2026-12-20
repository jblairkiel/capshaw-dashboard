import { useState, useEffect, useCallback } from 'react';
import { DIRECTORY_FIELDS } from '../lib/worship';
import WorshipPreferences from './WorshipPreferences';
import PersonPhoto from './PersonPhoto';
import { OwnPhotoEditor, FamilyPhotoEditor } from './PhotoEditor';
import DisplaySettings from './DisplaySettings';
import PhoneNotifications from './PhoneNotifications';
import WorkSchoolEditor from './WorkSchoolEditor';
import BirthdayAnniversaryEditor from './BirthdayAnniversaryEditor';
import { HouseholdAddressCard } from './HouseholdMove';
import { displayLine, hasWork } from '../lib/work';
import ContactFields from './ContactFields';
import PersonSections from './PersonSections';
import { contactSummary, photoSummary, workSummary, datesSummary, worshipSummary } from '../lib/personSummaries';

const API = '/api/profile';

async function send(url, options) {
  const res  = await fetch(url, { credentials: 'include', ...options });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(json.error || 'Something went wrong');
  return json;
}

// ─── Contact details ──────────────────────────────────────────────────────────

const CONTACT_KEYS = DIRECTORY_FIELDS.map(f => f.key);

function ContactForm({ person, onSaved, disabled }) {
  const [form, setForm] = useState(() =>
    Object.fromEntries(CONTACT_KEYS.map(k => [k, person[k] ?? '']))
  );
  const [saving, setSaving] = useState(false);
  const [error,  setError]  = useState('');
  const [saved,  setSaved]  = useState(false);

  const dirty = CONTACT_KEYS.some(k => (form[k] ?? '') !== (person[k] ?? ''));

  async function save(e) {
    e.preventDefault();
    setSaving(true); setError(''); setSaved(false);
    try {
      const json = await send(`${API}/person/${person.id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(form),
      });
      onSaved(json.person);
      setSaved(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4" aria-label={`Contact details for ${person.name}`}>
      <ContactFields
        keys={CONTACT_KEYS}
        form={form}
        onChange={(k, v) => { setForm(p => ({ ...p, [k]: v })); setSaved(false); }}
        disabled={disabled}
        ownAddress
        collapseAddress
        genderHint
        who={person.name}
      />

      {error && <p className="text-sm text-red-600">{error}</p>}

      {!disabled && (
        <div className="flex items-center gap-3">
          <button type="submit" disabled={saving || !dirty} className="btn-primary text-sm disabled:opacity-50">
            {saving ? 'Saving…' : 'Save details'}
          </button>
          {saved && <span className="text-xs text-emerald-600">Saved</span>}
        </div>
      )}
    </form>
  );
}

// ─── One household member ─────────────────────────────────────────────────────
//
// A card with the person's name that opens to a short list of parts (contact,
// photo, work and school, dates, serving), each one line until it is opened.

function PersonCard({ person, isSelf, canEdit, onSaved, defaultOpen }) {
  const [open, setOpen] = useState(defaultOpen);

  const saveWorship = async body => {
    const json = await send(`${API}/person/${person.id}/worship`, {
      method:  'PUT',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify(body),
    });
    onSaved(json.person);
  };

  return (
    <div className="card">
      <button
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 text-left"
      >
        <div className="flex items-center gap-3 min-w-0">
          <PersonPhoto person={person} size={44} />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-semibold text-church-navy">{person.name}</h3>
              {isSelf && <span className="text-xs px-2 py-0.5 rounded-full bg-church-gold/20 text-church-navy">You</span>}
            </div>
            {hasWork(person.work) && <p className="text-xs text-gray-600 mt-0.5 truncate">{displayLine(person.work)}</p>}
            {!open && <p className="text-xs text-gray-500 mt-0.5 truncate">{worshipSummary(person)}</p>}
          </div>
        </div>
        <svg
          className={`w-4 h-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
          fill="none" viewBox="0 0 24 24" stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open && (
        <div className="mt-4">
          <PersonSections
            idPrefix={`person-${person.id}`}
            parts={[
              {
                id: 'contact', title: 'Contact details', empty: 'No phone or email yet',
                summary: contactSummary(person),
                body: <ContactForm person={person} disabled={!canEdit} onSaved={onSaved} />,
              },
              {
                id: 'photo', title: 'Photo', empty: 'No photo yet',
                summary: photoSummary(person),
                body: <OwnPhotoEditor person={person} canEdit={canEdit} onSaved={onSaved} hideTitle />,
              },
              {
                id: 'work', title: 'Work & school',
                summary: workSummary(person),
                body: <WorkSchoolEditor person={person} disabled={!canEdit} onSaved={onSaved} hideTitle />,
              },
              {
                id: 'dates', title: 'Birthday & anniversary',
                summary: datesSummary(person),
                body: <BirthdayAnniversaryEditor person={person} disabled={!canEdit} onSaved={onSaved} hideTitle />,
              },
              {
                id: 'serving', title: 'Worship role preferences',
                summary: worshipSummary(person),
                body: <WorshipPreferences person={person} disabled={!canEdit} onSave={saveWorship} hideTitle />,
              },
            ]}
          />
        </div>
      )}
    </div>
  );
}

// ─── Email preferences ────────────────────────────────────────────────────────

// About the signed-in account rather than the directory entry, so it sits
// apart from the household cards. Both are on until somebody turns them off.
const EMAIL_CHOICES = [
  {
    key: 'monthlyReport',
    label: 'Monthly schedule summary',
    help: <>The whole month&apos;s worship assignments, sent when a new schedule is published.
      Everyone gets this unless they turn it off. Turning it off does not stop the
      emails about jobs you are personally given.</>,
  },
  {
    key: 'weeklyEmail',
    label: 'Your week, every Sunday',
    help: <>Your own My Week page by email on Sunday morning: what you are serving, signed up
      for and going to this week, and anything waiting on your answer. Not sent in a week
      with nothing on your list.</>,
  },
];

function EmailPreferences({ notifications, onSaved }) {
  const [busy, setBusy]   = useState('');
  const [error, setError] = useState('');

  async function toggle(key, next) {
    setBusy(key); setError('');
    try {
      const json = await send(`${API}/notifications`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ [key]: next }),
      });
      onSaved(json.notifications);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="card">
      <h3 className="font-semibold text-church-navy text-sm">Email</h3>
      {EMAIL_CHOICES.map(choice => (
        <label key={choice.key} className="flex items-start gap-3 mt-3 cursor-pointer">
          <input
            type="checkbox"
            checked={notifications?.[choice.key] !== false}
            disabled={!!busy}
            onChange={e => toggle(choice.key, e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded border-gray-300 text-church-gold focus:ring-church-gold"
          />
          <span className="min-w-0">
            <span className="text-sm text-church-navy block">{choice.label}</span>
            <span className="text-xs text-gray-500 block mt-0.5">{choice.help}</span>
          </span>
        </label>
      ))}
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
    </div>
  );
}

// ─── The directory on your phone ──────────────────────────────────────────────

// The whole member directory as one contacts file. On a phone, opening it
// offers to add everybody at once; on a computer it downloads, to be sent to a
// phone or imported into an address book. Only for an approved account — the
// server checks the same.
const DIRECTORY_VCF = `${API}/directory.vcf`;

function DirectoryToPhone({ canExport }) {
  if (!canExport) return null;
  return (
    <div className="card" role="region" aria-label="The directory on your phone">
      <h3 className="font-semibold text-church-navy text-sm">The church directory on your phone</h3>
      <p className="text-xs text-gray-500 mt-1">
        Adds everyone in the member directory to your phone&apos;s contacts, with their photos,
        each marked &ldquo;Capshaw Church of Christ&rdquo;.
      </p>
      <a href={DIRECTORY_VCF} className="btn-primary inline-flex items-center gap-2 text-sm mt-3">
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14" />
        </svg>
        Add the directory to my phone
      </a>
      <details className="mt-3 text-xs text-gray-500">
        <summary className="cursor-pointer font-medium text-church-navy">How it works on iPhone and Android</summary>
        <ul className="mt-2 space-y-1 list-disc pl-4">
          <li><strong>iPhone:</strong> tap the button in Safari, then <em>Add All Contacts</em>.</li>
          <li><strong>Android:</strong> tap the button, open the downloaded file, and choose Contacts to import it.</li>
          <li>Names, phone numbers, email and addresses come with each person&apos;s photo (or their family photo) where there is one.</li>
          <li>Doing it again later adds everybody a second time; your Contacts app can merge the duplicates (iPhone: <em>Duplicates Found</em>; Android: <em>Merge duplicates</em>).</li>
        </ul>
      </details>
      <p className="text-xs text-gray-400 mt-2">
        Please keep these to yourself — they are our church family&apos;s details, shared so we can reach one another.
      </p>
    </div>
  );
}

// ─── A nudge to fill in Work & School ────────────────────────────────────────
// Shown until anybody in the household has added something, or until it is
// put away for good on this device.

const WORK_NUDGE_KEY = 'capshaw.workNudge.dismissed';

function WorkNudge({ household }) {
  const [hidden, setHidden] = useState(() => {
    try { return localStorage.getItem(WORK_NUDGE_KEY) === '1'; } catch { return false; }
  });
  if (hidden || household.some(p => hasWork(p.work))) return null;
  return (
    <div className="card bg-church-gold/10 border border-church-gold/30 flex items-start gap-3">
      <div className="flex-1 text-sm text-church-navy">
        <p className="font-medium">Add your work and school</p>
        <p className="text-xs text-gray-600 mt-0.5">
          Open Work &amp; school on your card below, so others can find people in their field
          from the Member Directory. It takes a minute.
        </p>
      </div>
      <button
        type="button"
        className="text-xs text-gray-400 hover:text-gray-600"
        onClick={() => {
          try { localStorage.setItem(WORK_NUDGE_KEY, '1'); } catch { /* private mode */ }
          setHidden(true);
        }}
      >
        Not now
      </button>
    </div>
  );
}

// ─── Sections ─────────────────────────────────────────────────────────────────
//
// Settings is one page in four parts, reached from the profile menu at the top
// right (and from My Church in the nav). Everything stays on the one page, so a
// member can scroll through it all; the row of links at the top jumps to a part,
// and a link that names one (?tab=notifications, say) opens there.

const SETTINGS_SECTIONS = [
  { id: 'details',       label: 'Your details' },
  { id: 'household',     label: 'Household' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'display',       label: 'Display' },
];

const sectionAnchor = id => `settings-${id}`;

function SectionLinks({ sections }) {
  return (
    <nav aria-label="Settings sections" className="flex flex-wrap gap-2">
      {sections.map(s => (
        <a
          key={s.id}
          href={`#${sectionAnchor(s.id)}`}
          onClick={e => {
            e.preventDefault();
            document.getElementById(sectionAnchor(s.id))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }}
          className="text-xs font-medium px-3 py-1.5 rounded-full bg-church-cream text-church-navy hover:bg-church-gold/20 transition-colors"
        >
          {s.label}
        </a>
      ))}
    </nav>
  );
}

function Section({ id, title, children }) {
  return (
    <section id={sectionAnchor(id)} aria-labelledby={`${sectionAnchor(id)}-title`} className="space-y-3 scroll-mt-20">
      <h2 id={`${sectionAnchor(id)}-title`} className="text-base font-semibold text-church-navy pt-2 border-t border-gray-200">
        {title}
      </h2>
      {children}
    </section>
  );
}

// ─── Main view ────────────────────────────────────────────────────────────────

export default function MyProfileView({ user, initialSection = null }) {
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      setData(await send(`${API}/me`));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // A link that names a part of the page opens on it, once it has drawn.
  useEffect(() => {
    if (loading || !initialSection) return;
    if (!SETTINGS_SECTIONS.some(s => s.id === initialSection)) return;
    document.getElementById(sectionAnchor(initialSection))?.scrollIntoView?.({ block: 'start' });
  }, [loading, initialSection]);

  // `related` is anybody else the save changed: a spouse's shared anniversary.
  function handleSaved(updated, related = []) {
    const byId = new Map([updated, ...related].map(p => [p.id, p]));
    setData(prev => prev && {
      ...prev,
      person:    byId.get(prev.person?.id) ?? prev.person,
      household: prev.household.map(p => byId.get(p.id) ?? p),
    });
  }

  // A family photo changes everybody at the address at once.
  function handleHousehold({ household }) {
    setData(prev => prev && {
      ...prev,
      person:    household.find(p => p.id === prev.person?.id) ?? prev.person,
      household,
    });
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-church-gold" />
      </div>
    );
  }

  if (error) return <div className="card text-center py-10 text-red-600 text-sm">{error}</div>;

  const canExport = user?.role === 'approved' || user?.role === 'admin';

  const notifications = (
    <Section id="notifications" title="Notifications">
      <PhoneNotifications />
      <EmailPreferences
        notifications={data.notifications}
        onSaved={notifications => setData(prev => prev && ({ ...prev, notifications }))}
      />
    </Section>
  );

  const display = (
    <Section id="display" title="Display">
      <DisplaySettings />
    </Section>
  );

  const heading = (
    <div>
      <h2 className="section-heading mb-0">Settings</h2>
      <p className="text-xs text-gray-400 mt-0.5">
        Your details, your household, the emails and notifications you get, and how the portal looks.
      </p>
    </div>
  );

  // Nobody in the directory matches this login yet.
  if (!data.linked) {
    return (
      <div className="space-y-4">
        {heading}
        <SectionLinks sections={SETTINGS_SECTIONS} />

        <Section id="details" title="Your details">
          <div className="card text-center py-10">
            <p className="text-sm text-gray-600">
              Your sign-in isn&apos;t matched to anyone in the church directory yet, so there are no details to edit here.
            </p>
            <p className="text-xs text-gray-400 mt-2">
              We match automatically when your sign-in email is the one in the directory
              {user?.email ? ` (yours is ${user.email})` : ''}. Ask the church office to link your account from
              Admin → Members &amp; Access.
            </p>
          </div>
        </Section>

        <Section id="household" title="Household">
          <DirectoryToPhone canExport={canExport} />
        </Section>

        {notifications}
        {display}
      </div>
    );
  }

  const canEdit = data.canEdit;
  // Each parent at the address may change everybody there; a child only their
  // own entry. The server says which per person (can_edit) and for the family
  // photo (canEditHousehold); an older server without them meant everybody.
  const canEditPerson = p => canEdit && p.can_edit !== false;
  const canEditHousehold = canEdit && data.canEditHousehold !== false;
  const others  = data.household.filter(p => p.id !== data.person.id);

  return (
    <div className="space-y-4">
      {heading}
      <SectionLinks sections={SETTINGS_SECTIONS} />

      {!canEdit && (
        <div className="card bg-amber-50 border border-amber-200 text-sm text-amber-800">
          Your account is still being confirmed, so this is read-only for now.
        </div>
      )}

      <Section id="details" title="Your details">
        {canEdit && <WorkNudge household={data.household} />}

        <div data-tour="profile-self">
          <PersonCard
            person={data.person}
            isSelf
            canEdit={canEditPerson(data.person)}
            onSaved={handleSaved}
            defaultOpen
          />
        </div>
      </Section>

      <Section id="household" title="Household">
        <FamilyPhotoEditor
          person={data.person}
          householdSize={data.household.length}
          canEdit={canEditHousehold}
          onSaved={handleHousehold}
        />

        {/* Moving everyone at once (the cards below change one person at a time).
            Refreshed quietly afterwards, so the address card keeps its note. */}
        <HouseholdAddressCard
          personId={data.person.id}
          canEdit={canEditHousehold}
          onMoved={() => send(`${API}/me`).then(setData).catch(() => {})}
        />

        {others.length > 0 && (
          <>
            <h3 className="text-sm font-semibold text-church-navy pt-2">
              My household <span className="text-gray-400 font-normal">({others.length})</span>
            </h3>
            {others.map(p => (
              <PersonCard
                key={p.id}
                person={p}
                canEdit={canEditPerson(p)}
                onSaved={handleSaved}
                defaultOpen={false}
              />
            ))}
          </>
        )}

        {canEdit && !canEditHousehold && (
          <p className="text-xs text-gray-500">
            You can change your own details. A parent in your household can change everyone&apos;s.
          </p>
        )}

        <p className="text-xs text-gray-400">
          Household is everyone sharing your street address. Each parent can change the details of
          everyone in it. If someone is missing or listed at the wrong address, the church office can
          fix it from the Member Directory.
        </p>

        <DirectoryToPhone canExport={canExport} />
      </Section>

      {notifications}
      {display}
    </div>
  );
}
