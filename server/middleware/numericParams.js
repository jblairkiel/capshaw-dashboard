// Express 4 let a route say `/:id(\d+)` to match digits only. Express 5 dropped
// regular expressions inside paths, so a route says `/:id` and puts this in
// front of its handlers instead: when a named parameter is not all digits,
// `next('route')` skips the route exactly as the old pattern failing to match
// did, so `/entries/12` still reaches `/entries/:entryId` and not `/:id`.
const DIGITS = /^\d+$/;

function numericParams(...names) {
  return (req, res, next) => (
    names.every(name => DIGITS.test(req.params[name] ?? '')) ? next() : next('route')
  );
}

module.exports = { numericParams };
