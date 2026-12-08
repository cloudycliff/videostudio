import test from 'node:test';
import assert from 'node:assert/strict';
import { canApprove } from '../src/pipeline/approve.js';

test('pending, stale and already-approved states can be (re)approved', () => {
  for (const state of ['AWAITING_APPROVAL', 'COMPLIANCE_CHECKED', 'PLAN_READY', 'STALE', 'APPROVED']) {
    assert.equal(canApprove(state), true, state);
  }
});

test('blocked and delivered states cannot be approved', () => {
  for (const state of ['BLOCKED', 'DELIVERED', 'INIT', 'BRIEF_LOCKED']) {
    assert.equal(canApprove(state), false, state);
  }
});
