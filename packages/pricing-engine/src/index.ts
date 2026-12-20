/**
 * @cyberdeck/pricing-engine
 *
 * Pure, deterministic pricing calculations. EVERY amount shown to a customer
 * and EVERY duration granted for cash received is computed (or re-verified)
 * with this module on the server. The browser never decides prices.
 *
 * All money values are KES (or tenant currency) with 2 decimal places;
 * time is whole minutes.
 */

export type BillingMethod = 'hourly' | 'per_minute' | 'session';
export type RoundingPolicy = 'up' | 'down' | 'nearest';

export interface PricingConfig {
  billing_method: BillingMethod;
  hourly_rate: number;
  per_minute_rate: number;
  session_rate: number;
  minimum_minutes: number;
  maximum_minutes: number;
  increment_minutes: number;
  rounding_policy: RoundingPolicy;
  minimum_charge: number;
  allow_custom_duration: boolean;
}

export interface PricingPackage {
  id: string;
  name: string;
  duration_minutes: number;
  price: number;
}

export interface QuoteResult {
  ok: boolean;
  error?: 'invalid_duration' | 'below_minimum' | 'above_maximum' | 'not_on_increment' | 'custom_disabled' | 'invalid_package' | 'free';
  duration_minutes?: number;
  amount?: number;
  currency?: string;
  source?: 'custom' | 'package';
  package_id?: string;
}

export interface DurationResult {
  ok: boolean;
  error?: 'amount_too_small' | 'invalid_amount' | 'session_rate_required';
  duration_minutes?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function applyRounding(value: number, policy: RoundingPolicy): number {
  switch (policy) {
    case 'up': return Math.ceil(value);
    case 'down': return Math.floor(value);
    case 'nearest': return Math.round(value);
  }
}

/** Snap a requested duration down to the configured increment grid. */
export function snapToIncrement(minutes: number, increment: number): number {
  if (increment <= 1) return Math.floor(minutes);
  return Math.floor(minutes / increment) * increment;
}

/**
 * Duration -> amount (the customer pays this for the given duration).
 * Amounts are rounded per the tenant's rounding policy, floored at
 * minimum_charge, and never below zero.
 */
export function computeAmount(config: PricingConfig, minutes: number): QuoteResult {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return { ok: false, error: 'invalid_duration' };
  }
  if (minutes < config.minimum_minutes) {
    return { ok: false, error: 'below_minimum' };
  }
  if (minutes > config.maximum_minutes) {
    return { ok: false, error: 'above_maximum' };
  }

  let amount: number;
  switch (config.billing_method) {
    case 'hourly':
      amount = (config.hourly_rate * minutes) / 60;
      break;
    case 'per_minute':
      amount = config.per_minute_rate * minutes;
      break;
    case 'session':
      amount = config.session_rate;
      break;
  }

  amount = applyRounding(amount, config.rounding_policy);
  amount = Math.max(amount, config.minimum_charge);
  amount = round2(Math.max(0, amount));

  return { ok: true, duration_minutes: minutes, amount };
}

/**
 * Full quote for a customer selection: validates the duration against the
 * tenant's rules (min/max/increment/custom) and returns the price.
 */
export function quoteDuration(config: PricingConfig, requestedMinutes: number): QuoteResult {
  if (!config.allow_custom_duration) {
    return { ok: false, error: 'custom_disabled' };
  }
  if (!Number.isFinite(requestedMinutes) || requestedMinutes <= 0) {
    return { ok: false, error: 'invalid_duration' };
  }
  const snapped = snapToIncrement(requestedMinutes, config.increment_minutes);
  if (snapped < config.minimum_minutes) {
    return { ok: false, error: 'below_minimum' };
  }
  if (snapped > config.maximum_minutes) {
    return { ok: false, error: 'above_maximum' };
  }
  const priced = computeAmount(config, snapped);
  if (!priced.ok) return priced;
  return { ...priced, source: 'custom' };
}

export function quotePackage(pkg: PricingPackage, currency = 'KES'): QuoteResult {
  if (!pkg.duration_minutes || pkg.price < 0) {
    return { ok: false, error: 'invalid_package' };
  }
  return {
    ok: true,
    source: 'package',
    package_id: pkg.id,
    duration_minutes: pkg.duration_minutes,
    amount: round2(pkg.price),
    currency,
  };
}

/**
 * Amount -> duration. This is the CASH APPROVAL calculation: given the money
 * the attendant actually received, how much browsing time may be granted.
 *
 * Safety rules:
 *  - proportional minutes are FLOORED (never grant more time than paid),
 *  - result is clamped to [minimum_minutes, maximum_minutes],
 *  - amounts below minimum_charge are rejected,
 *  - 'session' billing requires at least the full session rate.
 */
export function computeDurationFromAmount(config: PricingConfig, amount: number): DurationResult {
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, error: 'invalid_amount' };
  }
  if (amount < config.minimum_charge) {
    return { ok: false, error: 'amount_too_small' };
  }

  let minutes: number;
  switch (config.billing_method) {
    case 'hourly': {
      if (config.hourly_rate <= 0) return { ok: false, error: 'amount_too_small' };
      minutes = Math.floor((amount / config.hourly_rate) * 60);
      break;
    }
    case 'per_minute': {
      if (config.per_minute_rate <= 0) return { ok: false, error: 'amount_too_small' };
      minutes = Math.floor(amount / config.per_minute_rate);
      break;
    }
    case 'session': {
      if (amount < config.session_rate) return { ok: false, error: 'session_rate_required' };
      minutes = config.maximum_minutes;
      break;
    }
  }

  if (minutes < config.minimum_minutes) {
    // Paid, but not enough for even the minimum session.
    if (minutes <= 0) return { ok: false, error: 'amount_too_small' };
    minutes = config.minimum_minutes;
    // Guard: granting minimum_minutes must not exceed what was paid for.
    const reprice = computeAmount(config, config.minimum_minutes);
    if (reprice.ok && reprice.amount! > amount) {
      return { ok: false, error: 'amount_too_small' };
    }
  }
  minutes = Math.min(minutes, config.maximum_minutes);

  return { ok: true, duration_minutes: minutes };
}

/**
 * Extension pricing: additional minutes for an active session.
 * Extensions snap UP to the increment so the customer always receives at
 * least the time they asked for.
 */
export function quoteExtension(config: PricingConfig, additionalMinutes: number): QuoteResult {
  if (!Number.isFinite(additionalMinutes) || additionalMinutes <= 0) {
    return { ok: false, error: 'invalid_duration' };
  }
  const inc = config.increment_minutes > 0 ? config.increment_minutes : 1;
  const snapped = Math.ceil(additionalMinutes / inc) * inc;
  const priced = computeAmount(config, snapped);
  if (!priced.ok) return priced;
  return { ...priced, source: 'custom' };
}

/** Validate a duration the owner sets for a manual session start. */
export function validateDuration(config: PricingConfig, minutes: number): QuoteResult {
  return quoteDuration(config, minutes);
}
