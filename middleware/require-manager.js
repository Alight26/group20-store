// REP-4: guards every Manager Panel page (/manager/...). Put it in front of a route:
//   router.get('/manager/inventory', requireManager, ...)
//   - logged out  -> the log-in page, which comes back here afterwards (?next=)
//   - a customer  -> 403 "This area is for store managers."
//   - a manager   -> carries on to the page
// req.user is reloaded from the database on every request (middleware/auth.js), so a role
// cannot be faked by editing the login cookie.
function requireManager(req, res, next) {
  if (!req.user) {
    // A form POST cannot be repeated after log-in, so it comes back to the page instead.
    const back = req.method === 'GET' ? req.originalUrl : '/manager';
    return res.redirect(`/account?next=${encodeURIComponent(back)}`);
  }
  if (req.user.role !== 'manager') {
    return res.status(403).render('placeholder', {
      title: 'Managers only',
      message: 'This area is for store managers.',
    });
  }
  next();
}

module.exports = { requireManager };
