import { useQuery, useQueryClient } from '@tanstack/react-query';
import { auth, follows } from '@/services';

export function useCurrentUser() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['me'],
    queryFn: async () => { try { return await auth.getCurrentUser(); } catch { return null; } },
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
    queryFn: () => follows.listFollows({ where: { follower_id: user.id, target_type: targetType }, sort: '-created_date', limit: 200 }),
    staleTime: 20000,
  });
  const ids = new Set((q.data || []).map(f => f.target_id));
  const toggle = async (targetId, willFollow) => {
    if (willFollow) await follows.createFollow({ follower_id: user.id, target_type: targetType, target_id: targetId });
    else await follows.deleteFollows({ follower_id: user.id, target_type: targetType, target_id: targetId });
    q.refetch();
  };
  return { ids, toggle, loading: q.isLoading };
}
