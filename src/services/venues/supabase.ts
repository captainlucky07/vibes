import { supabasePlaceholder } from '../_shared';
import type * as Impl from './base44';

// Not implemented yet — every call throws NotImplementedError. Filled in at the
// venues cutover; unreachable while VITE_BACKEND_venues is unset.
export default supabasePlaceholder<typeof Impl>('venues');
