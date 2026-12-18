// Express 4's JSON parser set req.body to {} on every request, so a route
// could read `req.body.name` from a POST that carried no body at all (a
// button that only says "close this list", say) and get undefined. Express 5's
// parser leaves req.body undefined in that case, which turns the same read
// into a TypeError and a 500. This keeps the old default for every route.
function emptyBody(req, res, next) {
  if (req.body === undefined) req.body = {};
  next();
}

module.exports = { emptyBody };
