// The welcome tour as an admin sees it. Everyone in the sample site counts as
// having used the portal before the tour, so this offers it to the admin again
// first, the way Admin → Welcome Tour's Offer again does for anybody.
const welcomeTourGuide = require('../lib/welcomeTour');

module.exports = welcomeTourGuide({
  who: 'an admin',
  kicker: 'MEMBER PORTAL · WELCOME TOUR',
  heading: 'The welcome tour: an admin',
  sub: 'What an admin sees, from the welcome to the last step',
  roleKind: 'admin',
  async prepare({ request, facts }) {
    const r = await request.post(`/api/tour/report/${facts.admin.id}/again`);
    if (!r.ok()) throw new Error(`Offering the tour again failed: ${r.status()}`);
  },
  endItems: [
    'Their profile first', 'Members & Access and the Welcome Tour report', 'Every area an admin can work in',
    'The pages every member uses', 'The checkpoint timeline', 'Take the tour, any time',
  ],
});
