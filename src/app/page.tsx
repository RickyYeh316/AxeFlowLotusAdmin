'use client';

import { startSystemLog, stopSystemLog, logScreen } from '../lib/systemLogs/client';
import { clearListPreferences, ListPreferenceSession, listSessionFor } from '../lib/useListSort';
import React, { useState, useEffect } from 'react';
import { auth, db } from '../firebase/config';
import { doc, getDoc } from 'firebase/firestore';
import { 
  Compass, 
  Car, 
  Users, 
  ClipboardList, 
  Tag,
  Receipt,
  Megaphone,
  Shield, 
  LogOut,
  MapPin,
  ChevronLeft,
  ChevronRight,
  X
} from 'lucide-react';

// Components
import { TabActionBar } from '../components/TabActionBar';
import Login from '../components/Login';
import DispatchMap from '../components/DispatchMap';
import DriverManager from '../components/DriverManager';
import QueueAreaManager from '../components/QueueAreaManager';
import UserManager from '../components/UserManager';
import OrderManager from '../components/OrderManager';
import MarketingManager from '../components/MarketingManager';
import CouponSettlementManager from '../components/CouponSettlementManager';
import HintAreaManager from '../components/HintAreaManager';
import MaintenanceManager from '../components/MaintenanceManager';
import AdminManager from '../components/AdminManager';

interface AdminUser {
  email: string;
  name: string;
  avatar: string;
  role: string;
}

export default function Home() {
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => { startSystemLog(); return stopSystemLog; }, []);

  // Restore Firebase Auth state on mount
  useEffect(() => {
    let previousSession: string | null = null;
    let active = true;
    const unsubscribe = auth.onAuthStateChanged(async (firebaseUser) => {
      const session = firebaseUser && listSessionFor(firebaseUser);
      if (previousSession && previousSession !== session) clearListPreferences(previousSession);
      previousSession = session;
      if (firebaseUser && firebaseUser.email) {
        try {
          // Double check Firestore admin database whitelist
          const adminDocRef = doc(db, 'admins', firebaseUser.email.toLowerCase());
          const adminSnap = await getDoc(adminDocRef);

          if (!active || previousSession !== session) return;
          if (adminSnap.exists()) {
            const adminData = adminSnap.data();
            setAdminUser({
              email: firebaseUser.email,
              name: firebaseUser.displayName || adminData.name || '管理員',
              avatar: firebaseUser.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150',
              role: 'admin'
            });
          } else {
            console.warn("User is not in the admin collection. Logging out.");
            await auth.signOut();
            setAdminUser(null);
          }
        } catch (e) {
          if (!active || previousSession !== session) return;
          console.error("Error restoring admin state:", e);
          setAdminUser(null);
        }
      } else {
        setAdminUser(null);
      }
      setAuthLoading(false);
    });

    return () => { active = false; unsubscribe(); };
  }, []);

  const handleLoginSuccess = (user: AdminUser) => {
    setAdminUser(user);
  };

  const handleSignOut = async () => {
    try {
      await auth.signOut();
    } catch (e) {
      console.error("Sign out error:", e);
    }
    setAdminUser(null);
  };

  if (authLoading) {
    return (
      <div style={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#07080d', color: 'var(--text-secondary)' }}>
        <div style={{ textAlign: 'center' }}>
          <div className="animate-spin" style={{ width: 40, height: 40, border: '4px solid rgba(255,255,255,0.1)', borderTopColor: 'var(--color-primary)', borderRadius: '50%', margin: '0 auto 16px auto' }}></div>
          <span>正在載入管理系統...</span>
        </div>
      </div>
    );
  }

  // Not authenticated
  if (!adminUser) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  const session = auth.currentUser && listSessionFor(auth.currentUser);
  return <ListPreferenceSession.Provider value={session}>
    <AdminWorkspace key={session} adminUser={adminUser} onSignOut={handleSignOut} />
  </ListPreferenceSession.Provider>;
}

