// ─── How It Works ─────────────────────────────────────────────────────────────
//
// The portal's own documentation, written for the people using it rather than
// the people building it. The How it works tab of My Church → FAQ's/How it
// works renders it (the FAQ's beside it are server/lib/faq.js), and the same
// sections make the PDF (server/lib/howItWorksPdf.js), so the two can never
// say different things.
//
// It lives on the server so the admin sections never leave it for anybody
// else: GET /api/how-it-works sends only what the asker may read.
//
// Most of it is written by hand, so keep it current by hand. When a PR adds or
// renames an area, adds a page, or adds a flow that writes data or sends mail,
// it touches the matching section here in the same PR. Three things fill
// themselves in and need nothing: the list of areas (server/lib/areas.js), the
// list of emails (server/mail/catalog.js), and the two workflow flowcharts
// (server/workflows/definitions/).
//
// A section is { id, title, audience, menu, page, blocks }. audience is
// 'everyone' or 'admins'. menu says where it sits in the page's outline: 'basics'
// for what everybody needs first, or the id of the header menu it belongs to
// (see MENUS below). page, if it is about one page, is that page's id in the
// header menu, and puts it in the same order as the menu. A new page in the
// header gets its id added to MENUS, and a new section says where it belongs;
// server/tests/howItWorks.test.js checks both against client/src/App.jsx.
// A block is one of:
//   { p: 'text' }                   a paragraph; **bold** works inside it
//   { list: ['…'] }                  bullet points
//   { steps: ['…'] }                 numbered steps
//   { note: 'text' }                 a highlighted aside
//   { table: { head, rows } }        a small table
//   { chart: { title, start, nodes, edges } }   a hand-drawn flowchart
//   { workflow: 'visitor-follow-up' }            a live workflow's flowchart
//   { areas: true }                  every area, from server/lib/areas.js
//   { emails: true }                 every email the site sends, from the catalog
//
// A chart label is wrapped onto at most two lines of about 22 characters and
// anything past that is dropped (client/src/components/WorkflowChart.jsx);
// server/tests/howItWorks.test.js fails on a label that would not fit.

const { AREAS } = require('./areas');
const { listDefinitions } = require('../workflows/definitions');
const engine = require('../workflows/engine');

const flow = (title, labels, { outcome = 'good' } = {}) => ({
  title,
  start: 's0',
  nodes: labels.map((label, i) => ({
    id: `s${i}`,
    kind: i === labels.length - 1 ? 'outcome' : 'step',
    ...(i === labels.length - 1 ? { tone: outcome } : {}),
    label,
  })),
  edges: labels.slice(1).map((_, i) => ({ from: `s${i}`, to: `s${i + 1}` })),
});

// The outline the page and the PDF follow: the basics first, then each menu
// across the top of the portal in the order it shows them, each with the ids
// of its pages in menu order. The ids and labels are the ones in
// client/src/App.jsx; Church Office and Admin are only in the header for
// whoever has them, and here the same: a reader gets a menu only if they get a
// section in it.
const MENUS = [
  { id: 'basics',       label: 'The basics',        pages: [] },
  { id: 'worship',      label: 'Worship',           pages: ['upcoming', 'service-roster', 'communion-prep', 'livestreams'] },
  { id: 'congregation', label: 'Our Church Family', pages: ['announcements', 'calendar', 'directory', 'groups', 'signups', 'rotations', 'visitors', 'anniversaries', 'leadership'] },
  { id: 'resources',    label: 'Grow',              pages: ['bible-class', 'member-match', 'attendance', 'contributions'] },
  { id: 'me',           label: 'My Church',         pages: ['my-week', 'profile', 'inbox', 'how-it-works'] },
  { id: 'office',       label: 'Church Office',     pages: ['member-attendance', 'record-keeping', 'bulletin', 'mail-groups', 'emails'] },
  { id: 'admin',        label: 'Admin',             pages: ['users', 'mail-delivery', 'database', 'action-history', 'bug-reports', 'tour-report'] },
];

