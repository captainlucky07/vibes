import { supabasePlaceholder } from '../_shared';
import type * as Impl from './base44';

// Supabase Auth (GoTrue) implementation lands in a later Phase 1 step, behind a
// flag, with a password-reset migration screen. Unreachable today.
export default supabasePlaceholder<typeof Impl>('auth');