function AdminWorkspace({ adminUser, onSignOut }: { adminUser: AdminUser; onSignOut: () => void }) {
  const [activeTab, setActiveTab] = useState<string>('dispatch');
  const [openTabs, setOpenTabs] = useState<string[]>(['dispatch']);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => { logScreen(activeTab); }, [activeTab]);

  const handleNavigate = (tabId: string) => {
    if (!openTabs.includes(tabId)) {
      setOpenTabs([...openTabs, tabId]);
    }
    setActiveTab(tabId);
  };

  const handleCloseTab = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    if (openTabs.length === 1) return;

    const newTabs = openTabs.filter(t => t !== tabId);
    setOpenTabs(newTabs);

    if (activeTab === tabId && newTabs.length > 0) {
      setActiveTab(newTabs[newTabs.length - 1]);
    }
  };

  const getTabIcon = (tabId: string, size = 12) => {
    switch (tabId) {
      case 'dispatch': return <Compass size={size} />;
      case 'drivers': return <Car size={size} color="var(--color-success)" />;
      case 'queueAreas': return <MapPin size={size} />;
      case 'users': return <Users size={size} color="var(--text-primary)" />;
      case 'orders': return <ClipboardList size={size} color="var(--color-primary)" />;
      case 'marketing': return <Tag size={size} color="var(--color-accent)" />;
      case 'couponSettlement': return <Receipt size={size} />;
      case 'hintArea': return <Megaphone size={size} />;
      case 'admins': return <Shield size={size} />;
      default: return null;
    }
  };

  const getTabLabel = (tabId: string) => {
    switch (tabId) {
      case 'dispatch': return '勤務地圖';
      case 'drivers': return '司機管理';
      case 'queueAreas': return '排班區管理';
      case 'users': return '乘客管理';
      case 'orders': return '訂單管理';
      case 'marketing': return '優惠券管理';
      case 'couponSettlement': return '優惠券結帳';
      case 'hintArea': return '公告 & 維護';
      case 'admins': return '管理者管理';
      default: return '';
    }
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'queueAreas': return <QueueAreaManager />;
      case 'drivers':
        return <DriverManager />;
      case 'users':
        return <UserManager />;
      case 'orders':
        return <OrderManager />;
      case 'marketing':
        return <MarketingManager />;
      case 'couponSettlement':
        return <CouponSettlementManager />;
      case 'admins':
        return <AdminManager currentAdminEmail={adminUser.email} />;
      case 'hintArea':
        return <><HintAreaManager /><MaintenanceManager /></>;
      default:
        return null;
    }
  };

  return (
    <div className={`admin-shell ${sidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      {/* 1. Sidebar Left */}
      <aside className={`admin-sidebar ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-logo">
          {!sidebarCollapsed && <span className="logo-text">豐建車隊</span>}
          <button 
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)} 
            className="sidebar-toggle-btn"
            title={sidebarCollapsed ? '展開選單' : '收合選單'}
          >
            {sidebarCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        <nav className="sidebar-menu">
          <button 
            onClick={() => handleNavigate('dispatch')}
            className={`menu-item ${activeTab === 'dispatch' ? 'active' : ''}`}
            title="勤務地圖"
          >
            <Compass size={18} />
            {!sidebarCollapsed && <span>勤務地圖</span>}
          </button>
          
          <button 
            onClick={() => handleNavigate('drivers')}
            className={`menu-item ${activeTab === 'drivers' ? 'active' : ''}`}
            title="司機管理"
          >
            {getTabIcon('drivers', 18)}
            {!sidebarCollapsed && <span>司機管理</span>}
          </button>
          
          <button onClick={() => handleNavigate('queueAreas')} className={`menu-item ${activeTab === 'queueAreas' ? 'active' : ''}`} title="排班區管理">
            <MapPin size={18} />{!sidebarCollapsed && <span>排班區管理</span>}
          </button>
          <button 
            onClick={() => handleNavigate('users')}
            className={`menu-item ${activeTab === 'users' ? 'active' : ''}`}
            title="乘客管理"
          >
            {getTabIcon('users', 18)}
            {!sidebarCollapsed && <span>乘客管理</span>}
          </button>
          
          <button 
            onClick={() => handleNavigate('orders')}
            className={`menu-item ${activeTab === 'orders' ? 'active' : ''}`}
            title="訂單管理"
          >
            {getTabIcon('orders', 18)}
            {!sidebarCollapsed && <span>訂單管理</span>}
          </button>
          
          <button 
            onClick={() => handleNavigate('marketing')}
            className={`menu-item ${activeTab === 'marketing' ? 'active' : ''}`}
            title="優惠券管理"
          >
            {getTabIcon('marketing', 18)}
            {!sidebarCollapsed && <span>優惠券管理</span>}
          </button>
          
          <button
            onClick={() => handleNavigate('couponSettlement')}
            className={`menu-item ${activeTab === 'couponSettlement' ? 'active' : ''}`}
            title="優惠券結帳"
          >
            <Receipt size={18} />
            {!sidebarCollapsed && <span>優惠券結帳</span>}
          </button>

          <button 
            onClick={() => handleNavigate('hintArea')}
            className={`menu-item ${activeTab === 'hintArea' ? 'active' : ''}`}
            title="公告 & 維護"
          >
            <Megaphone size={18} />
            {!sidebarCollapsed && <span>公告 &amp; 維護</span>}
          </button>
          <button
            onClick={() => handleNavigate('admins')}
            className={`menu-item ${activeTab === 'admins' ? 'active' : ''}`}
            title="管理者管理"
          >
            <Shield size={18} />
            {!sidebarCollapsed && <span>管理者管理</span>}
          </button>
        </nav>

        {/* User profile footer */}
        <div className="sidebar-footer">
          <div className="user-profile-badge">
            <img 
              src={adminUser.avatar} 
              alt={adminUser.name} 
              className="user-avatar"
            />
            {!sidebarCollapsed && (
              <div className="user-info">
                <span className="user-name" title={adminUser.email}>{adminUser.name}</span>
                <span className="user-role">系統管理員</span>
              </div>
            )}
          </div>
          
          <button onClick={onSignOut} className="btn-signout" title="登出系統">
            <LogOut size={14} />
            {!sidebarCollapsed && <span>登出系統</span>}
          </button>
        </div>
      </aside>

      {/* 2. Workspace Right */}
      <main className="admin-workspace">
        {/* Tabs Bar */}
        <div className="workspace-tabs-bar">
          {openTabs.map((tabId) => {
            const isActive = activeTab === tabId;
            return (
              <div 
                key={tabId} 
                onClick={() => setActiveTab(tabId)}
                className={`workspace-tab-pill ${isActive ? 'active' : ''}`}
                title={getTabLabel(tabId)}
              >
                {getTabIcon(tabId)}
                <span className="tab-label">{getTabLabel(tabId)}</span>
                {openTabs.length > 1 && (
                  <button onClick={(e) => handleCloseTab(e, tabId)} className="tab-close-btn" type="button" title="關閉分頁" aria-label={`關閉${getTabLabel(tabId)}分頁`}>
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Body content switches based on tab */}
        <div className={`workspace-body ${activeTab === 'dispatch' ? 'no-padding' : ''}`}>
          {openTabs.map(tabId => (
            <TabActionBar key={adminUser.email + '/' + tabId}>
              {tabId === 'dispatch' ? (
                <DispatchMap active={activeTab === tabId} apiKey={process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || ''} />
              ) : tabId === activeTab ? renderTabContent() : null}
            </TabActionBar>
          ))}
        </div>
      </main>
    </div>
  );
}
