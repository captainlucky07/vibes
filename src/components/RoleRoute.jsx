import { Navigate, Outlet } from 'react-router-dom';
import { useActivatedRoles } from '@/hooks/useActivatedRoles';

// Guards a route so only users with an activated platform role can reach it.
// Users without the role are redirected (not shown an empty page), so admin
// and other role-only screens can't be reached by editing a URL.
export default function RoleRoute({ role, redirect = '/' }) {
  const { roles, loading } = useActivatedRoles();

  if (loading) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin" />
      </div>
    );
  }

  if (!roles.includes(role)) {
    return <Navigate to={redirect} replace />;
  }

  return <Outlet />;
}
