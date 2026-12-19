// ─── FAQ's ────────────────────────────────────────────────────────────────────
//
// The questions members ask most, answered in plain words. They are the first
// tab of My Church → FAQ's/How it works (client/src/components/HelpView.jsx);
// How It Works (server/lib/howItWorks.js) is the second tab and goes page by
// page in more depth.
//
// Like How It Works, the words live on the server so the questions for admins
// never reach anybody else: GET /api/how-it-works/faq sends only what the
// asker may read.
//
// Keep every answer true to the code. When a PR changes something an answer
// describes (how you sign in, who can edit a household, what reaches your
// phone, who can see what), it changes the answer here in the same PR. The
// privacy policy (client/public/privacy.html) says the same things about who
// sees what at more length, and the two should agree.
//
// A question is { id, topic, q, audience, blocks }. audience is 'everyone' or
// 'admins'; topic is the id of one of TOPICS below, which sets the order the
// page shows them in. Blocks are the same as How It Works' plain blocks:
//   { p: 'text' }      a paragraph; **bold** works inside it
//   { list: ['…'] }     bullet points
//   { steps: ['…'] }    numbered steps
//   { note: 'text' }    a highlighted aside
// server/tests/faq.test.js checks every question has a known topic, a unique
// id, a question mark, and only those blocks.

const TOPICS = [
  { id: 'account',       label: 'Signing in and your account' },
  { id: 'household',     label: 'Your details and your household' },
  { id: 'privacy',       label: 'Privacy: who sees what' },
  { id: 'notifications', label: 'Notifications and email' },
  { id: 'directory',     label: 'The directory and the Member Map' },
  { id: 'using',         label: 'Using the portal' },
  { id: 'help',          label: 'Getting help' },
  { id: 'admins',        label: 'For admins' },
];

