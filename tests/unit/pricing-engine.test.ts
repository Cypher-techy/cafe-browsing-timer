/**
 * Pricing engine unit tests - validates the spec examples and the safety
 * rules around cash approvals (never grant more time than paid).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAmount,
  quoteDuration,
  computeDurationFromAmount,
  quoteExtension,
  snapToIncrement,
  type PricingConfig,
} from '@cyberdeck/pricing-engine';

const hourly50: PricingConfig = {
  billing_method: 'hourly',
  hourly_rate: 50,
  per_minute_rate: 0,
  session_rate: 0,
  minimum_minutes: 10,
  maximum_minutes: 480,
  increment_minutes: 5,
  rounding_policy: 'up',
  minimum_charge: 5,
  allow_custom_duration: true,
};

test('spec example: hourly rate KSh 50 -> amounts', () => {
  assert.equal(computeAmount(hourly50, 12).amount, 10);
  assert.equal(computeAmount(hourly50, 30).amount, 25);
  assert.equal(computeAmount(hourly50, 60).amount, 50);
  assert.equal(computeAmount(hourly50, 120).amount, 100);
});

test('spec example: amounts -> durations (cash approval)', () => {
  assert.equal(computeDurationFromAmount(hourly50, 10).duration_minutes, 12);
  assert.equal(computeDurationFromAmount(hourly50, 25).duration_minutes, 30);
  assert.equal(computeDurationFromAmount(hourly50, 50).duration_minutes, 60);
  assert.equal(computeDurationFromAmount(hourly50, 100).duration_minutes, 120);
});

test('cash approval floors partial minutes (never over-grants)', () => {
  // KSh 48 at KSh 50/hour = 57.6 minutes -> 57 minutes
  assert.equal(computeDurationFromAmount(hourly50, 48).duration_minutes, 57);
  // KSh 7 at KSh 50/hour = 8.4 minutes -> below minimum (10) -> rejected
  assert.equal(computeDurationFromAmount(hourly50, 7).ok, false);
});

test('duration selection snaps to increment', () => {
  const q = quoteDuration(hourly50, 47);
  assert.equal(q.ok, true);
  assert.equal(q.duration_minutes, 45); // snapped down to 5-min grid
  assert.equal(q.amount, 38); // 45/60*50 = 37.5 -> rounding up = 38
});

test('below minimum duration rejected', () => {
  assert.equal(quoteDuration(hourly50, 4).error, 'below_minimum');
});

test('above maximum duration rejected', () => {
  assert.equal(quoteDuration(hourly50, 900).error, 'above_maximum');
});

test('per-minute billing', () => {
  const cfg: PricingConfig = { ...hourly50, billing_method: 'per_minute', per_minute_rate: 2 };
  assert.equal(computeAmount(cfg, 30).amount, 60);
  assert.equal(computeDurationFromAmount(cfg, 60).duration_minutes, 30);
});

test('session billing requires full session rate for cash', () => {
  const cfg: PricingConfig = {
    ...hourly50, billing_method: 'session', session_rate: 100, minimum_minutes: 30,
    maximum_minutes: 120,
  };
  assert.equal(computeAmount(cfg, 60).amount, 100);
  assert.equal(computeDurationFromAmount(cfg, 60).ok, false); // under session rate
  assert.equal(computeDurationFromAmount(cfg, 100).duration_minutes, 120);
});

test('minimum charge enforced', () => {
  const cfg: PricingConfig = { ...hourly50, minimum_charge: 20, rounding_policy: 'down' };
  const q = computeAmount(cfg, 10); // 50*10/60 = 8.33 -> floor 8 -> min 20
  assert.equal(q.amount, 20);
});

test('extension quotes round UP to increment', () => {
  const q = quoteExtension(hourly50, 7);
  assert.equal(q.duration_minutes, 10);
  const q2 = quoteExtension(hourly50, 12);
  assert.equal(q2.duration_minutes, 15);
});

test('snapToIncrement', () => {
  assert.equal(snapToIncrement(47, 5), 45);
  assert.equal(snapToIncrement(50, 5), 50);
  assert.equal(snapToIncrement(47, 1), 47);
});

test('rounding policies', () => {
  const base = { ...hourly50, minimum_charge: 0, rounding_policy: 'down' as const };
  assert.equal(computeAmount(base, 13).amount, 10); // 13/60*50 = 10.83 -> floor 10
});
