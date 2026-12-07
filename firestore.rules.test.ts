/**
 * Security rules verification tests (Phase 0 - Dirty Dozen Payloads).
 * Validates invariants against firestore.rules when run with @firebase/rules-unit-testing.
 */
export const dirtyDozenPayloads = [
  { name: 'Self-Role Escalation', path: 'users/attacker_uid', payload: { uid: 'attacker_uid', role: 'super_admin', status: 'active' } },
  { name: 'Shadow Update Ghost Field', path: 'parcels/TC-2026-0001', payload: { isVerified: true } },
  { name: 'ID Poisoning', path: `parcels/${'A'.repeat(1500)}`, payload: {} },
  { name: 'Email Spoofing Unverified', auth: { email: 'honoramyo01@gmail.com', email_verified: false }, path: 'agencies/antananarivo' },
  { name: 'Public Tracking List Scraping', operation: 'list', path: 'trackingPublic' },
  { name: 'PII Read by Unrelated Client', operation: 'get', path: 'parcels/TC-2026-0001' },
  { name: 'Terminal State Bypass', operation: 'update', path: 'parcels/TC-DELIVERED', payload: { status: 'en_transit' } },
  { name: 'Timestamp Forgery', operation: 'create', path: 'parcels/TC-FORGED', payload: { createdAt: '2020-01-01T00:00:00Z' } },
  { name: 'Immutable Owner Tampering', operation: 'update', path: 'parcels/TC-2026-0001', payload: { createdByUid: 'other_uid' } },
  { name: 'Payload Exhaustion 1MB', operation: 'create', path: 'parcels/TC-HUGE', payload: { contentDescription: 'X'.repeat(1000000) } },
  { name: 'Non-Admin Tariff Tampering', operation: 'update', path: 'tariffs/tana-mananara', payload: { basePriceMGA: 0 } },
  { name: 'Permanent Delete by Non-SuperAdmin', operation: 'delete', path: 'parcels/TC-2026-0001' },
];
