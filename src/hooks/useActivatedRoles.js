import { useQuery } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { useCurrentUser } from './useCurrentUser';

// Determines which platform roles a user is actually permitted to use, based on
// real server-side state — NOT self-set profile fields.
//  - customer: always
//  - business: has submitted a BusinessApplication or owns a Venue (approval-gated)
//  - artist/dj: declared at registration OR has an Artist profile
//  - promoter: declared at registration OR has a PromoterProfile
//  - staff: declared at registration OR has a StaffProfile
//  - admin: platform-assigned built-in role only (cannot be self-set)
export function useActivatedRoles() {
  const { user } = useCurrentUser();
  const q = useQuery({
    queryKey: ['activatedRoles', user?.id],
    enabled: !!user,
    queryFn: async () => {
      const [bizApps, venues, artists, promoters, staff] = await Promise.all([
        base44.entities.BusinessApplication.filter({ owner_id: user.id }, '-created_date', 10).catch(() => []),
        base44.entities.Venue.filter({ owner_id: user.id }, '-created_date', 10).catch(() => []),
        base44.entities.Artist.filter({ user_id: user.id }, '-created_date', 5).catch(() => []),
        base44.entities.PromoterProfile.filter({ user_id: user.id }, '-created_date', 5).catch(() => []),
        base44.entities.StaffProfile.filter({ user_id: user.id }, '-created_date', 5).catch(() => []),
      ]);
      const declared = user.roles || [];
      const isAdmin = user.role === 'admin';
      const isBusiness = bizApps.length > 0 || venues.length > 0;
      const isDj = declared.includes('dj') || artists.length > 0;
      const isPromoter = declared.includes('promoter') || promoters.length > 0;
      const isStaff = declared.includes('staff') || staff.length > 0;
      const roles = ['user'];
      if (isBusiness) roles.push('business');
      if (isDj) roles.push('dj');
      if (isPromoter) roles.push('promoter');
      if (isStaff) roles.push('staff');
      if (isAdmin) roles.push('admin');
      return { roles, isAdmin, isBusiness, isDj, isPromoter, isStaff, bizApps, venues };
    },
    staleTime: 30000,
  });
  const d = q.data || { roles: ['user'], isAdmin: false, isBusiness: false, isDj: false, isPromoter: false, isStaff: false, bizApps: [], venues: [] };
  return { ...q, ...d, loading: q.isLoading };
}

export const ROLE_LABELS = {
  user: 'Customer',
  business: 'Business',
  dj: 'Artist/DJ',
  promoter: 'Promoter',
  staff: 'Service Staff',
  admin: 'Admin',
};
