// The welcome tour as a member who looks after one part of the site sees it:
// a sample member approved an hour ago, who looks after the Guest Tracker and
// is signing in for the first time (setup/index.js).
const welcomeTourGuide = require('../lib/welcomeTour');

module.exports = welcomeTourGuide({
  who: 'a member who looks after the Guest Tracker',
  kicker: 'MEMBER PORTAL · WELCOME TOUR',
  heading: 'The welcome tour: a member with a role',
  sub: 'What a member who looks after the Guest Tracker sees the first time they sign in',
  signInAs: 'roleHolder',
  roleKind: 'roles',
  endItems: [
    'Their profile first', 'A stop for the Guest Tracker, the part they look after',
    'The pages every member uses', 'The checkpoint timeline', 'Take the tour, any time',
  ],
});
