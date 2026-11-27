// Sprint 3 fix: the star drawing (views/partials/stars.ejs) rounds to the nearest HALF star, so a
// 4.5 average no longer draws 5 full stars. Rendered with EJS directly, no server needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');

const file = path.join(__dirname, '..', 'views', 'partials', 'stars.ejs');
async function stars(rating) {
  const html = await ejs.renderFile(file, { rating });
  return {
    full: (html.match(/class="star-full"/g) || []).length,
    half: (html.match(/class="star-half"/g) || []).length,
    empty: (html.match(/class="star-empty"/g) || []).length,
    label: html.match(/aria-label="([^"]+)"/)[1],
  };
}

test('whole ratings draw that many full stars', async () => {
  assert.deepEqual(await stars(4), { full: 4, half: 0, empty: 1, label: '4 out of 5 stars' });
  assert.deepEqual(await stars(5), { full: 5, half: 0, empty: 0, label: '5 out of 5 stars' });
  assert.deepEqual(await stars(1), { full: 1, half: 0, empty: 4, label: '1 out of 5 stars' });
});

test('4.5 draws four and a half stars, not five', async () => {
  assert.deepEqual(await stars(4.5), { full: 4, half: 1, empty: 0, label: '4.5 out of 5 stars' });
});

test('other averages round to the nearest half star', async () => {
  assert.deepEqual(await stars(4.2), { full: 4, half: 0, empty: 1, label: '4.2 out of 5 stars' });
  assert.deepEqual(await stars(4.3), { full: 4, half: 1, empty: 0, label: '4.3 out of 5 stars' });
  assert.deepEqual(await stars(4.8), { full: 5, half: 0, empty: 0, label: '4.8 out of 5 stars' });
  assert.deepEqual(await stars(2.7), { full: 2, half: 1, empty: 2, label: '2.7 out of 5 stars' });
});