// Listed roughly as written; sectionsFor puts them in the outline's order.
const SECTIONS = [
  {
    id: 'getting-started', title: 'Getting started', audience: 'everyone',
    menu: 'basics',
    blocks: [
      { p: 'The member portal is a private website for the Capshaw church family. Everything in it is behind sign-in: nobody outside the congregation can see the directory, the schedule or anything else here.' },
      { p: 'You can sign in with **Google**, **Facebook**, **Yahoo** (which takes AOL accounts too), **Microsoft** (Outlook, Hotmail and many work or school accounts) or **Apple**, whichever buttons the sign-in page shows, or with an **email address and a password**. A new account has to be approved by an admin before it can see anything: until then, signing in shows only a page saying it is waiting, with the admins\' names and cellphone numbers in case you would like to call or text one of them to hurry it along. The admins are emailed about every new account on their own. If you registered with an email address, you will first get an email asking you to confirm it. Forgotten your password? Choose **Forgot your password?** on the sign-in page and we will email you a link to choose a new one; it works once, for an hour.' },
      { chart: flow('Getting an account', ['You sign up', 'You confirm your email', 'An admin approves you', 'You see the portal']) },
      { p: '**The welcome tour.** The first time you open the portal after you are approved, you are offered a short tour. It starts on **Settings**, so you can check your details, add a photo and fill in Work & School. Next it stops on each part of the site you look after, if you have been given any, then visits the pages everybody uses, one at a time, and ends on this page. The line of checkpoints along the bottom of the tour shows where you are, and any step you have already seen can be opened again from it. Choose **Not now** and it is offered again the next time you sign in or on another day, up to three times; choose **No thanks** and it is not. You can take it again whenever you like from **Take the tour** at the top of this page, or from your name at the top right.' },
      { p: 'The menu across the top groups the pages: **Worship**, **Our Church Family**, **Grow** and **My Church**. Whoever looks after part of the site also gets **Church Office**, with the pages for what they look after, and admins get **Admin** as well. On a phone, the same menu opens from the button at the top of the screen. Every page works on a phone; there is nothing to install.' },
      { list: [
        '**Settings** (your name at the top right, or **My Church → Settings**) — keep your own details current (and your household\'s), and say which worship jobs you are glad to do, willing to do, or would rather not. When you add or replace a photo there, you pick how big it is kept (Small, Medium, Large or Extra large) and see it at that size before it uploads; it is shrunk on your own phone or computer, so even a big photo goes up quickly and its camera details and location are left behind. **Birthday & Anniversary** there takes each person\'s birthday and wedding anniversary: other members see only the month and day, and the church office keeps the years to help organize classes and groups. **Add the directory to my phone** there puts everybody in the member directory into your phone\'s contacts, with family photos: on an iPhone, tap it in Safari and choose **Add All Contacts**; on Android, open the downloaded file with Contacts. Please keep those details to yourself.',
        '**Our Church Family → Member Directory** — everybody in the congregation by family, with photos, addresses, phone numbers and email. On a phone, tap a number to call it or an email address to write to them. Each person\'s work or school shows under their name, and **Find by work** finds people in a field (see Work & School below). Only whoever looks after the directory can change it.',
        '**My Church → My Inbox** — anything waiting on you, such as a guest to follow up with, in one list.',
        'The **bell** at the top — what has happened that you have not seen yet: a meeting posted in your group, a reply, a request you made being answered. Choosing one takes you to it.',
        '**Phone notifications** put a copy of your bell on your phone. Turn them on in **Settings → Notifications** (your name at the top right) with **Turn on for this phone**; do it once on each phone or computer you want them on. On an iPhone or iPad, first add the portal to your Home Screen (in Safari, **Share**, then **Add to Home Screen**) and open it from that icon. Only a one-line title shows on the lock screen, and tapping it opens the page it is about. You choose which kinds reach your phone, and quiet hours (9 PM to 7 AM unless you change them) hold anything overnight until morning. **Send a test notification** there checks that it works.',
        '**When somebody else changes something that concerns you** — puts you down for a Sunday, a month of communion preparation or a sign-up; takes you off one; moves its date; cancels it — you are told on the bell and by email. So is whoever was counting on you, if you take your own name off something they keep. Nobody is told about what they did themselves.',
      ] },
    ],
  },
  {
    id: 'who-can-do-what', title: 'Who can do what', audience: 'everyone',
    menu: 'basics',
    blocks: [
      { p: 'Every page can be read by everyone signed in. What differs is who may change things. Each part of the site has its own **area**, and holding an area adds the Add, Edit and Delete buttons to that one part of the site and nothing else. Admins hold every area; everyone else holds only what has been given to them.' },
      { chart: { title: 'How permissions work', start: 'grant', nodes: [
        { id: 'grant', kind: 'step', label: 'An admin grants you an area' },
        { id: 'hold', kind: 'step', label: 'You hold that area' },
        { id: 'buttons', kind: 'step', label: 'Its Add/Edit buttons appear' },
        { id: 'logged', kind: 'outcome', tone: 'good', label: 'Recorded in Action History' },
      ], edges: [{ from: 'grant', to: 'hold' }, { from: 'hold', to: 'buttons' }, { from: 'buttons', to: 'logged' }] } },
      { areas: true },
      { p: 'Every change anybody makes is recorded: who made it, when, and what it was before.' },
    ],
  },
  {
    id: 'upcoming-service', title: 'Upcoming Service', audience: 'everyone',
    menu: 'worship', page: 'upcoming',
    blocks: [
      { p: '**Worship → Upcoming Service** is Sunday\'s worship on one page, with a tab for each part of it:' },
      { table: { head: ['Tab', 'What it is'], rows: [
        ['Order of Worship', 'The services coming up, each as its song leader submitted it, and the printed order of service'],
        ['Submit a Service', 'Where the song leader lays out the whole service'],
        ['Song Tracker', 'Every service\'s songs, who led them, and which songs we sing most'],
        ['Song Requests', 'Ask for a song, and see what others have asked for'],
        ['Service Parts', 'For the worship organizer: what a service is made of'],
      ] } },
      { p: '**Submitting a service.** The song leader on the Serving Schedule for a service fills it in part by part — the songs, who prays, the scripture reading, the sermon title. It starts in the usual order for that service, with the names the Serving Schedule already has filled in (a part linked to a schedule job on Service Parts, or one with the same name — the sermon takes the Speaker); any part can be changed, moved, added or taken out. Beside each part is a box for a note — the verses to sing or read, or anything else the organizer should know about it. Songs members have asked for are listed beside it, one click from going in.' },
      { chart: flow('A service, start to finish', ['The song leader submits it', 'The organizer is emailed', 'The organizer confirms it', 'Its songs are recorded']) },
      { p: 'Until it is confirmed, the song leader can keep changing it. Once confirmed, only the worship organizer can change it — and the song tracker follows any change.' },
      { p: '**Reminders.** The song leader is emailed four days (96 hours) before the service they are leading and again the day before (24 hours). The email says whether the service has been submitted yet and links straight to it.' },
      { p: '**Adding a song.** If a song is not in the list, anyone can add it — from the **+ Add a song** button at the top of the page, or by typing its name in any song search and choosing **Add … as a new song**. It can be chosen everywhere straight away.' },
    ],
  },
  {
    id: 'song-requests', title: 'Asking for a song', audience: 'everyone',
    menu: 'worship', page: 'upcoming',
    blocks: [
      { p: 'On **Upcoming Service → Song Requests**, choose a song, optionally a Sunday, and say why if you like. The song leaders see open requests beside the service they are planning.' },
      { chart: flow('A song request', ['You ask for a song', 'A service includes it', 'You are told it is planned', 'It is sung']) },
      { p: 'You can withdraw your own request while it is waiting. Whoever keeps the songs can mark a request sung or decline it.' },
    ],
  },
  {
    id: 'serving-schedule', title: 'The Serving Schedule', audience: 'everyone',
    menu: 'worship', page: 'service-roster',
    blocks: [
      { p: '**Worship → Service Roster**, on its **Scheduled** tab, shows who leads singing, prays, reads scripture and serves the Lord\'s Supper at each service. The month is shown a card per service, and every service has its own link — **Copy link** on its card — that opens the schedule straight on it, the same as each service\'s link on Submit a Service. A month is filled from what everyone has said on **Settings** — glad to, willing, or would rather not — and the days people are away.' },
      { chart: { title: 'What feeds the roster', start: 'prefs', nodes: [
        { id: 'prefs', kind: 'step', label: 'Everyone sets their preferences' },
        { id: 'away', kind: 'step', label: 'Everyone marks their time away' },
        { id: 'build', kind: 'step', label: 'The schedule keeper chooses Build a month' },
        { id: 'month', kind: 'outcome', tone: 'neutral', label: 'A filled-in month to adjust by hand' },
      ], edges: [{ from: 'prefs', to: 'build' }, { from: 'away', to: 'build' }, { from: 'build', to: 'month' }] } },
      { p: '**Building a month.** The schedule keeper chooses **Build a month**, the month, and the services to lay out. Every service gets a slot for each job it needs, and the slots are filled from the men who are glad or willing to do that job — never one who is away that day or already serving at that service — with the turns spread out and chance deciding the rest, so building twice gives two different, equally fair months. Building again only adds what is missing and fills what is still open; a name already there is never moved. Open slots are highlighted and counted.' },
      { p: '**Changing a name.** The schedule keeper clicks any name (or an open slot) to change it. The men who fit best come first — free that day and glad or willing — each with how many turns he already has that month; **Show everyone** lists the rest and why each is not a fit, and any name can be typed in. Nobody is emailed while the month is being worked on: **Email everyone (PDF)** sends each man his jobs for the month, and the whole month to the congregation, when it is ready — each with the month attached as a PDF: a landscape roster with a table for each service, the jobs down the side and the dates across, set large enough to read on a phone or print for the fridge. **Download PDF**, on the Serving Schedule for everybody, gives you the same PDF to print or keep.' },
      { p: '**Your jobs.** At the top of the Scheduled tab, **Your jobs this month** lists everything you are down for this month — and next month, once it is built — whichever month the schedule below is showing. Each one says whether you have already asked to be replaced, and **Show** takes you to that service.' },
      { p: '**Time away.** The **My time away** button on the Scheduled tab blocks out days you will not be here — a holiday, a hospital stay. Nobody will be scheduled on those days. Each man keeps his own; the schedule keeper can do it for him by opening his name on the **Preferences** tab.' },
      { workflow: 'serving-replacement', intro: '**Asking to be replaced.** If you cannot do a job you are down for, choose **Ask to be replaced** beside it and say why if you like. Whoever keeps the schedule is emailed, told on their bell, and finds it in **My Inbox**; your name stays on until they have sorted it out, so a gap is never left that nobody knows about. They put someone else in, leave the slot open, or — if you have talked — keep you on, and you are told which. In **My Inbox** the request suggests who could take it — men free that day who are glad or willing to do the job, fewest turns first — and choosing one settles it. A slot waiting on a replacement is marked on the schedule, and the schedule keeper sees every open request at the top of the Scheduled tab, with a history of every request and how it ended. Admins are only asked when nobody else keeps the schedule, but they can see the history.' },
      { p: '**The jobs each service needs.** The schedule keeper chooses them with **Setup → Jobs for each service** — Sunday morning, Sunday evening, Wednesday, and each special service. A job can be needed more than once — Sunday morning has six **Communion Assist** slots beside the **Communion** — and the number beside a ticked job says how many. Building a month lays out those jobs; building a month again adds only what is missing (a second communion assist, say) and fills it, and **Setup → Add a single job** adds a one-off.' },
      { p: '**Special services.** A gospel meeting, a singing — anything that is not every week — is added by the schedule keeper with **Setup → Add a special service**: which service, the first and last night, and the jobs it needs each night. It then shows on **Upcoming Service** like any other, its song leader is reminded, and its parts are filled from the names put against it. The services to choose from are the church\'s own list of services; a kind not on it yet — a youth rally, a lectureship — the schedule keeper adds right there with **A kind of service not on the list**. Bible classes are never offered, since nobody is rostered for them. **Take … off the list** retires a kind that is no longer held; one still on the schedule ahead has to be removed from the schedule first.' },
      { p: '**Removing a service.** A service that is not happening after all — a cancelled Wednesday, one night of a meeting — comes off the schedule with **Remove** on its card, with every slot it had. Anyone who was down for it is told on their bell, and a replacement still being asked about is closed.' },
    ],
  },
  {
    id: 'communion-prep', title: 'Communion preparation', audience: 'everyone',
    menu: 'worship', page: 'communion-prep',
    blocks: [
      { p: '**Worship → Communion Preparation** is the sign-up list for preparing the Lord\'s Supper: one name for each month of the year. Choose **Sign up** on an open month to put your name down, and **Take my name off** if you can no longer do it. A month that has already begun cannot be changed from here.' },
      { p: 'A week before your month begins you are emailed a reminder. If you sign up (or are put down) less than a week before, the reminder comes straight away.' },
      { p: 'Whoever holds **Communion Preparation** starts each year\'s list with **Start the list** — this year\'s or up to two years ahead — and can put anybody\'s name against a month, or clear one, when somebody says so in person. A name that matches the member directory is reminded at the address the directory has.' },
      { chart: flow('A month of communion preparation', ['The keeper starts the year', 'You sign up for a month', 'A reminder a week before', 'You prepare that month']) },
    ],
  },
  {
    id: 'rotations', title: 'Rotations', audience: 'everyone',
    menu: 'congregation', page: 'rotations',
    blocks: [
      { p: '**Our Church Family → Rotations** keeps track of anything the church takes in turns — teaching a class, hosting a baby shower — so nobody has to remember who went last. Each rotation is a line of people, and the first one in line is **next up**. If you are next, the rotation says so, and you will have had an email and a notification.' },
      { p: 'A rotation\'s **coordinators** run it. When a turn comes round they **give the turn** to whoever is next (with a date and a note if they like), and that person goes to the back of the line. If she cannot do it this time and somebody else steps in, the turn is given to the one who stepped in, and she keeps her place at the front. A turn with a date still to come is shown as **upcoming**; cancelling it puts that person back at the front.' },
      { list: [
        '**Send to the back** — somebody passes this time without taking a turn.',
        '**Sitting out** — somebody keeps their place but is passed over until they are back (a new baby, a busy season).',
        '**Move up / Move down** — change the order. Changing the order tells nobody.',
        '**Let them know** — email whoever is next up straight away.',
      ] },
      { p: 'Whoever is next up is told automatically whenever the rotation moves on — when a turn is given or somebody is sent to the back — and only once for each time they come to the front.' },
      { p: 'When a coordinator gives you a turn with a date, you are emailed straight away with the date and any note, and again a week before as a reminder (a turn less than a week away gets just the first email).' },
      { p: 'Every rotation has its own link. Choose **Copy link** on a rotation to share it or bookmark it; it opens straight on that rotation for anyone signed in.' },
      { p: 'Whoever holds **Rotations** starts a rotation, chooses its coordinators from the member directory, and can retire one (it is hidden but kept) or delete it.' },
      { chart: flow('A turn on a rotation', ['You come to the front', 'You are emailed', 'Coordinator gives turn', 'You go to the back']) },
    ],
  },
  {
    id: 'worship-participation', title: 'The Service Roster', audience: 'everyone',
    menu: 'worship', page: 'service-roster',
    blocks: [
      { p: 'Whoever keeps the serving schedule (and admins) sees two more tabs on the **Service Roster**, **Preferences** and **Analysis**; nobody else does. Opening a man\'s name on **Preferences** is where the schedule keeper writes down what he will do and the days he is away, when he says so in the foyer rather than on **Settings**. Both tabs show worship participation. Nothing has to be entered for those: the serving schedule, as it was last left, is taken to be what happened. When somebody swaps or drops out, change the schedule and the record follows.' },
      { p: 'The **Analysis** tab shows, for the last few months: who is carrying the load and in which jobs, how many different men have done each job, the jobs never filled, and the men who said they would do a job and have not been used for it. Choose a man to see his own record, what he is down for next, and what he said beside what he has done.' },
      { p: 'The **Preferences** tab lists every man against every job, with what he has said (glad to, willing, rather not, or nothing yet) and how often he has served it. Above it, how each job is covered; a job with fewer than three men glad or willing is marked thin. Men set their own on **Settings**; the schedule keeper can record them for him by opening his name.' },
    ],
  },
  {
    id: 'guests', title: 'Guests and following up', audience: 'everyone',
    menu: 'congregation', page: 'visitors',
    blocks: [
      { p: '**Our Church Family → Guests** lists everyone who has visited, each visit, who invited them, and whether anybody has been in touch yet. The **All follow-ups** tab arranges them by where that stands: nobody has reached out, someone is on it, reached, or never reached. **Follow Up**, at the top of the page, is where a follow-up is started or worked through.' },
      { workflow: 'visitor-follow-up', intro: 'The **Follow up** button on a guest asks somebody to get in touch. Whoever is asked sees it in **My Inbox**, with the guest\'s phone number and email. Phoning or emailing them closes it; no answer brings it round for another try.' },
    ],
  },
  {
    id: 'church-groups', title: 'Church Groups', audience: 'everyone',
    menu: 'congregation', page: 'groups',
    blocks: [
      { p: '**Our Church Family → Church Groups** has each small group: who is in it, who leads it, and its meetings. The groups you are in are at the top.' },
      { chart: flow('A group meeting', ['The leader posts it', 'The group is emailed', 'Members say if coming', 'Leader records who came']) },
      { list: [
        'Say whether you are coming, and how many you are bringing, on the meeting itself. You can sign up to bring something from its list, and reply underneath.',
        'Leaders can write down an answer for a member who does not use the portal.',
        'If a meeting is called off, the group is told. If its time or place changes, the people who said they were coming are told.',
        'After a meeting, the leader writes down how many came. That is what the church\'s record keeping checks for.',
      ] },
    ],
  },
  {
    id: 'newsletter', title: 'The weekly newsletter', audience: 'everyone',
    menu: 'office', page: 'bulletin',
    blocks: [
      { p: 'Whoever looks after the newsletter writes it on **Church Office → Weekly Newsletter**. Most of it fills itself in from the rest of the portal:' },
      { list: [
        'Reminders and coming events, from the announcement board',
        'Last week\'s attendance, and the offering from Contributions',
        'The duty roster, from the Serving Schedule',
        'Birthdays and anniversaries, the elders and deacons, and each group\'s contact',
      ] },
      { p: 'Only the prayer lists and a few notes are typed each week. It is exported as a Word document or a PDF, and can be emailed to a mailing list with the PDF attached.' },
    ],
  },
  {
    id: 'announcements', title: 'Announcements, calendar and the foyer screen', audience: 'everyone',
    menu: 'congregation', page: 'announcements',
    blocks: [
      { p: '**Our Church Family → Announcements** and **Our Church Family → Church Calendar** share their events, so nothing is typed twice. Anyone can reply under an announcement.' },
      { p: '**Fullscreen Display** on the Announcements page turns the current announcements into a slideshow for the screen in the foyer.' },
    ],
  },
  {
    id: 'giving-attendance', title: 'Attendance and contributions', audience: 'everyone',
    menu: 'resources', page: 'attendance',
    blocks: [
      { p: '**Grow → Attendance** and **Contributions** show the counts and weekly totals, with trends over time.' },
      { note: 'Contributions are one total per week. Nobody\'s individual giving is recorded anywhere in the portal. Only the counters (and admins) can enter a week\'s total.' },
    ],
  },
  {
    id: 'member-attendance', title: 'Member attendance', audience: 'everyone',
    menu: 'office', page: 'member-attendance',
    blocks: [
      { p: '**Church Office → Member Attendance** is for whoever holds the Member Attendance area (and admins); nobody else can see who was at a service. Pick the date and the service, then go down the roll: everybody in the directory, by surname, with their photo.' },
      { steps: [
        'Tap a photo or name to step through the statuses — Present, Sick, Out of town, Absent, then back to not marked — or tap the status you want under the name.',
        'Use the letters down the side of the screen to jump through the alphabet.',
        'When only the absent are left, **Mark everyone left as** marks the rest at once.',
      ] },
      { p: 'Every tap is saved as it is made. **Statuses** changes the list: add one, rename it, choose its colour and whether it counts as present. A status somebody has been marked with is retired rather than removed.' },
      { p: 'The **Analytics** tab shows the whole congregation for a number of weeks — the rolls taken, how many were present, each roll by status, and who has not been here lately. Choose a member from the dropdown to see just them.' },
      { p: '**Import from Excel** brings in the weekly attendance sheets: one sheet per date, with the date at the top, the colour legend under it ("Green = Present"), and each person\'s name coloured for how they were marked. Choose every week\'s file at once. The import reads each sheet\'s date (or the date in its file name, or one you type), suggests a status for each colour from the legend — a name left uncoloured as Absent — and asks about any name the directory does not know, once however many sheets it is on. A legend colour with no status to match (such as Work) can be added as one there and then. A sheet with a row per member and a column per date can be imported too.' },
      { note: 'Somebody already marked for a date keeps their mark unless you tick to let the spreadsheet win, so importing the same sheets twice changes nothing.' },
      { note: 'Somebody left unmarked on a roll is counted as not marked, never as absent.' },
    ],
  },
  {
    id: 'signups', title: 'Sign-ups', audience: 'everyone',
    menu: 'congregation', page: 'signups',
    blocks: [
      { p: '**Our Church Family → Sign-Ups** is for anything the church needs people for — a fellowship meal, a meal train, a work day. Anybody can make one with **New sign-up**: a title, a description, and either **one date** (everything happens that day) or **several dates** (the same sign-up each day). Then say **what is needed** and how many of each — or leave the number blank for as many as like — and, if you like, allow **free sign-ups**, where people write what they will bring.' },
      { p: 'Every sign-up has its own link — **Copy link** — to send to anyone. Choose **Sign up** beside what you will do; **Take my name off** if you cannot. A full item, a date that has passed, and a closed sign-up take no more names.' },
      { p: 'Each sign-up\'s dates also show on **Our Church Family → Church Calendar**, marked **Sign-up:** with how many are still needed. They are read-only there: choose one to open the sign-up itself.' },
      { p: 'Whoever made a sign-up keeps it: they can change it, close or delete it, put somebody else down or take a name off, and **Email** the people on it. The email starts with their own words, then the sign-up as it stands — when, what for, what is still needed — and its link, so nothing has to be typed twice. They see it before it goes.' },
      { p: 'Whoever holds **Sign-Up Manager** can do the same to every sign-up, email a whole distribution group about one, and see **Analytics**: how many sign-ups and names there have been, how full the lists are, who signs up most, sign-ups by month, and the lists coming up that are still short.' },
      { chart: flow('A sign-up, start to finish', ['A member makes the sign-up', 'They email about it', 'People sign up', 'The day comes']) },
    ],
  },
  {
    id: 'bible-class', title: 'Bible Class', audience: 'everyone',
    menu: 'resources', page: 'bible-class',
    blocks: [
      { p: '**Grow → Bible Class** has the class questions and lesson planning, and the Bible Quiz, Bible Jeopardy and Memory Verses, each described below.' },
    ],
  },
  {
    id: 'bible-quiz', title: 'Bible Quiz', audience: 'everyone',
    menu: 'resources', page: 'bible-class',
    blocks: [
      { p: '**Grow → Bible Class → Bible Quiz** has 1,000 questions from Genesis to Revelation, in 23 sections from the Patriarchs to Memory Verses — multiple choice, true or false, and short answer — each one easy, medium or hard, and each telling you where in the Bible its answer is.' },
      { p: '**Single player.** Choose a difficulty (or mixed), 10 or 20 questions, and any sections you like, then **Start**. A right answer is worth 1 point on easy, 2 on medium and 3 on hard. Short answers are marked for you: capitals, punctuation and "forty" or "40" do not matter. The game favors questions you have not seen yet, and one you leave part way through carries on next time you open it.' },
      { p: '**Leaderboard.** Every member who has played, ranked by points, for all time or this month, with how often they are right and their best game. Every answer counts, so stopping a game early never helps anyone.' },
      { p: '**Classroom (teams).** The teacher sets up 2 to 6 teams, with the players on each if they like — the game then calls each player up in turn. Choose the difficulty, sections and question types, and the teams race around the Bible Bowl Stadium: a right answer moves 2 squares on an easy question, 3 on medium, 4 on hard. Short answers are read aloud and the teacher marks them, with the expected answer shown.' },
      { p: '**Flagging a question.** If a question looks wrong — the answer key, an answer of yours that should have counted, or the wording — choose **Flag this question** after answering it, or from **Your answers** at the end of a game, which lists every question with what you said and the right answer. A teacher can flag one from the classroom game too. You are told what was decided.' },
      { p: 'Whoever holds **Bible Quiz Keeper** sees the flags on a **Flags** tab. **Credit this answer** marks it right for everyone who gave it, puts their points right on the leaderboard, and counts it from then on. **Take out of play** keeps a question out of every game until it is put back; **Mark fixed** and **Dismiss** answer the flag without changing anything.' },
      { chart: flow('A single-player game', ['Choose difficulty and length', 'Answer each question', 'See the answer and verse', 'Climb the leaderboard']) },
    ],
  },
  {
    id: 'bible-jeopardy', title: 'Bible Jeopardy', audience: 'everyone',
    menu: 'resources', page: 'bible-class',
    blocks: [
      { p: '**Grow → Bible Class → Bible Jeopardy** is for review games in class. A game is built in Excel: choose **Download the template**, fill in the **Board** sheet — a category name, then a clue, its answer and its points on each row, up to 6 categories of up to 6 clues — and type **yes** under **Daily Double** beside any clue you like. The **Final** sheet holds Final Jeopardy, or leave it empty.' },
      { p: '**New game** uploads the filled-in template with a name and its **author** — you, unless you are putting up a game somebody else wrote. If anything needs putting right — a clue with no answer, points that are not a number — you are told which row, and nothing is saved until it reads cleanly. Every game has its own link (**Copy link**), and the list can be searched by a game\'s name, its author, who uploaded it, or anything on its board. The **Author** list beside the search shows one author\'s games, and so does clicking the author\'s name on a game.' },
      { chart: flow('A Bible Jeopardy game', ['Download the template', 'Fill it in in Excel', 'Upload it with a name', 'Play it in class']) },
      { p: '**Playing.** **Play this game** puts the board on the screen; **Full screen** fills the projector. Name the teams (or play without scores), pick a square, show the answer, and give or take its points from each team. A Daily Double asks which team chose it and what they bet first. Final Jeopardy takes each team\'s bet, then the clue, then marks each team right or wrong and names the winner. **Undo last score** takes back a mistake, and a game part way through carries on if the page is refreshed.' },
      { p: 'Whoever made a game can rename it, change its author, upload a corrected template (its link stays the same), or delete it. Whoever holds **Bible Quiz Keeper** can do the same to every game.' },
    ],
  },
  {
    id: 'memory-verses', title: 'Memory Verses', audience: 'everyone',
    menu: 'resources', page: 'bible-class',
    blocks: [
      { p: '**Grow → Bible Class → Memory Verses** helps anybody learn scripture by heart, at home or in class. Its own how-to sits at the top of the app. The **Library** holds sets of verses on one subject — 14 built in, from First Verses for the youngest classes to The Beatitudes — and any set a member adds. Search it for a word, a reference or a topic, and narrow it by **category**, **difficulty** (beginner, intermediate, advanced), **age group** and **translation**.' },
      { p: '**Practising.** Open a set and choose **Practise**, then any of five games: **Flash cards** (say the verse, turn the card over to check), **Fill in the blanks** (choose how many words to hide), **First letters**, **Word order** (tap the shuffled words back in order) and **Type it out** (see the words you missed). Each verse you get right comes back later — tomorrow, in 3 days, a week, two weeks — and one you miss comes back first; right three times in a row, it counts as learned. **My practice** shows what is due today, verses learned and your streak of days. Your practice is yours alone.' },
      { chart: flow('Learning a verse', ['Open a set', 'Play any of the games', 'Right: it comes back later', 'Three in a row: learned']) },
      { p: '**Making a set.** **Make a new set** takes a title, a category, difficulty and age group, the translation, a few tags, and the verses — typed one at a time or pasted several at once. Everybody can find it. Whoever made a set can change or remove it; a built-in set is an admin\'s to correct and is never removed, but **Make a copy** gives anybody their own version to change.' },
      { p: '**Classes and scores.** Any member can start a class under **My classes**, add students — from the directory, or a typed name for a child or visitor not in it — and add other teachers. Choose the set the class is learning and, as each student recites, tap the stars: ★★★ word-perfect, ★★ one or two helps, ★ a lot of help. The best score on each verse counts toward the class\'s **board**, for the quarter or all time. Only a class\'s teachers see it. A student — and a parent for a child in their household — sees their own scores under **My scores** and is told on their bell.' },
      { p: '**Present mode.** **Present** puts any game on a TV or projector in large type for the whole class; nothing played there is saved to anybody\'s practice.' },
      { note: 'The built-in sets are in the New American Standard Bible (1995), quoted by permission of The Lockman Foundation, whose notice is shown in the app. A member\'s own set can be in any translation they name.' },
    ],
  },
  {
    id: 'work-and-school', title: 'Work & School and Find by work', audience: 'everyone',
    menu: 'me', page: 'profile',
    blocks: [
      { p: 'Each person in the directory can add what they do. On **Settings**, open **Work & School** on anybody in your household and start typing a job in your own words ("RN", "lineman", "preacher"): pick the suggestion that fits, or keep what you typed. Tick **Retired** or **Stay at home** (one or the other) and the job becomes a prior occupation, shown as "(Retired) Electrical Engineer". An employer and one second occupation are optional.' },
      { p: '**Categories.** Each occupation is filed under a category for Find by work. A job picked from the list goes in its own field by itself ("Registered Nurse" in Healthcare), and **Category** under the job shows which. Pick another if it fits better, or choose **+ Add a new category** to make one of your own ("Homeschool Co-op"); everybody can pick it as soon as it is added. If the name is already there it is picked for you, and if it is spelled nearly the same as one that is there you are asked **Did you mean…?** first.' },
      { p: 'For a student, tick **Currently a student** and choose K-12, College, Graduate school or Trade school. K-12 asks for a grade; the others ask for a major or concentration, picked the same way. A school name is optional. A child\'s school is only shown to other families when a parent turns on **Show the school name**.' },
      { p: 'What you save shows as one grey line under the name on the **Member Directory**, for every approved member to see; there is no switch to hide it. **Find by work** on the same page finds people by job, field, major or workplace: first the same work, then the same line of work, then related fields. Tap a field to see everybody in it, or **Students** to see them by grade and major. **Clear filters** puts the search, the chips and the retired tick back, and **Back to the list of fields** returns to the fields.' },
      { p: 'Whoever looks after the directory can fill this in for anybody, and under **Find by work → Typed titles** can match a job somebody typed to the list, or teach the list a word the congregation uses. They also get **Download members by field**, an Excel file of everybody by field with a sheet of students; with a field or search picked, it downloads just that list.' },
      { p: 'Under **Find by work → Categories** they see every occupation and the category it is in, with those in none at the top. Tick any, anybody\'s, and **Move** them to another category, or back to the one their job gives. A category a member added can be renamed, merged into another (everybody in it moves) or removed (its jobs go back to the category their job gives); the built-in fields stay as they are. Each change is in the action history.' },
      { note: 'The job titles and related jobs come from the O*NET 31.0 Database by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), used under the CC BY 4.0 licence (creativecommons.org/licenses/by/4.0) and modified for the portal: trimmed to titles, codes and related jobs, with a few local words added. USDOL/ETA has not approved, endorsed or tested these modifications. College majors come from the Classification of Instructional Programs (CIP 2020) by the National Center for Education Statistics.' },
    ],
  },
  {
    id: 'livestreams', title: 'Livestreams', audience: 'everyone',
    menu: 'worship', page: 'livestreams',
    blocks: [
      { p: '**Worship → Livestreams** is the church\'s YouTube channel, newest first.' },
    ],
  },
  {
    id: 'birthdays-anniversaries', title: 'Birthdays & Anniversaries', audience: 'everyone',
    menu: 'congregation', page: 'anniversaries',
    blocks: [
      { p: '**Our Church Family → Birthdays & Anniversaries** shows whose are coming up, from the church website and from what members give on Settings, with the year and the age or years married where the year is known and you may see it. A birthday or anniversary given on a profile shows its month and day to everybody; its year is kept to the church office (admins and directory keepers), who use it to help organize classes and groups. **Married to**, beside the anniversary on a profile, links a husband and wife in the same household so they keep one anniversary: a change on either profile shows on both, and they are listed here together. Whoever looks after the directory can add a year to one from the church website, and tick Hide from members to keep it to admins and directory keepers.' },
    ],
  },
  {
    id: 'elders-deacons', title: 'Elders & Deacons', audience: 'everyone',
    menu: 'congregation', page: 'leadership',
    blocks: [
      { p: '**Our Church Family → Elders & Deacons** shows who they are and what each looks after.' },
    ],
  },
  {
    id: 'member-match', title: 'Member Match', audience: 'everyone',
    menu: 'resources', page: 'member-match',
    blocks: [
      { p: '**Grow → Member Match** is a game for learning names and faces from the directory photos.' },
    ],
  },
  {
    id: 'emails', title: 'Emails the portal sends', audience: 'everyone',
    menu: 'basics',
    blocks: [
      { p: 'The portal only emails you for a reason. These are all of them:' },
      { emails: true },
    ],
  },
  {
    id: 'report-a-problem', title: 'Reporting a problem', audience: 'everyone',
    menu: 'basics',
    blocks: [
      { p: '**Report a problem**, at the bottom of every page, goes to every admin. Say what happened and how much it is in your way; a screenshot helps. The page you were on is sent with it automatically. You hear back through your bell when its status changes.' },
      { chart: { title: 'Reporting a problem', start: 'report', nodes: [
        { id: 'report', kind: 'step', label: 'Anyone reports a problem' },
        { id: 'notify', kind: 'step', label: 'Every admin is told' },
        { id: 'work', kind: 'step', label: 'An admin updates it' },
        { id: 'back', kind: 'outcome', tone: 'good', label: 'You are told it changed' },
      ], edges: [{ from: 'report', to: 'notify' }, { from: 'notify', to: 'work' }, { from: 'work', to: 'back' }] } },
    ],
  },

  {
    id: 'admin-accounts', title: 'Accounts and access', audience: 'admins',
    menu: 'admin', page: 'users',
    blocks: [
      { p: '**Admin → Members & Access** is where new accounts wait. Approving one lets them in and links them to their directory entry. From the same page, give each person only the areas they look after — the songs, the guests, the counters\' contributions — rather than making them an admin.' },
      { steps: [
        'Open the waiting account and check it is somebody you know.',
        'Approve it, and match it to the right directory entry.',
        'Grant the areas they look after, if any.',
      ] },
      { p: '**View as.** An admin sees every button, so "the Add button is missing for me" is hard to answer from an admin account. **View as** on a member\'s row shows the portal exactly as they see it. It is not read-only: anything you change while viewing is really changed, and the Action History records both of you. A banner stays at the top until you stop.' },
      { note: 'Only an admin can use View as, and never on another admin.' },
      { p: '**Admin → Welcome Tour** shows how the welcome tour is going: how many members were offered it, started it and finished it; how long it took (time counted only while the page was open in front of them); each step, with how many reached it, how long they spent on it, and how many stopped there; phones against computers; how often it is taken again; and whether people filled in their profile during the tour. Below that, a line for each member. **Offer again** shows them the tour the next time they open the portal — for a pilot member who never had it, say. Viewing the portal as a member never counts as their tour, and nothing they type on the pages is kept with it.' },
    ],
  },
  {
    id: 'admin-record-keeping', title: 'Record Keeping', audience: 'admins',
    menu: 'office', page: 'record-keeping',
    blocks: [
      { p: '**Church Office → Reports & Record Keeping**, on its **Record Keeping** tab (for admins, and anyone given Reports & Record Keeping), checks week by week that the records are being kept:' },
      { list: [
        '**Songs** and **guests** for every tracked service — Sunday morning and Wednesday evening every week; Sunday evening and gospel meetings in the weeks they are held',
        '**The roll call** of members at each of those services, from the first roll anybody took',
        '**The contribution** each Sunday',
        '**How many came** to each group meeting',
      ] },
      { p: 'A gap links to the page that fills it. When there was genuinely nothing to record — no guests, or the service did not happen — mark it so, and it stops being reported. Which services are tracked, and on which day, is under **Which services are tracked**.' },
      { chart: flow('The Monday reminder', ['Monday, 9:00 AM', 'Report finds gaps', 'Each keeper is emailed', 'They fill the gaps']) },
      { p: 'Each person hears only about what they look after; whoever holds Reports & Record Keeping hears about all of it. Nothing is sent when nothing is missing. **Send reminder now** sends it straight away.' },
    ],
  },
  {
    id: 'weekly-reports', title: 'The weekly reports', audience: 'admins',
    menu: 'office', page: 'record-keeping',
    blocks: [
      { p: 'Two reports go out by email each week as a PDF, each covering Sunday to Saturday and then the year so far:' },
      { table: { head: ['Report', 'What it is', 'Who gets it'], rows: [
        ['Weekly Summary', 'The week at a glance: attendance against the four weeks before, the contribution, guests, the portal (members who used it, on a phone, changes made, inactive members, busiest days, most-opened pages, what members did), the roll call, serving and follow-ups; then the year in charts', 'Whoever holds **Weekly Summary Report**'],
        ['Weekly Analytical Report', 'The detail behind it: every service against the four weeks before and last year, guests by name, members missing three in a row, open serving jobs, meetings and songs; the portal day by day and page by page, records kept by area and by whom, and members inactive 30+ days by name; then the year month by month', 'Whoever holds **Weekly Analytical Report**'],
      ] } },
      { p: 'A report nobody holds goes to the admins. Both are also on **Church Office → Reports & Record Keeping**, each on its own tab, for any week — with **Download PDF** for the same file the email carries. The summary never names anybody; the analytical report does.' },
      { p: '**When they are sent.** An admin sets the day and time for each on the **Settings** tab (Sunday at 3:00 PM unless changed), or turns one off, and **Send now** sends the week just ended straight away. A report sent on a Saturday covers that week; on any other day, the week that ended the Saturday before.' },
      { p: '**How the portal is counted.** From the day the reports began, the portal notes each member once a day they use it (and whether on a phone or a computer) and how often each page is opened — never what anybody read or typed. An admin viewing the portal as somebody else is not counted as them. Inactive members are listed once 30 days have been counted.' },
    ],
  },
  {
    id: 'admin-worship', title: 'Running Upcoming Service', audience: 'admins',
    menu: 'worship', page: 'upcoming',
    blocks: [
      { p: 'Whoever holds **Worship Organizer** is emailed when a service is submitted, and confirms it from the email\'s link or from Order of Worship. The **Service Parts** tab keeps:' },
      { list: [
        '**The parts** — what each collects (a song, a person, a detail such as the passage) and which Serving Schedule job already names the person',
        '**The usual order** — the default order every service starts from, and any service that runs differently (Wednesday) can have its own. **Use this order for every service** puts them all back on the default',
        '**Service times** — when each service starts; the song leader\'s 96- and 24-hour reminders count back from these',
      ] },
      { p: 'Whoever holds **Song Tracker** tidies the song list from **Song Tracker → Library**: correct a title or number, or merge a duplicate into the song it repeats. Old history can still be brought in from capshawchurch.org with **Import**; nothing is sent back to that site.' },
      { p: '**Adding a service by hand.** A service that was never submitted here — or an old one off a paper order of worship — goes straight into the history with **Song Tracker → History → Add**: the date, which service, the song leader, and the songs in the order they were sung. Open any service in the history to **Edit** it or **Remove** it. A service planned on **Submit a Service** needs none of this; it is recorded by itself once it is confirmed.' },
    ],
  },
  {
    id: 'admin-emails', title: 'Email and the outbox', audience: 'admins',
    menu: 'office', page: 'emails',
    blocks: [
      { p: '**Church Office → Emails** lists every kind of email the site sends, in four tabs (Notifications, Bulletin, Groups, Reports), with how many went in the last 30 days, a preview of each, and every message sent — searchable, and each can be opened.' },
      { p: 'Every email is queued first and sent from the queue, so a mail server being down never loses one; the queue is retried every five minutes, and **Send waiting mail now** tries at once.' },
      { note: 'While the server is in test mode (MAIL_REDIRECT_TO is set), every email goes to that one address instead of its real recipient, and the Emails page says so at the top.' },
      { p: '**Admin → Email Delivery** lets some of it through while test mode is on. Turn on a role (Admins, or an area such as Song Tracker) and everyone given it gets their own email; add a person by name or address to let just them through, or to keep them redirected while their role is on — a person\'s own setting beats any role. **Everyone** at the top sends every email to the person it is for, bar anybody kept redirected by name; turning it off goes back to the roles and people as they were. The page lists exactly who is getting their own email and why. Nothing turned on means every email comes to the redirect address. Mail about a person\'s own account — confirming their address, telling them they are approved, a link to choose a new password — always goes to that person, test mode or not, since a link sent to anybody else is no use.' },
      { p: '**Church Office → Email Groups** decides who is on each mailing list. A church group\'s list follows its roll.' },
    ],
  },
  {
    id: 'admin-timers', title: 'What runs on its own', audience: 'admins',
    menu: 'admin',
    blocks: [
      { table: { head: ['When', 'What happens'], rows: [
        ['Every 5 minutes', 'Waiting email is sent'],
        ['Every 4 hours, and Refresh', 'The directory and other records are read from capshawchurch.org'],
        ['Monday, 9:00 AM', 'The missing-records reminder, if anything is missing'],
        ['96 and 24 hours before a service', 'The song leader\'s reminders'],
      ] } },
      { p: 'Each timed email is written down before it is sent, so restarting the server never sends one twice.' },
    ],
  },
  {
    id: 'admin-history', title: 'Action History, Church Records and Bug Reports', audience: 'admins',
    menu: 'admin', page: 'action-history',
    blocks: [
      { p: '**Admin → Action History** is every change anybody has made, with who, when, and the before and after. Filter it by area, by what happened, by who, or search it.' },
      { p: '**Admin → Church Records** edits any table directly, and its **Sample Data** tab fills the site with made-up records to look at — and takes exactly those back out again, touching nothing real. If something real has come to use a sample record — a sample song picked for a real service, say — that one record is kept and listed, and removing the batch again takes it once nothing uses it.' },
      { note: 'Church Records edits records directly. Prefer the page a record belongs to, where the checks are.' },
      { p: '**Admin → Bug Reports** is every problem reported, with the page it happened on and any screenshot. Move each through open, in progress, resolved or won\'t fix; the person who reported it is told.' },
    ],
  },
];

