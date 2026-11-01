// One-time messages ("Added Yoga Mat to your cart") shown at the top of the next page only.
// They are kept in the session as a list of { type, text }. type is a Bootstrap alert colour:
//   'success' (green), 'warning' (yellow) or 'danger' (red).
// app.js moves them to res.locals.flash for the page, and partials/header.ejs shows them.

function addFlash(req, type, text) {
  req.session.flash = [...(req.session.flash || []), { type, text }];
}

module.exports = { addFlash };
