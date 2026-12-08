import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FileText,
  Building2,
  UserCheck,
  Settings,
  ClipboardList,
  FileSpreadsheet,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

export default function Sidebar({ isOpen, setIsOpen }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { hasPageAccess, logout } = useAuth();

  const navLinkClass = ({ isActive }) =>
    `flex items-center ${isOpen ? 'gap-3 px-3' : 'justify-center px-2'} py-2.5 rounded-lg text-xs font-medium transition-all duration-150 ${
      isActive
        ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold shadow-md shadow-blue-950/50 border border-blue-400/30'
        : 'text-blue-100/70 hover:text-white hover:bg-white/[0.08] active:scale-[0.98]'
    }`;

  const showAdminSection = hasPageAccess('employees') || hasPageAccess('settings');

  const handleLogout = () => {
    if (window.confirm('Are you sure you want to log out of your account?')) {
      logout();
      toast.success('Logged out successfully.');
      navigate('/login');
    }
  };

  return (
    <aside
      className={`fixed top-0 left-0 z-30 h-screen bg-gradient-to-b from-[#0b1938] via-[#0e214d] to-[#081229] border-r border-blue-900/40 text-white flex flex-col transition-all duration-200 no-print shadow-xl shadow-slate-950/20 ${
        isOpen ? 'w-64' : 'w-20'
      }`}
    >
      {/* Brand Header & Collapse Toggle */}
      <div
        className={`h-16 flex items-center border-b border-blue-900/40 bg-[#07132a]/70 backdrop-blur-xs ${
          isOpen ? 'justify-between px-5' : 'justify-center px-3'
        }`}
      >
        {isOpen && (
          <NavLink to="/dashboard" className="flex items-center overflow-hidden group">
            <span className="font-black text-lg tracking-wider text-white uppercase whitespace-nowrap group-hover:text-blue-300 transition">
              GK METAL
            </span>
          </NavLink>
        )}

        <button
          type="button"
          onClick={() => setIsOpen(!isOpen)}
          title={isOpen ? 'Close sidebar' : 'Open sidebar'}
          aria-label={isOpen ? 'Close sidebar' : 'Open sidebar'}
          className="p-2 rounded-lg text-blue-200/80 hover:text-white hover:bg-white/[0.1] transition cursor-pointer"
        >
          {isOpen ? (
            <PanelLeftClose className="w-4 h-4" />
          ) : (
            <PanelLeftOpen className="w-5 h-5" />
          )}
        </button>
      </div>

      {/* Main Navigation */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
        {/* Navigation Section Title (when open) */}
        {isOpen && (
          <div className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-blue-300/50">
            Main Menu
          </div>
        )}

        {/* Dashboard */}
        {hasPageAccess('dashboard') && (
          <NavLink to="/dashboard" title="Dashboard" className={navLinkClass}>
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            {isOpen && <span>Dashboard</span>}
          </NavLink>
        )}

        {/* Invoices */}
        {hasPageAccess('invoices') && (
          <NavLink to="/invoices" title="Invoices" className={navLinkClass}>
            <FileText className="w-4 h-4 shrink-0" />
            {isOpen && <span>Invoices</span>}
          </NavLink>
        )}

        {/* Customers / Buyers */}
        {hasPageAccess('customers') && (
          <NavLink to="/customers" title="Customers" className={navLinkClass}>
            <Building2 className="w-4 h-4 shrink-0" />
            {isOpen && <span>Customers</span>}
          </NavLink>
        )}

        {/* Report Management */}
        {hasPageAccess('reports') && (
          <NavLink to="/reports" title="Report Management" className={navLinkClass}>
            <ClipboardList className="w-4 h-4 shrink-0" />
            {isOpen && <span>Report Management</span>}
          </NavLink>
        )}

        {/* Statement */}
        {hasPageAccess('statement') && (
          <NavLink to="/statement" title="Statement" className={navLinkClass}>
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            {isOpen && <span>Statement</span>}
          </NavLink>
        )}

        {/* Section divider */}
        {showAdminSection && isOpen && (
          <div className="pt-3 pb-1 px-3 text-[10px] font-bold uppercase tracking-wider text-blue-300/50">
            Administration
          </div>
        )}

        {/* Employees & RBAC */}
        {hasPageAccess('employees') && (
          <NavLink to="/employees" title="Employees" className={navLinkClass}>
            <UserCheck className="w-4 h-4 shrink-0" />
            {isOpen && <span>Employees</span>}
          </NavLink>
        )}

        {/* System Settings */}
        {hasPageAccess('settings') && (
          <NavLink to="/settings" title="Settings" className={navLinkClass}>
            <Settings className="w-4 h-4 shrink-0" />
            {isOpen && <span>Settings</span>}
          </NavLink>
        )}
      </div>

      {/* Sidebar Footer: Logout Button with Confirmation Alert */}
      <div className="p-3 border-t border-blue-900/40 bg-[#07132a]/60">
        <button
          onClick={handleLogout}
          className={`w-full flex items-center ${
            isOpen ? 'gap-3 px-3' : 'justify-center px-2'
          } py-2.5 rounded-lg text-xs font-semibold text-rose-300 hover:text-white hover:bg-rose-500/20 border border-transparent hover:border-rose-500/30 transition cursor-pointer`}
          title="Sign Out"
        >
          <LogOut className="w-4 h-4 shrink-0 text-rose-400" />
          {isOpen && <span>Sign Out</span>}
        </button>
      </div>
    </aside>
  );
}
