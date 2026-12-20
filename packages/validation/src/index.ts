/**
 * @cyberdeck/validation
 * Zod schemas for every API input. The backend validates ALL input with
 * these schemas before touching the database.
 */
import { z } from 'zod';

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const phoneSchema = z.string().trim().regex(/^\+?[0-9]{7,15}$/, 'invalid_phone');
export const passwordSchema = z.string().min(8, 'password_min_8').max(128);
export const uuidSchema = z.string().uuid();

// --- Auth ------------------------------------------------------------------
export const registerTenantSchema = z.object({
  business_name: z.string().trim().min(2).max(160),
  owner_name: z.string().trim().min(2).max(120),
  email: emailSchema,
  phone: phoneSchema.optional().or(z.literal('')).transform((v) => v || undefined),
  password: passwordSchema,
  location: z.string().trim().max(240).optional(),
  slug: z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,60}$/).optional(),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const recoverSchema = z.object({ email: emailSchema });

export const resetPasswordSchema = z.object({
  token: z.string().min(16).max(128),
  password: passwordSchema,
});

export const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(128),
  new_password: passwordSchema,
});

export const inviteStaffSchema = z.object({
  email: emailSchema,
  full_name: z.string().trim().min(2).max(120),
  permissions: z.record(z.boolean()).optional(),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(16).max(128),
  full_name: z.string().trim().min(2).max(120),
  password: passwordSchema,
  phone: phoneSchema.optional(),
});

// --- Business profile / settings -------------------------------------------
export const businessProfileSchema = z.object({
  business_name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).optional(),
  physical_location: z.string().trim().max(240).optional(),
  phone: phoneSchema.optional().or(z.literal('')).transform((v) => v || undefined),
  email: emailSchema.optional().or(z.literal('')).transform((v) => v || undefined),
  website: z.string().trim().url().optional().or(z.literal('')).transform((v) => v || undefined),
  currency: z.string().length(3),
  receipt_footer: z.string().trim().max(500).optional(),
  welcome_message: z.string().trim().max(500).optional(),
  tax_enabled: z.boolean(),
  tax_rate: z.number().min(0).max(100),
  tax_number: z.string().trim().max(60).optional(),
  registration_number: z.string().trim().max(60).optional(),
});

export const businessSettingsSchema = z.object({
  timezone: z.string().trim().max(64),
  heartbeat_interval_seconds: z.number().int().min(10).max(120),
  offline_threshold_seconds: z.number().int().min(30).max(600),
  allow_customer_self_selection: z.boolean(),
  allow_cash_payments: z.boolean(),
  allow_mpesa_payments: z.boolean(),
  session_extension_allowed: z.boolean(),
  complimentary_extensions_allowed: z.boolean(),
  request_expiry_minutes: z.number().int().min(1).max(240),
  emergency_lock_requires_confirm: z.boolean(),
  receipt_format: z.enum(['A5', 'A4', 'thermal80']),
  workstation_grid_view: z.enum(['grid', 'table']),
});

// --- Workstations -----------------------------------------------------------
export const registerWorkstationSchema = z.object({
  code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{1,31}$/),
  name: z.string().trim().min(1).max(120),
  operating_system: z.enum(['windows', 'linux', 'macos', 'other']),
  location_label: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

export const workstationCommandSchema = z.object({
  command: z.enum([
    'LOCK', 'UNLOCK', 'ENTER_MAINTENANCE', 'EXIT_MAINTENANCE', 'SYNC_STATE',
  ]),
});

export const lockAllSchema = z.object({
  confirm: z.literal(true),
  reason: z.string().trim().max(200).optional(),
});

// --- Customer / kiosk -------------------------------------------------------
export const quoteSchema = z.object({
  duration_minutes: z.number().int().min(1).max(1440).optional(),
  package_id: z.string().uuid().optional(),
});

export const createRequestSchema = z.object({
  duration_minutes: z.number().int().min(1).max(1440).optional(),
  package_id: z.string().uuid().optional(),
  payment_method: z.enum(['cash', 'mpesa']),
  phone: phoneSchema.optional(),
  idempotency_key: z.string().min(8).max(80).optional(),
});

export const mpesaStkSchema = z.object({
  request_id: z.string().uuid(),
  phone: z.string().trim().regex(/^(\+?254|0)(7|1)\d{8}$/, 'invalid_mpesa_phone'),
});

// --- Cash approval ----------------------------------------------------------
export const approveCashSchema = z.object({
  actual_amount: z.number().min(0).max(1_000_000),
  idempotency_key: z.string().min(8).max(80).optional(),
});

export const rejectRequestSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

// --- Pricing ----------------------------------------------------------------
export const pricingRuleSchema = z.object({
  billing_method: z.enum(['hourly', 'per_minute', 'session']),
  hourly_rate: z.number().min(0).max(1_000_000),
  per_minute_rate: z.number().min(0).max(100_000),
  session_rate: z.number().min(0).max(1_000_000),
  minimum_minutes: z.number().int().min(1).max(1440),
  maximum_minutes: z.number().int().min(1).max(1440),
  increment_minutes: z.number().int().min(1).max(240),
  rounding_policy: z.enum(['up', 'down', 'nearest']),
  minimum_charge: z.number().min(0).max(1_000_000),
  allow_custom_duration: z.boolean(),
  allow_customer_self_selection: z.boolean(),
}).refine((v) => v.maximum_minutes > v.minimum_minutes, {
  message: 'maximum_minutes must exceed minimum_minutes',
  path: ['maximum_minutes'],
});

export const pricingPackageSchema = z.object({
  name: z.string().trim().min(1).max(80),
  duration_minutes: z.number().int().min(1).max(1440),
  price: z.number().min(0).max(1_000_000),
  active: z.boolean().optional(),
  sort_order: z.number().int().min(0).max(1000).optional(),
});

// --- Sessions ---------------------------------------------------------------
export const extendSessionSchema = z.object({
  minutes: z.number().int().min(1).max(1440),
  reason: z.enum(['paid', 'complimentary']).default('complimentary'),
  amount_received: z.number().min(0).optional(),
  notes: z.string().trim().max(300).optional(),
});

export const sessionActionSchema = z.object({
  action: z.enum(['start', 'pause', 'resume', 'terminate']),
  reason: z.string().trim().max(300).optional(),
});

// --- Staff ------------------------------------------------------------------
export const updateStaffSchema = z.object({
  status: z.enum(['active', 'suspended', 'deactivated']).optional(),
  permissions: z.record(z.boolean()).optional(),
});

// --- M-Pesa config ----------------------------------------------------------
export const mpesaConfigSchema = z.object({
  environment: z.enum(['sandbox', 'production']),
  consumer_key: z.string().min(8).max(500),
  consumer_secret: z.string().min(8).max(500),
  shortcode: z.string().min(1).max(20),
  passkey: z.string().min(8).max(500),
  callback_url: z.string().url().max(500),
  account_reference: z.string().trim().min(1).max(40),
  is_active: z.boolean(),
});

// --- Reports ----------------------------------------------------------------
export const reportRangeSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  method: z.enum(['cash', 'mpesa']).optional(),
  workstation_id: z.string().uuid().optional(),
  format: z.enum(['json', 'csv']).optional(),
});

// --- Platform admin ---------------------------------------------------------
export const tenantStatusSchema = z.object({
  status: z.enum(['active', 'pending_verification', 'suspended', 'disabled']),
  reason: z.string().trim().max(300).optional(),
});

export const platformSettingSchema = z.object({
  key: z.string().min(1).max(64),
  value: z.record(z.unknown()),
});
