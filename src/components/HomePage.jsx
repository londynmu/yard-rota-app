import React, { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { useAuth } from '../lib/AuthContext';
import { useLocation, Routes, Route, Link, Navigate, useNavigate } from 'react-router-dom';
import { mainNavConfig, transportManagerNavConfig } from '../config/navIcons';
import AdminSidebar from './Admin/AdminSidebar';
import { safeLocalStorage } from '../utils/safeStorage';
import { getCurrentMonthAwards } from '../utils/shunterAwardsApi';

import NavIcon from './NavIcon';
import CalendarPage from '../pages/CalendarPage';
import CalendarTab from '../pages/home/CalendarTab';
import HomeMobileLayout from './Home/HomeMobileLayout';
import ProfilePage from '../pages/ProfilePage';
import NotificationBell from './NotificationBell';
import { useNotifications } from '../lib/NotificationContext';
import { supabase } from '../lib/supabaseClient';
import ProtectedAdminRoute from './Auth/ProtectedAdminRoute';
import ProtectedRoute from './Auth/ProtectedRoute';
import ProtectedVmuRoute from './Auth/ProtectedVmuRoute';
import ProtectedTransportManagerRoute from './Auth/ProtectedTransportManagerRoute';
import { normalizeAvatarStorageUrl } from '../utils/avatarUrl';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { useIsDesktop } from '../hooks/useIsDesktop';

// Lazy load admin and non-essential pages for better initial load performance
// Using lazyWithRetry to handle chunk loading failures after deployments
const AdminPage = lazyWithRetry(() => import('../pages/AdminPage'));
const WeeklyRotaPage = lazyWithRetry(() => import('../pages/WeeklyRotaPage'));
const UserApprovalPage = lazyWithRetry(() => import('../pages/UserApprovalPage'));
const NotificationsPage = lazyWithRetry(() => import('../pages/NotificationsPage'));
const BrakesPage = lazyWithRetry(() => import('../pages/BrakesPage'));
const PerformanceLeaderboard = lazyWithRetry(() => import('../pages/PerformanceLeaderboard'));
const PreCheckPage = lazyWithRetry(() => import('../pages/PreCheckPage'));
const VmuPage = lazyWithRetry(() => import('../pages/VmuPage'));
const TugManager = lazyWithRetry(() => import('../components/Admin/PreCheck/TugManager'));
const PreCheckList = lazyWithRetry(() => import('../components/Admin/PreCheck/PreCheckList'));
const CheckItemManager = lazyWithRetry(() => import('../components/Admin/PreCheck/CheckItemManager'));
const TransportManagerHome = lazyWithRetry(() => import('../pages/TransportManagerHome'));
const TransportManagerRota = lazyWithRetry(() => import('../pages/TransportManagerRota'));
const TransportManagerBreaks = lazyWithRetry(() => import('../pages/TransportManagerBreaks'));

const InductionGuidePage = lazyWithRetry(() => import('../pages/InductionGuidePage'));
const PreCheckReminder = lazyWithRetry(() => import('./PreCheck/PreCheckReminder'));
const InductionGuidePromoCard = lazyWithRetry(() => import('./InductionGuide/InductionGuidePromoCard'));
const ShunterOfTheMonthCard = lazyWithRetry(() => import('./User/ShunterOfTheMonthCard'));
const BreaksTab = lazyWithRetry(() => import('../pages/home/BreaksTab'));
const InfoTab = lazyWithRetry(() => import('../pages/home/InfoTab'));

const TAB_FALLBACK = <div className="min-h-screen bg-transparent" />;

/** Desktop top nav links — glass / Figma-aligned */
function topNavLinkClassName(isActive) {
  return [
    'inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-xl transition-all border',
    isActive
      ? 'bg-white/90 text-slate-800 border-slate-200/60 shadow-sm'
      : 'text-slate-600 border-transparent hover:bg-white/70 hover:border-slate-200/60 hover:shadow-sm hover:text-slate-800',
  ].join(' ');
}

/** App icon in top bar — desktop only (`public/android-chrome-512x512.png`) */
function DesktopNavAppIcon({ homePath = '/calendar' }) {
  return (
    <Link
      to={homePath}
      className="mr-3 hidden md:inline-flex flex-shrink-0 rounded-xl border border-slate-200/60 shadow-sm overflow-hidden transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400/50"
      aria-label="Yard Rota home"
    >
      <img
        src="/android-chrome-512x512.png"
        alt=""
        width={36}
        height={36}
        className="h-9 w-9 object-cover"
        decoding="async"
      />
    </Link>
  );
}

export default function HomePage() {
  const { user, signOut, sessionProfile } = useAuth();
  const { isAdmin, isVmu, isTransportManager, pendingApprovals = 0 } = useNotifications();
  const location = useLocation();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const [avatarUrl, setAvatarUrl] = useState('');
  const [profileName, setProfileName] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const [profileLoading, setProfileLoading] = useState(true);
  const [avatarLoaded, setAvatarLoaded] = useState(false);
  const dropdownRef = useRef(null);
  const avatarButtonRef = useRef(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, right: 0 });
  const [currentAdminSectionLabel, setCurrentAdminSectionLabel] = useState('');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => (
    safeLocalStorage.getItem('adminSidebarCollapsed') === '1'
  ));
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [adminSection, setAdminSection] = useState(() => (
    safeLocalStorage.getItem('adminActiveSection') || 'dashboard'
  ));
  const [settingsTab, setSettingsTab] = useState(() => (
    safeLocalStorage.getItem('adminSettingsTab') || 'locations'
  ));
  const [shunterIncomplete, setShunterIncomplete] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (
    typeof navigator === 'undefined' ? true : navigator.onLine
  ));

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Listen for admin section title (mobile header)
  useEffect(() => {
    const handle = (e) => setCurrentAdminSectionLabel(e.detail?.label ?? '');
    window.addEventListener('adminSectionChange', handle);
    return () => window.removeEventListener('adminSectionChange', handle);
  }, []);
  useEffect(() => {
    if (location.pathname !== '/admin') setCurrentAdminSectionLabel('');
    setMobileSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const handle = (event) => {
      if (event.detail?.section) setAdminSection(event.detail.section);
      if (event.detail?.settingsTab) setSettingsTab(event.detail.settingsTab);
    };
    window.addEventListener('adminShellState', handle);
    return () => window.removeEventListener('adminShellState', handle);
  }, []);

  useEffect(() => {
    if (!isAdmin) return undefined;
    let cancelled = false;
    const refresh = async () => {
      try {
        const awards = await getCurrentMonthAwards();
        if (cancelled) return;
        const hasDay = awards.some((row) => row.period === 'day' && row.userId);
        const hasNight = awards.some((row) => row.period === 'night' && row.userId);
        setShunterIncomplete(!(hasDay && hasNight));
      } catch (err) {
        console.error('[HomePage] shunter award check failed:', err);
      }
    };
    refresh();
    window.addEventListener('adminShunterRefresh', refresh);
    return () => {
      cancelled = true;
      window.removeEventListener('adminShunterRefresh', refresh);
    };
  }, [isAdmin]);

  // Header avatar/name from sessionProfile (same row as App gate) — fallback fetch if missing
  useEffect(() => {
    if (!user) {
      setProfileLoading(false);
      setAvatarUrl('');
      setProfileName('');
      return;
    }

    if (sessionProfile) {
      setAvatarLoaded(false);
      setAvatarUrl(normalizeAvatarStorageUrl(sessionProfile.avatar_url) || '');
      if (sessionProfile.first_name || sessionProfile.last_name) {
        setProfileName(
          `${sessionProfile.first_name || ''} ${sessionProfile.last_name || ''}`.trim()
        );
      } else {
        setProfileName('');
      }
      setProfileLoading(false);
      return;
    }

    let cancelled = false;
    setProfileLoading(true);
    supabase
      .from('profiles')
      .select('first_name, last_name, avatar_url')
      .eq('id', user.id)
      .single()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error && error.code !== 'PGRST116') {
          console.error('[HomePage] Error fetching profile:', error);
          setProfileLoading(false);
          return;
        }
        if (data) {
          setAvatarLoaded(false);
          setAvatarUrl(normalizeAvatarStorageUrl(data.avatar_url) || '');
          if (data.first_name || data.last_name) {
            setProfileName(`${data.first_name || ''} ${data.last_name || ''}`.trim());
          } else {
            setProfileName('');
          }
        } else {
          setProfileName('');
          setAvatarUrl('');
          setAvatarLoaded(false);
        }
        setProfileLoading(false);
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('[HomePage] Error fetching profile:', err);
          setProfileLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, sessionProfile]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (showDropdown && 
          dropdownRef.current && 
          !dropdownRef.current.contains(event.target) &&
          avatarButtonRef.current &&
          !avatarButtonRef.current.contains(event.target)) {
        setShowDropdown(false);
      }
    }

    function handleEscape(event) {
      if (event.key === 'Escape') {
        setShowDropdown(false);
      }
    }

    if (showDropdown) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleEscape);
    }
    
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showDropdown]);

  useEffect(() => {
    if (showDropdown && avatarButtonRef.current) {
      const rect = avatarButtonRef.current.getBoundingClientRect();
      // position:fixed uses viewport coordinates - do NOT add scrollY
      setDropdownPosition({
        top: rect.bottom + 4,
        right: window.innerWidth - rect.right
      });
    }
  }, [showDropdown]);

  const handleSignOut = async () => {
    try {
      setShowDropdown(false);
      
      await signOut();
      
    } catch (e) {
      console.error('Error during sign out:', e);
      setShowDropdown(false);
    }
  };

  const toggleDropdown = useCallback(() => {
    setShowDropdown(prev => !prev);
  }, []);

  const topNavLinks = useMemo(() => {
    if (isTransportManager && !isAdmin) return transportManagerNavConfig;
    if (isVmu && !isAdmin) return mainNavConfig.filter((n) => n.path === '/vmu' || n.path === '/vmu/prechecks');
    if (!isAdmin) return mainNavConfig.filter((n) => ['/calendar', '/my-rota', '/performance', '/precheck'].includes(n.path));
    return mainNavConfig.filter((n) => ['/calendar', '/my-rota', '/performance', '/precheck', '/vmu', '/admin'].includes(n.path));
  }, [isAdmin, isVmu, isTransportManager]);

  const bottomNavLinks = useMemo(() => {
    if (isTransportManager && !isAdmin) return transportManagerNavConfig;
    if (isVmu && !isAdmin) return mainNavConfig.filter((n) => n.path === '/vmu' || n.path === '/vmu/prechecks');
    const base = mainNavConfig.filter((n) => ['/calendar', '/my-rota', '/performance', '/precheck'].includes(n.path));
    if (isAdmin) return [...base, mainNavConfig.find((n) => n.path === '/admin')];
    return [...base, mainNavConfig.find((n) => n.path === '/profile')];
  }, [isAdmin, isVmu, isTransportManager]);


  if (location.pathname === '/' || location.pathname === '') {
    return <Navigate to={isTransportManager && !isAdmin ? '/transport-dashboard' : isVmu && !isAdmin ? '/vmu' : '/calendar'} replace />;
  }

  const renderDropdownMenu = () => {
    if (!showDropdown) return null;
    
    return (
      <div 
        id="user-dropdown-portal"
        ref={dropdownRef}
        style={{
          position: 'fixed',
          top: `${dropdownPosition.top}px`,
          right: `${dropdownPosition.right}px`,
          width: '12rem',
          zIndex: 99999,
        }}
        className="rounded-2xl py-1 border border-slate-200/60 shadow-xl bg-white/95 backdrop-blur-md"
      >
        {profileName && (
          <div className="px-4 py-3 text-sm border-b border-slate-200/60">
            <p className="font-medium text-charcoal">{profileName}</p>
            <p className="text-xs text-rota-text-muted-light truncate">{user?.email}</p>
          </div>
        )}

        <Link
          to="/profile"
          onClick={() => setShowDropdown(false)}
          className="block w-full text-left px-4 py-2 text-sm text-charcoal hover:bg-slate-50/90"
        >
          Profile
        </Link>
        
        <button
          onClick={handleSignOut}
          className="block w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50/90"
        >
          Log out
        </button>
      </div>
    );
  };

  if (profileLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-rota-page-bg-from via-rota-page-bg-via to-rota-page-bg-to" />
    );
  }

  const path = location.pathname;
  const hideHeaderOnMobile = !isAdmin && (
    path === '/my-rota' || path === '/brakes' || path.startsWith('/calendar') ||
    path === '/performance' || path.startsWith('/precheck') || path.startsWith('/vmu') || path.startsWith('/transport-dashboard') ||
    path === '/yard-guide'
  );


  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-rota-page-bg-from via-rota-page-bg-via to-rota-page-bg-to">
      <a
        href="#main-content"
        className="absolute left-4 top-4 z-[100] -translate-y-[200%] rounded-lg bg-white px-3 py-2 text-sm font-medium text-charcoal shadow-lg focus:translate-y-0"
      >
        Skip to main content
      </a>
      {/* Top bar - always visible */}
      {(() => {
        const isAdminPage = path === '/admin';
        const isProfilePage = path === '/profile';
        const isNotificationsPage = path === '/notifications';
        const isTransportDashboardPage = path.startsWith('/transport-dashboard');

        const hasStickyHeader = isAdminPage || isProfilePage || isNotificationsPage;
        
        const visibilityClass = hideHeaderOnMobile ? 'hidden md:block' : '';
        const borderClass = 'border-b border-slate-200/60';
        const stickyClass = hasStickyHeader
          ? 'sticky top-0 z-40'
          : path === '/my-rota' || path === '/performance' || path.startsWith('/vmu')
            ? 'relative z-10 md:sticky md:top-0 md:z-40'
            : 'relative z-10';
        const myRotaFilterSlot = path === '/my-rota' ? (
          <div
            id="my-rota-desktop-filters"
            className="hidden shrink-0 items-center gap-4 md:flex"
          />
        ) : null;
        const performanceFilterSlot = path === '/performance' ? (
          <div
            id="performance-desktop-filters"
            className="hidden shrink-0 items-center gap-4 md:flex"
          />
        ) : null;
        const rotaPlannerToolbarSlot =
          path === '/admin' && adminSection === 'rota-planner' ? (
            <div
              id="rota-planner-desktop-toolbar"
              className="hidden min-w-0 flex-1 items-center gap-x-2 overflow-visible pl-3 md:flex"
            />
          ) : null;
        // Same host Planning → Breaks and /brakes (create/manage from main-page card) use.
        const breaksToolbarSlot =
          path === '/brakes' || (path === '/admin' && adminSection === 'breaks') ? (
            <div
              id="breaks-desktop-toolbar"
              className="hidden min-w-0 flex-1 items-center gap-x-2 overflow-visible pl-3 md:flex"
            />
          ) : null;
        const tmBreaksToolbarSlot =
          path === '/transport-dashboard/breaks' ? (
            <div
              id="breaks-desktop-toolbar"
              className="hidden min-w-0 flex-1 items-center gap-x-2 overflow-visible pl-3 md:flex"
            />
          ) : null;
        const availabilityToolbarSlot =
          path === '/admin' && adminSection === 'availability' ? (
            <div
              id="availability-desktop-toolbar"
              className="hidden min-w-0 flex-1 items-center gap-x-2 overflow-visible pl-3 md:flex"
            />
          ) : null;
        const shunterMonthToolbarSlot =
          path === '/admin' && adminSection === 'shunter-month' ? (
            <div
              id="shunter-month-desktop-toolbar"
              className="flex min-w-0 flex-1 items-center justify-center gap-x-1 overflow-visible px-1 md:justify-start md:gap-x-2 md:pl-3 md:pr-0"
            />
          ) : null;
        const tugsToolbarSlot =
          path === '/admin' && adminSection === 'tugs' ? (
            <div
              id="tugs-desktop-toolbar"
              className="hidden min-w-0 flex-1 items-center gap-x-2 overflow-visible pl-3 md:flex"
            />
          ) : null;
        const adminHeaderToolbarSlot =
          rotaPlannerToolbarSlot ||
          breaksToolbarSlot ||
          availabilityToolbarSlot ||
          shunterMonthToolbarSlot ||
          tugsToolbarSlot;

        return (
          <header className={`${borderClass} bg-white/80 backdrop-blur-md pt-safe overflow-visible ${stickyClass} ${visibilityClass}`}>
            <div className={isAdmin || (isTransportManager && !isAdmin) ? `w-full flex justify-between items-center overflow-visible ${adminHeaderToolbarSlot || tmBreaksToolbarSlot ? 'py-3.5 md:pl-0 md:pr-6 lg:pr-8 px-4' : 'px-4 py-3 sm:px-6 lg:px-8'}` : isVmu ? 'max-w-4xl mx-auto px-4 py-3 flex items-center gap-4' : 'w-full px-4 py-3 sm:px-6 lg:px-8 flex justify-between items-center'}>
              {isVmu && !isAdmin ? (
                <>
                  {isProfilePage && <span className="md:hidden font-semibold text-slate-800">Profile</span>}
                  <DesktopNavAppIcon />
                  <nav aria-label="Primary" className="hidden md:flex space-x-2 flex-shrink-0">
                    {topNavLinks.map((nav) => {
                      const isActive = location.pathname === nav.path
                        || ((nav.path === '/calendar' || nav.path === '/precheck') && location.pathname.startsWith(nav.path));
                      return (
                      <Link
                        key={nav.path}
                        to={nav.path}
                        aria-current={isActive ? 'page' : undefined}
                        className={topNavLinkClassName(isActive)}
                      >
                        <NavIcon Icon={nav.Icon} colorClass={isActive ? 'text-slate-800' : nav.colorClass} size="small" animate={true} />
                        {nav.label}
                      </Link>
                      );
                    })}
                  </nav>
                  <div className="flex-1" aria-hidden="true" />
                  <div className="flex items-center space-x-2 flex-shrink-0">
                    {performanceFilterSlot}
                    <div className="relative">
                      <button
                        ref={avatarButtonRef}
                        onClick={toggleDropdown}
                        className="flex items-center focus:outline-none"
                        aria-label="User menu"
                        aria-haspopup="true"
                        aria-expanded={showDropdown}
                      >
                        <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-slate-300 shadow-sm bg-slate-200 flex-shrink-0">
                          {avatarUrl && (
                            <img
                              src={avatarUrl}
                              alt="Profile"
                              width={40}
                              height={40}
                              decoding="async"
                              className={`w-full h-full object-cover transition-opacity duration-200 ${avatarLoaded ? 'opacity-100' : 'opacity-0'}`}
                              onLoad={() => setAvatarLoaded(true)}
                              onError={() => {
                                setAvatarLoaded(false);
                                setAvatarUrl('');
                              }}
                            />
                          )}
                          {(!avatarUrl || !avatarLoaded) && (
                            <div className="w-full h-full bg-slate-200 flex items-center justify-center">
                              <span className="text-slate-700 font-medium text-sm">
                                {user?.email?.charAt(0).toUpperCase() || '?'}
                              </span>
                            </div>
                          )}
                        </div>
                      </button>
                    </div>
                  </div>
                </>
              ) : isTransportManager && !isAdmin ? (
                <>
                  {isProfilePage && <span className="md:hidden font-semibold text-slate-800">Profile</span>}
                  {isTransportDashboardPage && path === '/transport-dashboard' && (
                    <span className="md:hidden font-semibold text-slate-800">Home</span>
                  )}
                  {path === '/transport-dashboard/rota' && (
                    <span className="md:hidden font-semibold text-slate-800">Rota</span>
                  )}
                  {path === '/transport-dashboard/breaks' && (
                    <span className="md:hidden font-semibold text-slate-800">Breaks</span>
                  )}
                  <DesktopNavAppIcon homePath="/transport-dashboard" />

                  <nav aria-label="Primary" className="hidden md:flex space-x-2 flex-shrink-0">
                    {topNavLinks.map((nav) => {
                      const isActive = location.pathname === nav.path
                        || ((nav.path === '/calendar' || nav.path === '/precheck') && location.pathname.startsWith(nav.path));
                      return (
                        <Link
                          key={nav.path}
                          to={nav.path}
                          aria-current={isActive ? 'page' : undefined}
                          className={topNavLinkClassName(isActive)}
                        >
                          <NavIcon Icon={nav.Icon} colorClass={isActive ? 'text-slate-800' : nav.colorClass} size="small" animate={true} />
                          {nav.label}
                        </Link>
                      );
                    })}
                  </nav>

                  {tmBreaksToolbarSlot || <div className="flex-1" aria-hidden="true" />}
                  <div className="flex items-center space-x-2 flex-shrink-0">
                    {performanceFilterSlot}
                    <div className="relative">
                      <button
                        ref={avatarButtonRef}
                        onClick={toggleDropdown}
                        className="flex items-center focus:outline-none"
                        aria-label="User menu"
                        aria-haspopup="true"
                        aria-expanded={showDropdown}
                      >
                        <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-slate-300 shadow-sm bg-slate-200 flex-shrink-0">
                          {avatarUrl && (
                            <img
                              src={avatarUrl}
                              alt="Profile"
                              width={40}
                              height={40}
                              decoding="async"
                              className={`w-full h-full object-cover transition-opacity duration-200 ${avatarLoaded ? 'opacity-100' : 'opacity-0'}`}
                              onLoad={() => setAvatarLoaded(true)}
                              onError={() => {
                                setAvatarLoaded(false);
                                setAvatarUrl('');
                              }}
                            />
                          )}
                          {(!avatarUrl || !avatarLoaded) && (
                            <div className="w-full h-full bg-slate-200 flex items-center justify-center">
                              <span className="text-slate-700 font-medium text-sm">
                                {user?.email?.charAt(0).toUpperCase() || '?'}
                              </span>
                            </div>
                          )}
                        </div>
                      </button>
                    </div>
                  </div>
                </>
              ) : !isAdmin ? (
                <>
                  {isProfilePage && <span className="md:hidden font-semibold text-slate-800">Profile</span>}
                  {/* Regular user: nav left, avatar right */}
                  <DesktopNavAppIcon />
                  <nav aria-label="Primary" className="hidden md:flex space-x-2 flex-shrink-0">
                    {topNavLinks.map((nav) => {
                      const isActive = location.pathname === nav.path
                        || ((nav.path === '/calendar' || nav.path === '/precheck') && location.pathname.startsWith(nav.path));
                      return (
                      <Link
                        key={nav.path}
                        to={nav.path}
                        aria-current={isActive ? 'page' : undefined}
                        className={topNavLinkClassName(isActive)}
                      >
                        <NavIcon Icon={nav.Icon} colorClass={isActive ? 'text-slate-800' : nav.colorClass} size="small" animate={true} />
                        {nav.label}
                      </Link>
                      );
                    })}
                  </nav>
                  <div className="flex-1" aria-hidden="true" />
                  <div className="flex items-center space-x-2 flex-shrink-0">
                    {performanceFilterSlot}
                    <div className="relative">
                      <button
                        ref={avatarButtonRef}
                        onClick={toggleDropdown}
                        className="flex items-center focus:outline-none"
                        aria-label="User menu"
                        aria-haspopup="true"
                        aria-expanded={showDropdown}
                      >
                        <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-slate-300 shadow-sm bg-slate-200 flex-shrink-0">
                          {avatarUrl && (
                            <img
                              src={avatarUrl}
                              alt="Profile"
                              width={40}
                              height={40}
                              decoding="async"
                              className={`w-full h-full object-cover transition-opacity duration-200 ${avatarLoaded ? 'opacity-100' : 'opacity-0'}`}
                              onLoad={() => setAvatarLoaded(true)}
                              onError={() => {
                                setAvatarLoaded(false);
                                setAvatarUrl('');
                              }}
                            />
                          )}
                          {(!avatarUrl || !avatarLoaded) && (
                            <div className="w-full h-full bg-slate-200 flex items-center justify-center">
                              <span className="text-slate-700 font-medium text-sm">
                                {user?.email?.charAt(0).toUpperCase() || '?'}
                              </span>
                            </div>
                          )}
                        </div>
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
              {/* Admin: logo column tracks sidebar width so toolbar (e.g. Rugby) stays separated and slides with collapse */}
              <div
                className={`flex min-w-0 flex-shrink-0 items-center gap-3 transition-[width] duration-200 ease-out ${
                  adminHeaderToolbarSlot
                    ? (sidebarCollapsed ? 'md:w-16 md:justify-center md:gap-0' : 'md:w-64')
                    : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(true)}
                  className="md:hidden p-2 hover:bg-white/70 rounded-lg transition-colors flex-shrink-0"
                  title="Open menu"
                  aria-label="Open menu"
                  aria-expanded={mobileSidebarOpen}
                  aria-controls="admin-sidebar"
                >
                  <svg className="w-6 h-6 text-slate-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
                {isAdminPage && adminSection !== 'shunter-month' && (
                  <span className="md:hidden font-semibold text-slate-800 truncate">
                    {currentAdminSectionLabel || 'Admin'}
                  </span>
                )}
                {isProfilePage && !isAdminPage && (
                  <span className="md:hidden font-semibold text-slate-800">Profile</span>
                )}
                {isNotificationsPage && (
                  <span className="md:hidden font-semibold text-slate-800">Notifications</span>
                )}
                <DesktopNavAppIcon />
                <span
                  className={`text-sm font-semibold tracking-tight text-slate-700 ${
                    adminHeaderToolbarSlot && sidebarCollapsed ? 'hidden' : 'hidden md:inline'
                  }`}
                >
                  Yard Rota
                </span>
              </div>
              {adminHeaderToolbarSlot}
              <div className="flex items-center space-x-2 flex-shrink-0">
                {myRotaFilterSlot}
                {performanceFilterSlot}
                <NotificationBell />
                <div className="relative">
                  <button 
                    ref={avatarButtonRef}
                    onClick={toggleDropdown}
                    className="flex items-center focus:outline-none"
                    aria-label="User menu"
                    aria-haspopup="true"
                    aria-expanded={showDropdown}
                  >
                    <div className="w-10 h-10 rounded-full overflow-hidden border-2 border-slate-300 shadow-sm bg-slate-200 flex-shrink-0">
                      {avatarUrl && (
                        <img 
                          src={avatarUrl} 
                          alt="Profile" 
                          width={40}
                          height={40}
                          decoding="async"
                          className={`w-full h-full object-cover transition-opacity duration-200 ${avatarLoaded ? 'opacity-100' : 'opacity-0'}`}
                          onLoad={() => setAvatarLoaded(true)}
                          onError={() => {
                            setAvatarLoaded(false);
                            setAvatarUrl('');
                          }}
                        />
                      )}
                      {(!avatarUrl || !avatarLoaded) && (
                        <div className="w-full h-full bg-slate-200 flex items-center justify-center">
                          <span className="text-slate-700 font-medium text-sm">
                            {user?.email?.charAt(0).toUpperCase() || '?'}
                          </span>
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              </div>
                </>
              )}
            </div>
          </header>
        );
      })()}
      
      {renderDropdownMenu()}

      {isAdmin && mobileSidebarOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-x-0 bottom-0 z-40 bg-slate-900/20 md:hidden"
          style={{ top: 'var(--app-header-offset, 4rem)' }}
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}
      {isAdmin && (
        <AdminSidebar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={(next) => {
            setSidebarCollapsed(next);
            safeLocalStorage.setItem('adminSidebarCollapsed', next ? '1' : '0');
          }}
          mobileOpen={mobileSidebarOpen}
          activeSection={location.pathname.startsWith('/admin') ? adminSection : ''}
          settingsTab={settingsTab}
          pendingApprovals={pendingApprovals}
          shunterIncomplete={shunterIncomplete}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          onNavigate={({ section, settingsTab: nextTab }) => {
            if (nextTab) {
              safeLocalStorage.setItem('adminSettingsTab', nextTab);
              setSettingsTab(nextTab);
            }
            safeLocalStorage.setItem('adminActiveSection', section);
            setAdminSection(section);
            setMobileSidebarOpen(false);
            if (location.pathname.startsWith('/admin')) {
              window.dispatchEvent(new CustomEvent('adminSidebarNavigate', {
                detail: { section, settingsTab: nextTab || null },
              }));
            } else {
              navigate('/admin');
            }
          }}
        />
      )}

      <main
        id="main-content"
        className={`flex-1 relative z-0 pb-bottom-nav ${isAdmin ? (sidebarCollapsed ? 'md:ml-16' : 'md:ml-64') : ''} ${hideHeaderOnMobile ? 'pt-safe md:pt-0' : ''}`}
      >
        <h1 className="sr-only">
          {path === '/my-rota'
            ? 'My Rota'
            : path === '/performance'
              ? 'Performance'
              : path.startsWith('/precheck')
                ? 'PreCheck'
                : path.startsWith('/calendar')
                  ? 'Main Page'
                  : path.startsWith('/admin')
                    ? 'Admin'
                    : path.startsWith('/vmu')
                      ? 'VMU'
                      : path === '/profile'
                        ? 'Profile'
                        : path === '/notifications'
                          ? 'Notifications'
                          : 'Yard Rota'}
        </h1>
        {!isOnline && (
          <div
            role="status"
            className="mx-4 mt-3 rounded-xl border border-amber-200/80 bg-amber-50 px-3 py-2 text-sm text-amber-900 md:mx-6"
          >
            You are offline. The app shell may still open; live rota, breaks and updates need a connection.
          </div>
        )}
        <Suspense fallback={<div className="min-h-screen bg-transparent" />}>
          <Routes>
            <Route
              path="/calendar/*"
              element={
                isTransportManager && !isAdmin ? (
                  <Navigate to="/transport-dashboard" replace />
                ) : isDesktop ? (

                  <Routes>
                    <Route
                      index
                      element={
                        <React.Suspense fallback={TAB_FALLBACK}>
                          <PreCheckReminder />
                          <CalendarPage
                            desktopBelowCalendar={
                              <>
                                <InductionGuidePromoCard />
                                <ShunterOfTheMonthCard />
                              </>
                            }
                          />
                        </React.Suspense>
                      }
                    />
                    <Route path="*" element={<Navigate to="/calendar" replace />} />
                  </Routes>
                ) : (
                  <Routes>
                    <Route element={<HomeMobileLayout />}>
                      <Route index element={<CalendarTab />} />
                      <Route
                        path="breaks"
                        element={
                          <React.Suspense fallback={TAB_FALLBACK}>
                            <BreaksTab />
                          </React.Suspense>
                        }
                      />
                      <Route
                        path="info"
                        element={
                          <React.Suspense fallback={TAB_FALLBACK}>
                            <InfoTab />
                          </React.Suspense>
                        }
                      />
                      <Route path="*" element={<Navigate to="/calendar" replace />} />
                    </Route>
                  </Routes>
                )
              }
            />
            <Route
              path="/yard-guide"
              element={
                <React.Suspense fallback={<div className="min-h-screen bg-transparent" />}>
                  <InductionGuidePage />
                </React.Suspense>
              }
            />
            <Route 
              path="/admin" 
              element={
                <ProtectedAdminRoute>
                  <AdminPage />
                </ProtectedAdminRoute>
              } 
            />
            <Route 
              path="/admin/approvals" 
              element={
                <ProtectedAdminRoute>
                  <UserApprovalPage />
                </ProtectedAdminRoute>
              } 
            />
            <Route
              path="/notifications"
              element={
                <ProtectedRoute>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route 
              path="/brakes" 
              element={
                <ProtectedRoute>
                  <BrakesPage />
                </ProtectedRoute>
              } 
            />
            <Route path="/profile" element={<ProfilePage supabaseClient={supabase} />} />
            <Route path="/my-rota" element={<WeeklyRotaPage />} />
            <Route
              path="/transport-dashboard"
              element={
                <ProtectedTransportManagerRoute>
                  <TransportManagerHome />
                </ProtectedTransportManagerRoute>
              }
            />
            <Route
              path="/transport-dashboard/rota"
              element={
                <ProtectedTransportManagerRoute>
                  <TransportManagerRota />
                </ProtectedTransportManagerRoute>
              }
            />
            <Route
              path="/transport-dashboard/breaks"
              element={
                <ProtectedTransportManagerRoute>
                  <TransportManagerBreaks />
                </ProtectedTransportManagerRoute>
              }
            />
            <Route path="/performance" element={<PerformanceLeaderboard />} />
            <Route path="/precheck" element={<PreCheckPage />} />
            <Route path="/precheck/tug/:token" element={<PreCheckPage />} />
            <Route 
              path="/vmu" 
              element={
                <ProtectedVmuRoute>
                  <VmuPage />
                </ProtectedVmuRoute>
              } 
            />
            <Route 
              path="/vmu/tugs" 
              element={
                isAdmin ? (
                  <ProtectedVmuRoute>
                    <div className="min-h-screen flex flex-col max-w-4xl mx-auto px-4 py-6">
                      <div className="flex-1 flex flex-col gap-4">
                        <TugManager />
                      </div>
                    </div>
                  </ProtectedVmuRoute>
                ) : (
                  <Navigate to="/vmu" replace />
                )
              } 
            />
            <Route 
              path="/vmu/prechecks" 
              element={
                <ProtectedVmuRoute>
                  <div className="max-w-4xl mx-auto px-4 py-6">
                    <PreCheckList readOnly={isTransportManager && !isAdmin} />
                  </div>
                </ProtectedVmuRoute>
              } 
            />
            <Route 
              path="/vmu/check-items" 
              element={
                isAdmin ? (
                  <ProtectedVmuRoute>
                    <div className="max-w-4xl mx-auto px-4 py-6"><CheckItemManager /></div>
                  </ProtectedVmuRoute>
                ) : (
                  <Navigate to="/vmu" replace />
                )
              } 
            />
            <Route path="*" element={<Navigate to={isTransportManager && !isAdmin ? '/transport-dashboard' : isVmu && !isAdmin ? '/vmu' : '/calendar'} replace />} />

          </Routes>
        </Suspense>
      </main>

      <nav
        aria-label="Primary"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bottom-nav-adaptive border-t border-slate-200/60 shadow-lg pb-safe backdrop-blur-md"
      >
        <div className="flex justify-around items-center px-2 pt-1.5 pb-1">
          {(isVmu && !isAdmin) || (isTransportManager && !isAdmin) ? (
            bottomNavLinks.map((nav) => {
              const isActive = location.pathname === nav.path;
              return (
              <Link
                key={nav.path}
                to={nav.path}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-lg transition-all bottom-nav-icon ${
                  isActive ? 'active' : ''
                }`}
              >
                <NavIcon Icon={nav.Icon} colorClass={nav.colorClass} size="small" animate={true} />
                <span className="text-xs font-medium mt-0.5">{nav.shortLabel}</span>
              </Link>
              );
            })
          ) : (
            <>
              {bottomNavLinks.map((nav) => {
                const isActive = nav.path === '/precheck' || nav.path === '/calendar'
                  ? location.pathname.startsWith(nav.path)
                  : location.pathname === nav.path;
                return (
                  <Link
                    key={nav.path}
                    to={nav.path}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex flex-col items-center justify-center flex-1 py-1 px-1 rounded-lg transition-all bottom-nav-icon ${
                      isActive ? 'active' : ''
                    }`}
                  >
                    <NavIcon Icon={nav.Icon} colorClass={nav.colorClass} size="small" animate={true} />
                    <span className="text-xs font-medium mt-0.5">{nav.shortLabel}</span>
                  </Link>
                );
              })}
            </>
          )}
        </div>
      </nav>
    </div>
  );
} 