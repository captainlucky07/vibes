// Back-compat shim. The implementation moved into the service layer
// (src/services/profiles) as part of Phase 1 Step 3 — this file no longer
// touches Base44. Existing importers keep working; new code should import from
// `@/services` instead.
export { updateMyProfile, adminSetUserStatus, deactivateMyAccount } from '@/services/profiles';
