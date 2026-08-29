import { useQuery, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

export function useCurrentUser() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => { try { return await base44.auth.me(); } catch { return null; } },
    staleTime: 20000,
  });
  const refetch = () => qc.invalidateQueries({ queryKey: ['me'] });
  return { user: q.data, ...q, refetch };
}

export function useFollows(targetType) {
  const { user } = useCurrentUser();
  const q = useQuery({
    queryKey: ['follows', targetType, user?.id],
    enabled: !!user,
    queryFn: () => base44.entities.Follow.filter({ follower_id: user.id, target_type: targetType }, '-created_date', 200),
    staleTime: 20000,
  });
  const ids = new Set((q.data || []).map(f => f.target_id));
  const toggle = async (targetId, willFollow) => {
    if (willFollow) await base44.entities.Follow.create({ follower_id: user.id, target_type: targetType, target_id: targetId });
    else await base44.entities.Follow.deleteMany({ follower_id: user.id, target_type: targetType, target_id: targetId });
    q.refetch();
  };
  return { ids, toggle, loading: q.isLoading };
}
