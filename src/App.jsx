import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from './components/ScrollToTop';
import ErrorBoundary from '@/components/ErrorBoundary';
import ProtectedRoute from '@/components/ProtectedRoute';
import RoleRoute from '@/components/RoleRoute';
import { Navigate } from 'react-router-dom';
import Layout from '@/components/Layout';
import Home from '@/pages/Home';
import Discover from '@/pages/Discover';
import Events from '@/pages/Events';
import Venues from '@/pages/Venues';
import Activity from '@/pages/Activity';
import Profile from '@/pages/Profile';
import VenueProfile from '@/pages/VenueProfile';
import EventDetail from '@/pages/EventDetail';
import ArtistProfile from '@/pages/ArtistProfile';
import Onboarding from '@/pages/Onboarding';
import BusinessDashboard from '@/pages/business/BusinessDashboard';
import AdminDashboard from '@/pages/admin/AdminDashboard';
import Settings from '@/pages/Settings';
import Verification from '@/pages/Verification';
import BusinessRegister from '@/pages/business/BusinessRegister';
import Subscriptions from '@/pages/business/Subscriptions';
import ArtistDashboard from '@/pages/artist/ArtistDashboard';
import PromoterDashboard from '@/pages/promoter/PromoterDashboard';
import StaffDashboard from '@/pages/staff/StaffDashboard';
import CommunityEvents from '@/pages/CommunityEvents';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import SetNewPassword from '@/pages/SetNewPassword';
import OAuthConsent from '@/pages/OAuthConsent';

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, navigateToLogin } = useAuth();

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  // Handle authentication errors
  if (authError) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
  }

  // Render the main app
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/set-new-password" element={<SetNewPassword />} />
      <Route path="/oauth/consent" element={<OAuthConsent />} />
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route path="/onboarding" element={<Onboarding />} />
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/discover" element={<Discover />} />
          <Route path="/events" element={<Events />} />
          <Route path="/venues" element={<Venues />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/venue/:id" element={<VenueProfile />} />
          <Route path="/event/:id" element={<EventDetail />} />
          <Route path="/artist/:id" element={<ArtistProfile />} />
          <Route path="/business/register" element={<BusinessRegister />} />
          <Route element={<RoleRoute role="business" />}>
            <Route path="/business" element={<BusinessDashboard />} />
            <Route path="/business/subscriptions" element={<Subscriptions />} />
          </Route>
          <Route element={<RoleRoute role="dj" />}>
            <Route path="/artist/dashboard" element={<ArtistDashboard />} />
          </Route>
          <Route element={<RoleRoute role="promoter" />}>
            <Route path="/promoter/dashboard" element={<PromoterDashboard />} />
          </Route>
          <Route element={<RoleRoute role="staff" />}>
            <Route path="/staff/dashboard" element={<StaffDashboard />} />
          </Route>
          <Route path="/community" element={<CommunityEvents />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/verification" element={<Verification />} />
          <Route element={<RoleRoute role="admin" />}>
            <Route path="/admin" element={<AdminDashboard />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<PageNotFound />} />
    </Routes>
  );
};


function App() {

  return (
    <ErrorBoundary>
      <AuthProvider>
        <QueryClientProvider client={queryClientInstance}>
          <Router>
            <ScrollToTop />
            <AuthenticatedApp />
          </Router>
          <Toaster />
        </QueryClientProvider>
      </AuthProvider>
    </ErrorBoundary>
  )
}

export default App
