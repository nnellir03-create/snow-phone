import assert from 'node:assert/strict';
import {test} from 'node:test';
import {desktopChatNoteV1, independentNoteV1, systemPrompt} from '../dist/prompts.js';

for (const [source, prompt] of Object.entries({
  independent: independentNoteV1('desktop'),
  attached: desktopChatNoteV1,
  planned: systemPrompt('desktop-note-plan', {}),
  direct: systemPrompt('desktop-note', {})
})) test(`desktop note addresses the user without requiring a reminder: ${source}`, () => {
  assert.match(prompt, /directly to the user/i);
  assert.match(prompt, /reminder.*only when/i);
  assert.match(prompt, /activity.*background/i);
  assert.doesNotMatch(prompt, /passing thought can stand on its own/i);
});

test('independent notes allow silence and keep garden observations separate', () => {
  for (const place of ['garden', 'desktop']) {
    assert.match(independentNoteV1(place), /Silence is welcome/);
    assert.match(independentNoteV1(place), /Do not ask for a reply/);
  }
  assert.match(independentNoteV1('garden'), /passing thought can stand on its own/);
  assert.doesNotMatch(independentNoteV1('garden'), /activity.*background/i);
});
