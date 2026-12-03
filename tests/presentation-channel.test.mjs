import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPresentationSigner, createPresentationVerifier } from '../web/presentation-channel.js';

test('an Audience View key verifies studio messages and rejects unsigned, modified and alternate signers', async () => {
  const presenter = await createPresentationSigner();
  const anotherPresenter = await createPresentationSigner();
  const verify = await createPresentationVerifier(presenter.publicKey);
  const state = { type: 'state', seq: 7, black: false, ended: false };
  const packet = await presenter.sign(state);

  assert.deepEqual(await verify(packet), state);
  assert.equal(await verify(state), null);
  assert.equal(await verify({ ...packet, body: JSON.stringify({ ...state, black: true }) }), null);
  assert.equal(await verify(await anotherPresenter.sign(state)), null);
  assert.equal(await verify({ ...packet, body: ' '.repeat(4_194_305) }), null);
  assert.equal(await createPresentationVerifier('invalid'), null);
});
