// Rules for the "Create Account" form (S7). Kept apart from the route so it is easy to read and test.
//
// validateRegistration(body) returns:
//   values - cleaned-up values (trimmed names, trimmed + lowercase email, wantsDeals true/false)
//   errors - { fieldName: 'message' } for every problem found, so the page can show them all at once.
//            An empty object means the form is fine.

const NAME_MAX = 50;
const EMAIL_MAX = 254;

const PASSWORD_RULE = 'Password must be at least 8 characters and include 1 number and 1 symbol.';
// bcrypt only uses the first 72 bytes of a password, so anything longer would be silently cut.
// Plain letters and digits are 1 byte each; accented letters and emoji take 2-4 bytes.
const PASSWORD_MAX_BYTES = 72;
const PASSWORD_TOO_LONG =
  'Password is too long (72 characters max; some accented letters and emoji count as more than one).';

// One @, at least one dot after it, no spaces anywhere.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HAS_NUMBER = /[0-9]/;
// A symbol is any character that is not a letter (any language), a digit or a space.
const HAS_SYMBOL = /[^\p{L}\p{N}\s]/u;

// Form values arrive as strings; anything else (missing, or an array from a repeated field) counts as blank.
function text(value) {
  return typeof value === 'string' ? value : '';
}

function isStrongPassword(password) {
  return password.length >= 8 && HAS_NUMBER.test(password) && HAS_SYMBOL.test(password);
}

function checkName(value, label) {
  if (value === '') return `Please enter your ${label}.`;
  if (value.length > NAME_MAX) return `Your ${label} must be ${NAME_MAX} characters or fewer.`;
  return null;
}

function checkEmail(email) {
  if (email === '') return 'Please enter your email address.';
  if (email.length > EMAIL_MAX) return `Your email address must be ${EMAIL_MAX} characters or fewer.`;
  if (!EMAIL_PATTERN.test(email)) return 'Please enter a valid email address, like name@example.com.';
  return null;
}

function validateRegistration(body = {}) {
  const values = {
    firstName: text(body.firstName).trim(),
    lastName: text(body.lastName).trim(),
    email: text(body.email).trim().toLowerCase(),
    wantsDeals: body.deals === 'on',
  };
  // Passwords are never trimmed: spaces the customer typed are part of the password.
  const password = text(body.password);
  const confirmPassword = text(body.confirmPassword);

  const errors = {};

  const firstNameError = checkName(values.firstName, 'first name');
  if (firstNameError) errors.firstName = firstNameError;

  const lastNameError = checkName(values.lastName, 'last name');
  if (lastNameError) errors.lastName = lastNameError;

  const emailError = checkEmail(values.email);
  if (emailError) errors.email = emailError;

  if (password === '') errors.password = 'Please enter a password.';
  else if (!isStrongPassword(password)) errors.password = PASSWORD_RULE;
  else if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) errors.password = PASSWORD_TOO_LONG;

  if (confirmPassword === '') errors.confirmPassword = 'Please confirm your password.';
  else if (confirmPassword !== password) errors.confirmPassword = 'Passwords do not match.';

  if (body.terms !== 'on') errors.terms = 'You must agree to the Terms and Privacy Policy.';

  return { values, password, errors };
}

module.exports = { validateRegistration, PASSWORD_RULE };