const FAQS = [
  // ── Signing in and your account ────────────────────────────────────────────
  {
    id: 'who-can-use', topic: 'account', audience: 'everyone',
    q: 'Who can use the member portal?',
    blocks: [
      { p: 'The portal is a private website for the Capshaw church family. Everything in it is behind sign-in, so nobody outside the congregation can see the directory, the schedule or anything else here. Each new account is approved by one of the portal\'s admins before it can see anything.' },
    ],
  },
  {
    id: 'how-sign-in', topic: 'account', audience: 'everyone',
    q: 'How do I sign in?',
    blocks: [
      { p: 'Use whichever button on the sign-in page suits you: **Google**, **Facebook**, **Yahoo** (which takes AOL accounts too), **Microsoft** (Outlook, Hotmail and many work or school accounts) or **Apple**. You can also make an account with an **email address and a password**.' },
      { p: 'If you sign in with Google, Facebook, Yahoo, Microsoft or Apple, your password stays with them. The portal never sees it.' },
    ],
  },
  {
    id: 'waiting-page', topic: 'account', audience: 'everyone',
    q: 'I signed up, but all I see is a page saying I am waiting. What now?',
    blocks: [
      { p: 'A new account has to be approved by an admin before it can see anything. The admins are emailed about every new account, so you do not need to do anything else.' },
      { p: 'If you would like to hurry it along, the waiting page lists the admins with their cellphone numbers, so you can call or text one of them. **Check again** on that page looks to see whether you have been approved yet.' },
      { note: 'If you made your account with an email address, you will first get an email asking you to confirm it. That link works for two days.' },
    ],
  },
  {
    id: 'forgot-password', topic: 'account', audience: 'everyone',
    q: 'I forgot my password. How do I get back in?',
    blocks: [
      { p: 'Choose **Forgot your password?** on the sign-in page and enter your email address. We will email you a link to choose a new password. It works once, for an hour.' },
      { p: 'This is only for accounts made with an email address and a password. If you sign in with Google, Facebook, Yahoo, Microsoft or Apple, reset the password with that service instead.' },
    ],
  },
  {
    id: 'different-button', topic: 'account', audience: 'everyone',
    q: 'I used a different sign-in button than last time, and it says an admin has to confirm it. Why?',
    blocks: [
      { p: 'When a new way of signing in has the same email address as an account that is already here, the portal checks it really is you before joining the two. An admin is asked to confirm it, and you are told about it. Until then, sign in the way you did before.' },
      { p: 'This keeps somebody else from getting into your account just by using your email address on another service.' },
    ],
  },
  {
    id: 'no-email', topic: 'account', audience: 'everyone',
    q: 'The waiting page asks me to add my email address. Why?',
    blocks: [
      { p: 'Some services, such as a Facebook account made with a phone number, do not give the portal an email address. The portal needs one to tell you when you are approved and to match you to your family in the directory, so the waiting page asks you to add one and confirm it.' },
    ],
  },
  {
    id: 'stay-signed-in', topic: 'account', audience: 'everyone',
    q: 'How long do I stay signed in?',
    blocks: [
      { p: 'Each visit keeps you signed in a while longer. You are signed out when you choose **Sign out** (under your name at the top right), after 30 days without a visit, or 90 days after you last signed in, whichever comes first. Admins are signed out after 7 days without a visit.' },
      { p: 'On a shared or public computer, please sign out when you are done.' },
    ],
  },
  {
    id: 'need-an-app', topic: 'account', audience: 'everyone',
    q: 'Do I need to install an app?',
    blocks: [
      { p: 'No. Every page works in the web browser on a phone, a tablet or a computer, and there is nothing to install.' },
      { p: 'If you would like phone notifications on an iPhone or iPad, add the portal to your Home Screen first (see the notifications questions below). It then opens from its own icon, like an app.' },
    ],
  },

  // ── Your details and your household ────────────────────────────────────────
  {
    id: 'update-details', topic: 'household', audience: 'everyone',
    q: 'How do I change my phone number, email or other details?',
    blocks: [
      { steps: [
        'Open **Settings**: choose your name at the top right, or **My Church → Settings**.',
        'Under **Your details**, change what you need and save.',
      ] },
      { p: 'What you save shows in the Member Directory for everybody else straight away.' },
    ],
  },
  {
    id: 'edit-family', topic: 'household', audience: 'everyone',
    q: 'Can I change the details for my spouse or children?',
    blocks: [
      { p: 'Yes, if you are a parent in the household. Your household is everyone who shares your street address. Each parent can change everybody\'s details, the family photo and the household\'s address. Neither parent is above the other: both can change everything.' },
      { p: 'A child can keep their own entry up to date but cannot change anybody else\'s. The portal counts someone as a child when Work & School says they are a K-12 student, or when their birthday shows they are under 18. Everybody else at the address counts as a parent.' },
    ],
  },
  {
    id: 'household-wrong', topic: 'household', audience: 'everyone',
    q: 'Someone is missing from my household, or listed at the wrong address. How do I fix it?',
    blocks: [
      { p: 'Adding or removing a person is done by the church office, from the Member Directory. Let one of them know, or use **Report a problem** at the bottom of any page and say who is missing.' },
      { p: 'If your whole household has moved, you can change the address yourself (see the next question).' },
    ],
  },
  {
    id: 'moved', topic: 'household', audience: 'everyone',
    q: 'We moved. How do I change our address?',
    blocks: [
      { steps: [
        'Open **Settings** and go to **Household**.',
        'Under **Our address**, choose **Move household**.',
        'Start typing the new address and pick it from the suggestions. If it is not found, type it into the boxes instead.',
        'Tick who is moving. Anyone not ticked stays at the old address.',
        'Save. Everybody who moved gets the new address in one step.',
      ] },
      { p: 'Any parent in the household can do this.' },
    ],
  },
  {
    id: 'photos', topic: 'household', audience: 'everyone',
    q: 'How do I add or change a photo?',
    blocks: [
      { p: 'Open **Settings**. Your own photo is on your card under **Your details**, and the family photo is under **Household**.' },
      { p: 'When you choose a photo, you pick how big it is kept (Small, Medium, Large or Extra large) and see it at that size first. It is shrunk on your own phone or computer, so even a big photo goes up quickly, and its camera details and location are left behind.' },
    ],
  },
  {
    id: 'not-matched', topic: 'household', audience: 'everyone',
    q: 'Settings says my sign-in is not matched to anyone in the directory. What does that mean?',
    blocks: [
      { p: 'Your account is matched to your family\'s entry in the directory automatically when your sign-in email is the one the directory has. If you signed in with another address, the church office links it for you. Ask one of the admins, and they can do it from **Admin → Members & Access**.' },
    ],
  },
  {
    id: 'work-school', topic: 'household', audience: 'everyone',
    q: 'What is Work & School, and who sees it?',
    blocks: [
      { p: 'On **Settings**, **Work & School** lets you say what each person in your household does: a job, retired or stay at home, or a student\'s grade or course of study. It shows as one grey line under the name in the Member Directory, and **Find by work** uses it to find people in the same line of work.' },
      { p: 'Every approved member can see it, and there is no switch to hide it, so add only what you are happy to share. A child\'s school name is kept to your household unless a parent turns on **Show the school name**.' },
    ],
  },
  {
    id: 'birthdays', topic: 'household', audience: 'everyone',
    q: 'If I add our birthdays and anniversary, who sees the year?',
    blocks: [
      { p: 'Other members see only the month and day. The year is kept to the church office (the admins and whoever looks after the directory), who use it to help organize classes and groups.' },
      { p: '**Married to**, beside the anniversary, links a husband and wife in the same household so they share one anniversary. A change on either profile shows on both.' },
    ],
  },

  // ── Privacy: who sees what ─────────────────────────────────────────────────
  {
    id: 'who-sees', topic: 'privacy', audience: 'everyone',
    q: 'Who can see my information?',
    blocks: [
      { p: 'Only signed-in, approved members, and only what each page is meant to show. Nobody outside the congregation can see any of it.' },
      { list: [
        '**Every approved member** sees the directory: names, phone numbers, email addresses, home addresses, family photos, work and school, and the month and day of birthdays and anniversaries.',
        '**The church office** (the admins and whoever looks after the directory) also sees birthday and anniversary years, and can export the directory to a spreadsheet.',
        '**The admins** see the email address you sign in with and your account details.',
      ] },
      { p: 'The full details are in the **Privacy policy**, linked at the bottom of every page.' },
    ],
  },
  {
    id: 'map-off', topic: 'privacy', audience: 'everyone',
    q: 'Can we keep our home off the Member Map or out of the directory?',
    blocks: [
      { p: 'No. Every household with a street address is in the directory and on the Member Map, so the congregation can find one another. Both are seen only by signed-in, approved members.' },
      { p: 'You can correct your address on **Settings**, or use **Move household** if you have moved. If you have a safety concern, talk to the church office, who can leave a household off the map.' },
    ],
  },
  {
    id: 'attendance-giving', topic: 'privacy', audience: 'everyone',
    q: 'Can other members see whether I was at church, or what I give?',
    blocks: [
      { p: 'No. Only the people who keep the roll, and the admins, can see who was marked at a service.' },
      { p: 'Contributions are recorded as one total for each week. Nobody\'s individual giving is recorded anywhere in the portal.' },
    ],
  },
  {
    id: 'tracking', topic: 'privacy', audience: 'everyone',
    q: 'Does the portal track me, show ads or sell my information?',
    blocks: [
      { p: 'No. There is no advertising, no outside tracking or analytics, and your information is never sold or given away.' },
      { p: 'So the church can tell whether the portal is helping, it keeps a simple record of which days you opened it, whether on a phone or a computer, and which pages you opened. It does not record what you read or typed.' },
    ],
  },
  {
    id: 'phone-contacts-privacy', topic: 'privacy', audience: 'everyone',
    q: 'Can other members put my number in their phone?',
    blocks: [
      { p: 'Yes. Approved members can add the whole directory to their phone\'s contacts so they can reach one another, and each time somebody does, it is recorded. Everybody who does is asked to keep those details to themselves.' },
    ],
  },
  {
    id: 'delete-account', topic: 'privacy', audience: 'everyone',
    q: 'How do I delete my account?',
    blocks: [
      { p: 'Ask, and it will be done. Call the church office at (256) 771-0390, speak to one of the portal admins at church, or call or text one of the admins listed on the waiting page. Tell them the name and email address on the account, and which button you sign in with.' },
      { p: 'Deleting the account removes your sign-in and what goes with it. Your family\'s entry in the church directory is kept separately by the church office, and they can change or remove that too.' },
    ],
  },

  // ── Notifications and email ────────────────────────────────────────────────
  {
    id: 'phone-notifications', topic: 'notifications', audience: 'everyone',
    q: 'How do I get notifications on my phone?',
    blocks: [
      { steps: [
        'On an iPhone or iPad only: in Safari, tap **Share**, then **Add to Home Screen**, and open the portal from that new icon.',
        'Open **Settings** and go to **Notifications**.',
        'Choose **Turn on for this phone** and allow notifications when your phone asks.',
        'Choose **Send a test notification** to check that it works.',
      ] },
      { p: 'Do this once on each phone, tablet or computer you want them on.' },
    ],
  },
  {
    id: 'which-notifications', topic: 'notifications', audience: 'everyone',
    q: 'Can I choose which notifications I get?',
    blocks: [
      { p: 'Yes. Under **What reaches your phone** in **Settings → Notifications**, tick the kinds you want:' },
      { list: [
        '**Your serving and turns**, **Meetings and groups you are in** and **Worship planning** are on unless you turn them off.',
        '**Replies and answers**, **Classes** and **Site upkeep** are off unless you turn them on.',
      ] },
      { p: '**Quiet hours** hold anything that comes overnight until morning, 9 PM to 7 AM unless you change them. Only a one-line title shows on your lock screen, and tapping it opens the page it is about.' },
    ],
  },
  {
    id: 'emails', topic: 'notifications', audience: 'everyone',
    q: 'Why does the portal email me, and can I turn the emails off?',
    blocks: [
      { p: 'The portal only emails you for a reason, such as a job you have been given, a reminder before a service you are leading, or a change to something you signed up for. The **How it works** tab lists every email it sends, under **Emails the portal sends**.' },
      { p: 'Two emails can be turned off in **Settings → Notifications**, under **Email**: the **Monthly schedule summary** and **Your week, every Sunday**. Emails about jobs you are personally given still come, so nothing you are counted on for is missed.' },
    ],
  },
  {
    id: 'bell', topic: 'notifications', audience: 'everyone',
    q: 'What is the bell at the top of the page?',
    blocks: [
      { p: 'The bell lists what has happened that you have not seen yet, such as a meeting posted in your group, a reply, or an answer to something you asked for. Choosing one takes you to it. Phone notifications, if you turn them on, are a copy of your bell.' },
    ],
  },

  // ── The directory and the Member Map ───────────────────────────────────────
  {
    id: 'find-someone', topic: 'directory', audience: 'everyone',
    q: 'How do I find someone in the directory?',
    blocks: [
      { p: 'Open **Our Church Family → Member Directory**. Everybody is listed by family, with photos. The search box finds people by name, address, phone, email or work. On a phone, tap a number to call it or an email address to write to them.' },
      { p: '**Find by work**, on the same page, finds people by job, field, major or workplace.' },
    ],
  },
  {
    id: 'member-map', topic: 'directory', audience: 'everyone',
    q: 'What is the Member Map?',
    blocks: [
      { p: 'The **Member Map** tab of the Member Directory shows each household with a street address as a pin on a map, with the church buildings marked too. Choose **Map**, **Grid** or **Map + Grid** to see the map, the family cards or both, and search it by name or street.' },
      { p: 'A household is not on the map when the directory has no street address for it, or when the church office has left it off.' },
    ],
  },
  {
    id: 'directory-on-phone', topic: 'directory', audience: 'everyone',
    q: 'Can I put the church directory in my phone\'s contacts?',
    blocks: [
      { p: 'Yes. Open **Settings**, go to **Household**, and choose **Add the directory to my phone**.' },
      { list: [
        '**iPhone:** tap the button in Safari, then **Add All Contacts**.',
        '**Android:** open the downloaded file with Contacts.',
      ] },
      { p: 'Please keep those details to yourself.' },
    ],
  },
  {
    id: 'directory-wrong', topic: 'directory', audience: 'everyone',
    q: 'Someone else\'s details in the directory look wrong. Can I fix them?',
    blocks: [
      { p: 'Only that household, or whoever looks after the directory, can change their details. Let the person know, or tell the church office.' },
    ],
  },

  // ── Using the portal ───────────────────────────────────────────────────────
  {
    id: 'my-week', topic: 'using', audience: 'everyone',
    q: 'Where do I see what I am doing this week?',
    blocks: [
      { p: '**My Week**, the first page you see, lists what you are serving, signed up for and going to this week, and anything waiting on your answer. **Your week, every Sunday** in **Settings → Notifications** emails it to you on Sunday morning.' },
    ],
  },
  {
    id: 'cannot-serve', topic: 'using', audience: 'everyone',
    q: 'I cannot make a job I am scheduled for. What do I do?',
    blocks: [
      { p: 'Open **Worship → Service Roster** and choose **Ask to be replaced** beside the job. Whoever keeps the schedule is told and sorts it out. Your name stays on until they do, so the job is never left with nobody knowing.' },
      { p: 'To keep from being scheduled on days you will be away, use **My time away** on the same page.' },
    ],
  },
  {
    id: 'worship-jobs', topic: 'using', audience: 'everyone',
    q: 'How do I say which worship jobs I am willing to do?',
    blocks: [
      { p: 'On **Settings**, say for each job whether you are glad to do it, willing to, or would rather not. The serving schedule is filled from what everybody says there.' },
    ],
  },
  {
    id: 'text-size', topic: 'using', audience: 'everyone',
    q: 'Can I make the text bigger or the screen darker?',
    blocks: [
      { p: 'Yes. **Settings → Display** has **Text size**, which makes the words and buttons bigger everywhere, **Colors** (Dark is easier on the eyes at night, and High contrast makes text and borders stronger), and **Motion**, which turns off sliding and fading effects. Your choices follow you to any phone or computer you sign in on.' },
    ],
  },
  {
    id: 'tour', topic: 'using', audience: 'everyone',
    q: 'Can I take the welcome tour again?',
    blocks: [
      { p: 'Yes. Choose **Take the tour** at the top of this page, or from the menu under your name at the top right.' },
    ],
  },

  // ── Getting help ───────────────────────────────────────────────────────────
  {
    id: 'report-problem', topic: 'help', audience: 'everyone',
    q: 'Something is not working or looks wrong. How do I tell someone?',
    blocks: [
      { p: 'Choose **Report a problem** at the bottom of any page. Say what happened and how much it is in your way, and add a screenshot if you can. It goes to every admin, along with the page you were on. You hear back on your bell when they update it.' },
    ],
  },
  {
    id: 'who-to-ask', topic: 'help', audience: 'everyone',
    q: 'Who can I ask for help?',
    blocks: [
      { list: [
        '**The portal admins**, at church or by phone. Their names and cellphone numbers are on the waiting page you see before you are approved.',
        '**The church office**, at (256) 771-0390.',
        '**Report a problem**, at the bottom of every page, for anything that is not working.',
      ] },
    ],
  },
  {
    id: 'learn-more', topic: 'help', audience: 'everyone',
    q: 'Where can I read how a page works?',
    blocks: [
      { p: 'The **How it works** tab at the top of this page explains every part of the portal, menu by menu, with a search box. **Download PDF** there gives you the same thing to print or keep.' },
    ],
  },

  // ── For admins ─────────────────────────────────────────────────────────────
  {
    id: 'admin-approve', topic: 'admins', audience: 'admins',
    q: 'How do I approve a new account?',
    blocks: [
      { steps: [
        'Open **Admin → Members & Access** and find the waiting account.',
        'Check it is somebody you know.',
        'Approve it, and match it to the right directory entry.',
        'Give them the areas they look after, if any, rather than making them an admin.',
      ] },
    ],
  },
  {
    id: 'admin-view-as', topic: 'admins', audience: 'admins',
    q: 'A member says a button is missing. How do I see what they see?',
    blocks: [
      { p: 'Use **View as** on their row in **Admin → Members & Access**. It shows the portal exactly as they see it. It is not read-only: anything you change while viewing is really changed, and Action History records both of you. You cannot use it on another admin.' },
    ],
  },
];

function isAdmin(user) {
  return user?.role === 'admin';
}

// The questions this reader may see, in topic order and then as listed, and
// the topics they fall under.
function faqsFor(user) {
  const admin = isAdmin(user);
  const order = id => {
    const i = TOPICS.findIndex(t => t.id === id);
    return i === -1 ? TOPICS.length : i;
  };
  return FAQS
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => f.audience === 'everyone' || admin)
    .sort((a, b) => order(a.f.topic) - order(b.f.topic) || a.i - b.i)
    .map(({ f }) => f);
}

function topicsFor(faqs) {
  const used = new Set(faqs.map(f => f.topic));
  return TOPICS.filter(t => used.has(t.id));
}

module.exports = { TOPICS, FAQS, faqsFor, topicsFor, isAdmin };
