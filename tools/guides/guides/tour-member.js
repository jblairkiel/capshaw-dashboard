// The welcome tour as a member with no jobs on the site sees it: a sample
// member approved an hour ago, signing in for the first time
// (setup/index.js). With nothing to look after, the tour skips Your roles.
const welcomeTourGuide = require('../lib/welcomeTour');

module.exports = welcomeTourGuide({
  who: 'a member',
  kicker: 'MEMBER PORTAL · WELCOME TOUR',
  heading: 'The welcome tour: a member',
  sub: 'What a member with no jobs on the site sees the first time they sign in',
  signInAs: 'plainMember',
  roleKind: 'roles',
  endItems: [
    'Their profile first', 'The pages every member uses',
    'The checkpoint timeline', 'Take the tour, any time',
  ],
});