// ─── What a reader gets ───────────────────────────────────────────────────────

function isAdmin(user) {
  return user?.role === 'admin';
}

function areaRows() {
  return AREAS.map(a => [a.label, a.page, a.description]);
}

function emailRows() {
  // Required here rather than at the top: the catalog pulls in the mail
  // senders, which a test of this module may not want loaded until asked.
  const { CATEGORIES, EMAILS } = require('../mail/catalog');
  const label = new Map(CATEGORIES.map(c => [c.id, c.label]));
  return EMAILS.map(e => [e.name, e.audience, e.trigger, label.get(e.category) || '']);
}

function workflowChart(id) {
  const def = listDefinitions().find(d => d.id === id);
  return def ? engine.describe(def) : null;
}

// Blocks with everything dynamic filled in, ready to draw.
function resolve(block) {
  if (block.areas) return { table: { head: ['Area', 'Page', 'Who holds it can'], rows: areaRows() } };
  if (block.emails) return { table: { head: ['Email', 'Who gets it', 'When', 'Kind'], rows: emailRows() } };
  if (block.workflow) {
    const chart = workflowChart(block.workflow);
    return chart ? { workflow: block.workflow, intro: block.intro, chart } : { p: block.intro || '' };
  }
  return block;
}

// Where a section sits in the outline: its menu, then its page within that
// menu (a section about no one page after those that are), then as listed.
// A section with no known menu goes with the basics rather than being lost.
function placeOf(section, index) {
  const m = MENUS.findIndex(menu => menu.id === section.menu);
  const menu = MENUS[m] || MENUS[0];
  const p = menu.pages.indexOf(section.page);
  return [Math.max(m, 0), p === -1 ? menu.pages.length : p, index];
}

function byPlace(a, b) {
  for (let i = 0; i < a.place.length; i++) if (a.place[i] !== b.place[i]) return a.place[i] - b.place[i];
  return 0;
}

function sectionsFor(user) {
  const admin = isAdmin(user);
  return SECTIONS
    .map((s, i) => ({ s, place: placeOf(s, i) }))
    .filter(({ s }) => s.audience === 'everyone' || admin)
    .sort(byPlace)
    .map(({ s, place }) => ({ ...s, menu: MENUS[place[0]].id, blocks: s.blocks.map(resolve) }));
}

// The menus a reader's sections fall under, in order, for the outline.
function menusFor(sections) {
  const used = new Set(sections.map(s => s.menu));
  return MENUS.filter(m => used.has(m.id)).map(({ id, label }) => ({ id, label }));
}

module.exports = { SECTIONS, MENUS, sectionsFor, menusFor, isAdmin };
