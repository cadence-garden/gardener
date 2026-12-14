'use strict';
const test = require('node:test');
const assert = require('node:assert');

test('creating a garden routes to create-garden in English; setting up the project stays /plant', async () => {
  const {route} = await import('../lib/route.mjs');
  for (const request of ['create a garden', 'create garden', 'set up a garden', 'make a garden', 'please set up a garden for this repo', '/create-garden'])
    assert.strictEqual(route(request, []).action, 'create-garden', request);
  for (const request of ['set up the project', 'get started', '/plant'])
    assert.strictEqual(route(request, []).action, 'plant', request);
});
