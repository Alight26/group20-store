// Unit tests for the sign-up form rules (UI-6 ACs 2-6, 11).
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateRegistration } = require('../lib/validate-registration');

function valid(overrides = {}) {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    password: 'Secret#123',
    confirmPassword: 'Secret#123',
    terms: 'on',
    ...overrides,
  };
}

test('a complete, valid form has no errors (AC1)', () => {
  const { errors, values } = validateRegistration(valid());
  assert.deepEqual(errors, {});
  assert.equal(values.firstName, 'Ada');
  assert.equal(values.lastName, 'Lovelace');
  assert.equal(values.email, 'ada@example.com');
});

test('every blank required field gets its own error, all at once (AC2, AC10)', () => {
  const { errors } = validateRegistration({});
  assert.deepEqual(Object.keys(errors).sort(), [
    'confirmPassword', 'email', 'firstName', 'lastName', 'password', 'terms',
  ]);
  assert.match(errors.firstName, /first name/i);
  assert.match(errors.lastName, /last name/i);
  assert.match(errors.email, /email/i);
  assert.match(errors.password, /password/i);
  assert.match(errors.confirmPassword, /confirm/i);
});

test('fields with only spaces count as blank (AC2)', () => {
  const { errors } = validateRegistration(valid({ firstName: '   ', lastName: '\t', email: '  ' }));
  assert.ok(errors.firstName);
  assert.ok(errors.lastName);
  assert.ok(errors.email);
});

test('names and email are trimmed; email is lowercased (AC7)', () => {
  const { errors, values } = validateRegistration(
    valid({ firstName: '  Ada ', lastName: ' Lovelace  ', email: '  Ada@Example.COM ' }),
  );
  assert.deepEqual(errors, {});
  assert.equal(values.firstName, 'Ada');
  assert.equal(values.lastName, 'Lovelace');
  assert.equal(values.email, 'ada@example.com');
});

test('invalid emails are rejected with a clear error (AC3)', () => {
  for (const email of ['adaexample.com', 'ada@example', 'ada@@example.com', 'a@b@c.com',
    'ada @example.com', 'ada@exa mple.com', '@example.com', 'ada@.com', 'ada@example.']) {
    const { errors } = validateRegistration(valid({ email }));
    assert.match(errors.email || '', /valid email/i, `expected "${email}" to be rejected`);
  }
});

test('valid emails pass (AC3)', () => {
  for (const email of ['ada@example.com', 'a.b+c@mail.example.co.uk', 'x@y.io']) {
    const { errors } = validateRegistration(valid({ email }));
    assert.equal(errors.email, undefined, `expected "${email}" to pass`);
  }
});

test('names over 50 characters are rejected; 50 is fine (AC3)', () => {
  const fifty = 'a'.repeat(50);
  assert.deepEqual(validateRegistration(valid({ firstName: fifty, lastName: fifty })).errors, {});
  const { errors } = validateRegistration(valid({ firstName: fifty + 'a', lastName: fifty + 'a' }));
  assert.match(errors.firstName, /50 characters/);
  assert.match(errors.lastName, /50 characters/);
});

test('email over 254 characters is rejected; 254 is fine (AC3)', () => {
  const domain = '@example.com'; // 12 chars
  const ok = 'a'.repeat(254 - domain.length) + domain;
  assert.equal(ok.length, 254);
  assert.equal(validateRegistration(valid({ email: ok })).errors.email, undefined);
  const { errors } = validateRegistration(valid({ email: 'a' + ok }));
  assert.match(errors.email, /254 characters/);
});

test('weak passwords are rejected and the error states the rule (AC4)', () => {
  for (const password of ['Sh0rt#', 'NoNumber#here', 'NoSymbol123', 'has space 1a', '12345678']) {
    const { errors } = validateRegistration(valid({ password, confirmPassword: password }));
    assert.equal(
      errors.password,
      'Password must be at least 8 characters and include 1 number and 1 symbol.',
      `expected "${password}" to be rejected`,
    );
  }
});

test('a symbol is any character that is not a letter, digit or space (AC4)', () => {
  for (const password of ['abcdefg1!', 'abcdefg1_', 'abcdefg1-', 'abcdefg1.', 'abcdefg1€']) {
    const { errors } = validateRegistration(valid({ password, confirmPassword: password }));
    assert.equal(errors.password, undefined, `expected "${password}" to pass`);
  }
  // Accented letters are letters, not symbols.
  const { errors } = validateRegistration(valid({ password: 'abcdéfg1', confirmPassword: 'abcdéfg1' }));
  assert.ok(errors.password);
});

test('password and confirm password that differ are rejected (AC5)', () => {
  const { errors } = validateRegistration(valid({ confirmPassword: 'Secret#124' }));
  assert.equal(errors.confirmPassword, 'Passwords do not match.');
});

test('not ticking Terms + Privacy is rejected with a clear error (AC6)', () => {
  const { errors } = validateRegistration(valid({ terms: undefined }));
  assert.equal(errors.terms, 'You must agree to the Terms and Privacy Policy.');
});

test('"Email me about deals" is optional and read as true/false (AC11)', () => {
  assert.equal(validateRegistration(valid()).values.wantsDeals, false);
  assert.equal(validateRegistration(valid({ deals: 'on' })).values.wantsDeals, true);
  assert.deepEqual(validateRegistration(valid({ deals: 'on' })).errors, {});
});

test('repeated fields (arrays) are treated as invalid, not crashed on', () => {
  const { errors } = validateRegistration(valid({ email: ['a@b.com', 'c@d.com'] }));
  assert.ok(errors.email);
});

test('a password over 72 bytes is rejected, because bcrypt only uses the first 72 (AC4)', () => {
  const exactly72 = 'A'.repeat(70) + '1!';
  assert.equal(validateRegistration(valid({ password: exactly72, confirmPassword: exactly72 })).errors.password, undefined);
  const tooLong = 'A'.repeat(71) + '1!';
  assert.match(validateRegistration(valid({ password: tooLong, confirmPassword: tooLong })).errors.password, /too long \(72 characters max/);
});

test('the too-long message explains that some characters count as more than one (AC4)', () => {
  // 42 characters, but each accented letter is 2 bytes, so 82 bytes in total.
  const accented = '\u00e9'.repeat(40) + '1!';
  const { errors } = validateRegistration(valid({ password: accented, confirmPassword: accented }));
  assert.equal(
    errors.password,
    'Password is too long (72 characters max; some accented letters and emoji count as more than one).',
  );
});
