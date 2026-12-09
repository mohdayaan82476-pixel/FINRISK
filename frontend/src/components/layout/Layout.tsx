import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { TopNavbar } from './TopNavbar';

export const Layout: React.FC = () => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-fintech-bg text-fintech-text flex">
      {/* Sidebar */}
      <Sidebar
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

      {/* Main Container */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ${
          collapsed ? 'md:pl-16' : 'md:pl-64'
        }`}
      >
        <TopNavbar
          collapsed={collapsed}
          mobileOpen={mobileOpen}
          onToggleMobile={() => setMobileOpen((open) => !open)}
        />

        {/* Content Outlet */}
        <main className="flex-1 pt-20 px-4 sm:px-6 lg:px-8 pb-10 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
