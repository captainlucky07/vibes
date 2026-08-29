import { Outlet } from 'react-router-dom';
import TopBar from '@/components/TopBar';
import BottomNav from '@/components/BottomNav';

export default function Layout() {
  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <TopBar />
      <main className="flex-1 w-full max-w-2xl mx-auto pb-24">
        <Outlet />
      </main>
      <BottomNav />
    </div>
  );
}
