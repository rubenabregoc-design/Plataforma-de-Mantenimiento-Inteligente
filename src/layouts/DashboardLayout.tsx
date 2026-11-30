import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  X, LayoutDashboard, Search, Bell, HelpCircle, LogOut, Camera,
  Globe, BrainCircuit, ShieldCheck, Store, FileCheck2, FileText,
  Package, Star, MessageSquare, Settings, Inbox, Layers, CalendarDays,
  PieChart, User, DollarSign, Truck, Users, BellRing, Zap, ChevronRight, Headset, Pencil,
  ClipboardCheck, Fuel, Radio, Navigation, Crown, Gem, Sparkles, CheckCircle2, Calendar, Clock
} from 'lucide-react';
import Logo from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useUI } from '../context/UIContext';
import MobileBottomNav from '../components/MobileBottomNav';
import MobileQuickActionsFAB from '../components/MobileQuickActionsFAB';

interface DashboardLayoutProps {
  children: React.ReactNode;
  unreadCount: number;
  onShowNotifications: () => void;
  onShowSupport: () => void;
  planLimits: any;
  handleUploadAvatar: (file: File) => void;
}

export default function DashboardLayout({
  children,
  unreadCount,
  onShowNotifications,
  onShowSupport,
  planLimits,
  handleUploadAvatar
}: DashboardLayoutProps) {
  const { t } = useTranslation();
  const { role, userData, loggedInName, profileImage, logout, subscription, daysUntilExpiration, graceDaysRemaining } = useAuth();
  const { tabs, setTab, openModal } = useUI();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');

  const subRole: 'fleet_coordinator' | 'building_coordinator' | null = userData?.subRole || null;
  const isFleetCoordinator = role === 'client' && subRole === 'fleet_coordinator';
  const isBuildingCoordinator = role === 'client' && subRole === 'building_coordinator';

  const currentClientTab = tabs.client;
  const currentTechTab = tabs.tech;
  const currentAdminTab = tabs.admin;
  const currentDriverTab = tabs.driver || 'cockpit';

  const navigateClient = (tab: string) => { setTab('client', tab); setIsMobileMenuOpen(false); };
  const navigateTech = (tab: string) => { setTab('tech', tab); setIsMobileMenuOpen(false); };
  const navigateAdmin = (tab: string) => { setTab('admin', tab); setIsMobileMenuOpen(false); };
  const navigateDriver = (tab: string) => { setTab('driver', tab); setIsMobileMenuOpen(false); };

  const currentActiveTab = role === 'client' ? currentClientTab : role === 'tech' ? currentTechTab : role === 'driver' ? currentDriverTab : currentAdminTab;
  const handleBottomTabSelect = (tab: string) => {
    if (role === 'client') navigateClient(tab);
    else if (role === 'tech') navigateTech(tab);
    else if (role === 'driver') navigateDriver(tab);
    else if (role === 'admin') navigateAdmin(tab);
  };

  // --- Plan ---
  const activePlan = subscription.planId || (role === 'tech' ? 'plan-basic' : 'plan-free');
  const isHiredCoordinator = !!subRole && !!userData?.companyId;
  const isFree = activePlan === 'plan-free' && !isHiredCoordinator;
  const isEmprendedor = activePlan === 'plan-basic';
  const isPro = activePlan === 'plan-pro';
  const isEnterprise = activePlan === 'plan-enterprise' || isHiredCoordinator;
  const isGracePeriod = subscription.status === 'grace_period' && role !== 'admin' && role !== 'driver';
  const canAccessFleet = !isFree && !isBuildingCoordinator;
  const canAccessTeam = isPro || isEnterprise;
  const canAccessAudit = isPro || isEnterprise;
  const canAccessInventory = !isFleetCoordinator;

  // Si un cliente es degradado a Gratis/Emprendedor mientras está en un módulo bloqueado, regresar a Mis Equipos
  useEffect(() => {
    if (role !== 'client') return;
    if (currentClientTab === 'fleet' && !canAccessFleet) {
      setTab('client', 'dashboard');
    } else if (currentClientTab === 'audit' && !canAccessAudit) {
      setTab('client', 'dashboard');
    } else if (currentClientTab === 'team' && !canAccessTeam) {
      setTab('client', 'dashboard');
    }
  }, [role, currentClientTab, canAccessFleet, canAccessAudit, canAccessTeam, setTab]);

  const getPlanInfo = () => {
    if (role === 'admin') {
      return { label: 'Acceso Total', color: '#e11d48' };
    }
    if (role === 'driver') {
      return { label: 'Flota Activa', color: '#f59e0b' };
    }
    if (isFleetCoordinator && isHiredCoordinator) {
      return { label: 'Corporativo', color: '#f59e0b' };
    }
    if (isBuildingCoordinator && isHiredCoordinator) {
      return { label: 'Corporativo', color: '#52ffac' };
    }
    if (role === 'tech') {
      const suffix = isGracePeriod ? ` · Gracia ${graceDaysRemaining ?? 1}d` : '';
      if (activePlan === 'plan-enterprise') return { label: `Partner Élite${suffix}`, color: isGracePeriod ? '#f43f5e' : '#f59e0b' };
      if (activePlan === 'plan-pro') return { label: `Técnico Pro${suffix}`, color: isGracePeriod ? '#f43f5e' : '#c7bfff' };
      return { label: 'Estándar', color: '#52ffac' };
    }
    // client
    const suffix = isGracePeriod ? ` · Gracia ${graceDaysRemaining ?? 1}d` : '';
    if (activePlan === 'plan-enterprise') return { label: `Corporativo${suffix}`, color: isGracePeriod ? '#f43f5e' : '#f59e0b' };
    if (activePlan === 'plan-pro') return { label: `Profesional${suffix}`, color: isGracePeriod ? '#f43f5e' : '#c7bfff' };
    if (activePlan === 'plan-basic') return { label: `Emprendedor${suffix}`, color: isGracePeriod ? '#f43f5e' : '#52ffac' };
    return { label: 'Plan Gratis', color: '#8e8d9a' };
  };

  const { label: planLabel, color: planColor } = getPlanInfo();

  const PlanBadgeIcon =
    activePlan === 'plan-enterprise' || isHiredCoordinator
      ? Crown
      : activePlan === 'plan-pro'
        ? Gem
        : activePlan === 'plan-basic' && role === 'client'
          ? Sparkles
          : ShieldCheck;

  const currentPlanDetails = (() => {
    if (role === 'tech') {
      if (activePlan === 'plan-enterprise') {
        return {
          title: 'Partner Élite',
          price: '$99 / mes',
          summary: 'Nivel máximo para especialistas certificados con comisión mínima y acceso completo a contratos PH.',
          features: [
            'Comisión mínima de servicio: 10%',
            'Retiros prioritarios en 24 horas',
            'Visibilidad TOP 1 en Marketplace y Radar',
            'Club de Fidelidad VIP (2.0x puntos)',
            'Acceso Full a Contratos PH y Sello Gold Master'
          ]
        };
      }
      if (activePlan === 'plan-pro') {
        return {
          title: 'Técnico Pro',
          price: '$45 / mes',
          summary: 'Plan intermedio con comisión reducida, retiros rápidos y bonificación de puntos.',
          features: [
            'Comisión reducida de servicio: 15%',
            'Retiros acelerados en 48 horas',
            'Visibilidad Destacada en Marketplace',
            'Bono de Fidelidad (1.5x puntos)',
            'Contratos PH en modo lectura y Sello Certificado'
          ]
        };
      }
      return {
        title: 'Técnico Standard',
        price: '$0 / mes',
        summary: 'Plan base gratuito para operar en MantechPro Panamá.',
        features: [
          'Comisión de servicio estándar: 20%',
          'Retiros en 5 días hábiles',
          'Acceso a subastas abiertas generales y Foro Comunidad',
          'Carnet QR y validación Mantech ID'
        ]
      };
    }

    // client
    if (activePlan === 'plan-enterprise' || isHiredCoordinator) {
      return {
        title: 'Corporativo (Enterprise)',
        price: '$199 / mes',
        summary: 'Control operativo total sin límites para empresas, flotas logísticas y edificios (PH).',
        features: [
          'Activos, flotas y conductores ILIMITADOS',
          'Coordinadores ilimitados y Creación en Lote de personal',
          'Flota GPS completa, Walkie-Talkie y Combustible IA',
          'Auditoría Mensual Firmada y reportes PDF/Excel',
          'Mantech Protection (cobertura total y respaldo prioritario)'
        ]
      };
    }
    if (activePlan === 'plan-pro') {
      return {
        title: 'Profesional',
        price: '$89 / mes',
        summary: 'Gestión avanzada para pymes con flota, edificios y auditoría de combustible IA.',
        features: [
          'Hasta 25 activos registrados (Flota y Equipos)',
          '1 Supervisor independiente (Flota o Edificio)',
          'Control de Flota GPS + Auditoría de Combustible IA',
          'Carga masiva de equipos por Excel y reportes Full',
          'Diagnóstico IA Predictivo (MDM-V4)'
        ]
      };
    }
    if (activePlan === 'plan-basic') {
      return {
        title: 'Emprendedor',
        price: '$29 / mes',
        summary: 'Ideal para pequeños negocios que inician control de flota y mantenimientos.',
        features: [
          'Hasta 10 activos registrados',
          'Módulo Control de Flota, GPS y Pre-Viaje digital',
          'Alertas preventivas automáticas y técnicos Mantech ID',
          'Escrow protegido y bóveda de garantías 30 días'
        ]
      };
    }
    return {
      title: 'Plan Gratis',
      price: '$0 / mes',
      summary: 'Plan base gratuito para gestionar tus equipos esenciales y solicitar técnicos certificados.',
      features: [
        'Hasta 5 activos registrados (Equipos o Vehículos)',
        'Alertas automáticas de mantenimiento preventivo',
        'Acceso a técnicos verificados Mantech ID y Escrow base',
        'Bóveda de garantías de 30 días y chat técnico'
      ]
    };
  })();

  const roleConfig = isFleetCoordinator
    ? {
        label: 'Jefe de Flota',
        badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-400',
      }
    : isBuildingCoordinator
    ? {
        label: 'Jefe Edificio',
        badgeClass: 'bg-[#52ffac]/15 border-[#52ffac]/40 text-[#52ffac]',
      }
    : ({
        admin: {
          label: 'Administrador',
          badgeClass: 'bg-rose-500/10 border-rose-500/30 text-rose-400',
        },
        driver: {
          label: 'Conductor',
          badgeClass: 'bg-amber-500/10 border-amber-500/30 text-amber-400',
        },
        tech: {
          label: 'Técnico',
          badgeClass: 'bg-[#52ffac]/10 border-[#52ffac]/30 text-[#52ffac]',
        },
        client: {
          label: 'Cliente',
          badgeClass: 'bg-[#5d3cfe]/10 border-[#5d3cfe]/30 text-[#c7bfff]',
        }
      }[role || 'client'] || {
        label: 'Cliente',
        badgeClass: 'bg-white/10 border-white/20 text-white',
      });

  // Reusable sidebar button
  const SBtn = ({ tab, icon: Icon, label, nav, cur, red = false }: any) => {
    const active = cur === tab;
    return (
      <button onClick={() => nav(tab)} className={`w-full flex items-center gap-3 px-3 md:px-4 py-2.5 md:py-3 rounded-xl transition-all text-[10px] md:text-xs font-black uppercase tracking-wider ${ active ? (red ? 'bg-[#e11d48] text-white shadow-md shadow-[#e11d48]/20' : 'bg-[#5d3cfe] text-white shadow-md shadow-[#5d3cfe]/20') : 'text-[#8a879d] hover:text-white hover:bg-white/5' }`}>
        <Icon className="w-4 h-4 md:w-4.5 md:h-4.5 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  // Reusable bottom sheet tile
  const STile = ({ tab, icon: Icon, label, nav, cur, color = '#5d3cfe' }: any) => {
    const active = cur === tab;
    return (
      <button onClick={() => nav(tab)} className={`flex flex-col items-center justify-center gap-1.5 py-3 px-1 rounded-2xl transition-all active:scale-90 ${ active ? 'bg-white/8' : 'hover:bg-white/5' }`}>
        <div className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all ${ active ? '' : 'bg-white/5' }`} style={active ? { backgroundColor: `${color}20`, color } : { color: '#8a879d' }}>
          <Icon className="w-5 h-5" />
        </div>
        <span className={`text-[8px] font-black uppercase tracking-wider leading-tight text-center w-full`} style={{ color: active ? color : '#474556' }}>
          {label}
        </span>
      </button>
    );
  };

  return (
    <div className="min-h-screen bg-[#0d0e12] flex flex-col font-sans text-[#e3e2e8] overflow-hidden grid-bg">

      {/* TOP BAR */}
      <nav className="h-[calc(4.25rem+env(safe-area-inset-top))] sm:h-[calc(4.5rem+env(safe-area-inset-top))] md:h-20 pt-[env(safe-area-inset-top)] md:pt-0 bg-[#0d0e12]/90 backdrop-blur-md border-b border-[#2a2b2f]/60 flex items-center justify-between px-3 sm:px-5 md:px-8 shrink-0 z-[100] gap-2">
        <div className="flex items-center gap-2 sm:gap-4 md:gap-8 shrink-0">
          <Logo size="md" />
          <div className="relative hidden md:block">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8a879d]" />
            <input type="text" placeholder={t('search_placeholder', 'Buscar...')} className="bg-[#121317] border border-[#2a2b2f] rounded-full py-2.5 pl-12 pr-6 text-xs md:text-sm text-white w-[260px] lg:w-[400px] focus:outline-none focus:border-[#5d3cfe]/50 transition-colors" value={globalSearch} onChange={e => setGlobalSearch(e.target.value)} />
          </div>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2.5 md:gap-4 shrink-0">
          {role === 'client' || role === 'tech' ? (
            <button
              type="button"
              onClick={() => setIsPlanModalOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-[9px] md:text-xs font-black uppercase tracking-wider hover:brightness-125 active:scale-95 transition-all cursor-pointer"
              style={{ borderColor: `${planColor}40`, color: planColor, background: `${planColor}12` }}
              title="Ver detalles de tu plan actual"
            >
              <PlanBadgeIcon className="w-3.5 h-3.5 md:w-4 md:h-4 shrink-0" />
              <span>{planLabel}</span>
            </button>
          ) : (
            <div className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[9px] md:text-xs font-black uppercase tracking-wider ${roleConfig.badgeClass}`}>
              <ShieldCheck className="w-3 h-3 md:w-3.5 md:h-3.5" />{roleConfig.label}
            </div>
          )}
          {role !== 'admin' && (
            <button
              onClick={() => openModal('chatbot')}
              aria-label="Asesor IA 24/7"
              className="flex items-center gap-1.5 px-2.5 md:px-3.5 py-2 sm:py-1.5 md:py-2 rounded-xl bg-gradient-to-r from-[#5d3cfe]/20 to-[#52ffac]/15 border border-[#5d3cfe]/40 text-white hover:border-[#5d3cfe]/70 transition-all active:scale-95 shadow-sm"
              title="Asesor MantechPro IA 24/7"
            >
              <div className="relative">
                <Headset className="w-4 h-4 text-[#52ffac]" />
                <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 bg-[#52ffac] rounded-full animate-ping" />
              </div>
              <span className="text-[9px] sm:text-[10px] md:text-xs font-black uppercase tracking-wider text-[#c7bfff] hidden sm:inline">
                Asesor IA
              </span>
            </button>
          )}
          <button onClick={onShowNotifications} className="relative p-2 sm:p-2.5 rounded-xl bg-white/5 border border-white/8 hover:bg-[#5d3cfe]/10 hover:border-[#5d3cfe]/30 transition-all">
            <Bell className="w-4 h-4 sm:w-5 sm:h-5 text-[#c8c4d9]" />
            {unreadCount > 0 && <span className="absolute -top-1 -right-1 w-4 h-4 bg-[#5d3cfe] text-white text-[9px] font-black flex items-center justify-center rounded-full border-2 border-[#0d0e12] animate-pulse">{unreadCount}</span>}
          </button>
          <button
            onClick={() => window.dispatchEvent(new CustomEvent('mantech-open-logs'))}
            className="p-2 sm:p-2.5 bg-[#52ffac]/10 border border-[#52ffac]/30 rounded-xl text-[#52ffac] hover:bg-[#52ffac]/20 transition-all"
            title="Consola de Diagnóstico y Verificador de Módulos"
          >
            <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <button onClick={onShowSupport} className="hidden sm:flex p-2.5 bg-white/5 border border-white/8 rounded-xl text-[#c8c4d9] hover:text-white transition-all"><HelpCircle className="w-5 h-5" /></button>
          <button onClick={logout} className="flex items-center gap-2 text-[#8a879d] hover:text-white font-black text-[10px] md:text-xs uppercase tracking-widest transition-all p-2 sm:p-2.5 rounded-xl hover:bg-white/5">
            <LogOut className="w-4 h-4 sm:w-5 sm:h-5" /><span className="hidden sm:inline">{t('exit', 'Salir')}</span>
          </button>
        </div>
      </nav>

      <div className="flex flex-1 overflow-hidden relative">
        {/* DESKTOP SIDEBAR */}
        <aside className="hidden md:flex w-60 lg:w-64 bg-[#0d0e12] border-r border-[#2a2b2f]/60 py-5 px-4 flex-col shrink-0 overflow-y-auto custom-scrollbar">
          {/* Avatar card */}
          <div className="flex items-center gap-3 mb-5 p-3.5 rounded-2xl bg-[#121317] border border-white/5 group hover:border-white/10 transition-all">
            <div className="w-11 h-11 rounded-xl bg-[#1c1d21] border border-white/10 flex items-center justify-center text-sm font-black text-white overflow-hidden relative shrink-0 cursor-pointer" onClick={() => document.getElementById('avatar-input')?.click()} title="Cambiar foto de perfil">
              {profileImage ? <img src={profileImage} className="w-full h-full object-cover" /> : (loggedInName?.[0] || 'U')}
              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity"><Camera className="w-3.5 h-3.5 text-white" /></div>
              <input type="file" id="avatar-input" className="hidden" accept="image/*" onChange={e => e.target.files?.[0] && handleUploadAvatar(e.target.files[0])} />
            </div>
            <div className="overflow-hidden flex-1 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <h4
                  onClick={() => role === 'tech' ? openModal('editTech') : openModal('editProfile')}
                  className="font-black text-white text-xs tracking-tight truncate uppercase leading-tight cursor-pointer hover:text-[#5d3cfe] transition-colors"
                  title="Editar Perfil"
                >
                  {loggedInName || 'Usuario'}
                </h4>
                <button
                  onClick={() => role === 'tech' ? openModal('editTech') : openModal('editProfile')}
                  className="text-[#8a879d] hover:text-[#5d3cfe] p-0.5 transition-colors shrink-0"
                  title="Editar Perfil"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded border leading-none ${roleConfig.badgeClass}`}>
                  {roleConfig.label}
                </span>
                <button
                  type="button"
                  onClick={() => (role === 'client' || role === 'tech') && setIsPlanModalOpen(true)}
                  className="text-[9px] font-bold uppercase tracking-wider truncate hover:underline text-left flex items-center gap-1"
                  style={{ color: planColor }}
                  title="Ver detalles de tu plan"
                >
                  <PlanBadgeIcon className="w-2.5 h-2.5 shrink-0" />
                  {planLabel}
                </button>
              </div>
            </div>
          </div>

          <nav className="space-y-0.5 flex-1">
            {role === 'client' && isFleetCoordinator && (<>
              <SBtn tab="fleet" icon={Globe} label="Control de Flota" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="dashboard" icon={Truck} label="Mis Vehículos" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="team" icon={Users} label="Conductores" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="quotes" icon={FileCheck2} label="Rutas y Órdenes" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="audit" icon={FileText} label="Combustible" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="chat" icon={MessageSquare} label="Chat de Flota" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="settings" icon={Settings} label="Ajustes" nav={navigateClient} cur={currentClientTab} />
            </>)}
            {role === 'client' && isBuildingCoordinator && (<>
              <SBtn tab="dashboard" icon={LayoutDashboard} label="Equipos Edificio" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="team" icon={Users} label="Técnicos Planta" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="ai" icon={BrainCircuit} label="Diagnóstico" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="quotes" icon={FileCheck2} label="Mantenimientos" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="inventory" icon={Package} label="Repuestos" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="warranties" icon={ShieldCheck} label="Garantías" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="audit" icon={FileText} label="Bitácora" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="chat" icon={MessageSquare} label="Chat Técnico" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="settings" icon={Settings} label="Ajustes" nav={navigateClient} cur={currentClientTab} />
            </>)}
            {role === 'client' && !isFleetCoordinator && !isBuildingCoordinator && (<>
              <SBtn tab="dashboard" icon={LayoutDashboard} label="Mis Equipos" nav={navigateClient} cur={currentClientTab} />
              {canAccessFleet && <SBtn tab="fleet" icon={Globe} label="Mi Flota" nav={navigateClient} cur={currentClientTab} />}
              {canAccessTeam && <SBtn tab="team" icon={Users} label="Mi Personal" nav={navigateClient} cur={currentClientTab} />}
              <SBtn tab="ai" icon={BrainCircuit} label="Diagnóstico" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="warranties" icon={ShieldCheck} label="Garantías" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="marketplace" icon={Store} label="Técnicos" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="quotes" icon={FileCheck2} label="Contratos" nav={navigateClient} cur={currentClientTab} />
              {canAccessAudit && <SBtn tab="audit" icon={FileText} label="Combustible" nav={navigateClient} cur={currentClientTab} />}
              {canAccessInventory && <SBtn tab="inventory" icon={Package} label="Repuestos" nav={navigateClient} cur={currentClientTab} />}
              <SBtn tab="subscriptions" icon={Star} label="Mi Plan" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="chat" icon={MessageSquare} label="Mensajes" nav={navigateClient} cur={currentClientTab} />
              <SBtn tab="settings" icon={Settings} label="Ajustes" nav={navigateClient} cur={currentClientTab} />
            </>)}
            {role === 'tech' && (<>
              <SBtn tab="received" icon={Inbox} label="Bandeja" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="bidding_market" icon={Layers} label="Trabajos" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="agenda" icon={CalendarDays} label="Agenda" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="wallet" icon={PieChart} label="Billetera" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="loyalty" icon={Star} label="Beneficios" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="inventory" icon={Package} label="Inventario" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="mantech_id" icon={ShieldCheck} label="Carnet QR" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="community" icon={Users} label="Comunidad" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="chat" icon={MessageSquare} label="Mensajes" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="subscriptions" icon={Zap} label="Mi Plan" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="profile" icon={User} label="Mi Perfil" nav={navigateTech} cur={currentTechTab} />
              <SBtn tab="settings" icon={Settings} label="Ajustes" nav={navigateTech} cur={currentTechTab} />
            </>)}
            {role === 'driver' && (<>
              <SBtn tab="cockpit" icon={Truck} label="Cabina" nav={navigateDriver} cur={currentDriverTab} />
              <SBtn tab="routes" icon={Navigation} label="Ruta GPS" nav={navigateDriver} cur={currentDriverTab} />
              <SBtn tab="inspection" icon={ClipboardCheck} label="Inspección" nav={navigateDriver} cur={currentDriverTab} />
              <SBtn tab="fuel" icon={Fuel} label="Combustible" nav={navigateDriver} cur={currentDriverTab} />
              <SBtn tab="chat" icon={MessageSquare} label="Despacho" nav={navigateDriver} cur={currentDriverTab} />
              <button onClick={() => openModal('editProfile')} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-[10px] font-black uppercase tracking-wider text-[#8a879d] hover:text-white hover:bg-white/5">
                <User className="w-4 h-4 shrink-0" />
                <span className="truncate">Mi Perfil</span>
              </button>
              <button onClick={() => window.dispatchEvent(new CustomEvent('mantech-open-security'))} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all text-[10px] font-black uppercase tracking-wider text-[#52ffac] hover:bg-[#52ffac]/10">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="truncate">Clave y PIN</span>
              </button>
            </>)}
            {role === 'admin' && (<>
              <SBtn tab="finance" icon={DollarSign} label="Finanzas" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="validator" icon={ShieldCheck} label="Validación" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="audit" icon={FileText} label="Historial" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="tickets" icon={MessageSquare} label="Soporte" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="ads" icon={Zap} label="Anuncios" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="logistics" icon={Truck} label="Flotas" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="users" icon={Users} label="Usuarios" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="inventory" icon={Package} label="Inventario" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="alerts" icon={BellRing} label="Alertas" nav={navigateAdmin} cur={currentAdminTab} red />
              <SBtn tab="settings" icon={Settings} label="Ajustes" nav={navigateAdmin} cur={currentAdminTab} red />
            </>)}
          </nav>
        </aside>

        {/* MAIN CONTENT */}
        <main className="flex-1 bg-[#0d0e12] p-4 sm:p-5 md:p-8 pb-[calc(8.5rem+env(safe-area-inset-bottom))] md:pb-8 overflow-y-auto custom-scrollbar relative">
          <div className="max-w-[1600px] mx-auto space-y-5 md:space-y-10">
            {children}
          </div>
        </main>
      </div>

      {/* MOBILE BOTTOM NAV */}
      <MobileBottomNav role={role} currentTab={currentActiveTab} onSelectTab={handleBottomTabSelect} onOpenMoreMenu={() => setIsMobileMenuOpen(true)} unreadCount={unreadCount} />
      <MobileQuickActionsFAB role={role} />

      {/* ── MOBILE BOTTOM SHEET ── */}
      {isMobileMenuOpen && (
        <div className="md:hidden fixed inset-0 z-[200] flex flex-col justify-end">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={() => setIsMobileMenuOpen(false)} />

          {/* Panel */}
          <div className="relative bg-[#121317] rounded-t-[1.75rem] border-t border-[#2a2b2f]/80 shadow-[0_-20px_60px_rgba(0,0,0,0.8)] overflow-y-auto" style={{ maxHeight: '80vh', animation: 'slideUp 0.25s cubic-bezier(0.32,0.72,0,1) forwards' }}>
            {/* Drag handle */}
            <div className="flex justify-center pt-3 pb-1"><div className="w-10 h-1 bg-white/15 rounded-full" /></div>

            {/* User header */}
            <div className="flex items-center gap-3 px-5 py-3.5 border-b border-white/5">
              <div className="w-10 h-10 rounded-xl bg-[#1c1d21] border border-white/10 flex items-center justify-center text-sm font-black text-white overflow-hidden shrink-0 cursor-pointer" onClick={() => document.getElementById('avatar-mob')?.click()} title="Cambiar foto de perfil">
                {profileImage ? <img src={profileImage} className="w-full h-full object-cover" /> : (loggedInName?.[0] || 'U')}
                <input type="file" id="avatar-mob" className="hidden" accept="image/*" onChange={e => e.target.files?.[0] && handleUploadAvatar(e.target.files[0])} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h4
                    onClick={() => { setIsMobileMenuOpen(false); role === 'tech' ? openModal('editTech') : openModal('editProfile'); }}
                    className="font-black text-white text-sm uppercase tracking-tight truncate leading-tight cursor-pointer hover:text-[#5d3cfe] transition-colors"
                  >
                    {loggedInName || 'Usuario'}
                  </h4>
                  <button
                    onClick={() => { setIsMobileMenuOpen(false); role === 'tech' ? openModal('editTech') : openModal('editProfile'); }}
                    className="text-[#6b697e] hover:text-[#5d3cfe] p-1 transition-colors shrink-0"
                    title="Editar Perfil"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border leading-none ${roleConfig.badgeClass}`}>
                    {roleConfig.label}
                  </span>
                  <span className="text-[9px] font-bold uppercase tracking-wider" style={{ color: planColor }}>
                    {planLabel}
                  </span>
                  {(role === 'driver' || !!userData?.companyId) && (
                    <button
                      onClick={() => { setIsMobileMenuOpen(false); window.dispatchEvent(new CustomEvent('mantech-open-security')); }}
                      className="text-[8px] font-black uppercase px-2 py-0.5 rounded bg-[#52ffac]/15 text-[#52ffac] border border-[#52ffac]/30"
                    >
                      Clave y PIN
                    </button>
                  )}
                </div>
              </div>
              <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 rounded-xl bg-white/5 text-[#474556] hover:text-white transition-colors"><X className="w-4 h-4" /></button>
            </div>

            {/* Featured AI Assistant Banner */}
            {role !== 'admin' && (
              <div className="px-4 pt-3 pb-1">
                <button
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    openModal('chatbot');
                  }}
                  className="w-full flex items-center justify-between p-3.5 bg-gradient-to-r from-[#5d3cfe]/20 via-[#5d3cfe]/10 to-[#52ffac]/15 border border-[#5d3cfe]/40 hover:border-[#5d3cfe] rounded-2xl active:scale-98 transition-all shadow-lg text-left group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-[#5d3cfe] to-[#52ffac] flex items-center justify-center text-white shadow-md shadow-[#5d3cfe]/30 shrink-0">
                      <BrainCircuit className="w-5 h-5 text-white" />
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <h4 className="text-xs font-black uppercase text-white tracking-wider">
                          Asesor MantechPro 24/7
                        </h4>
                        <span className="px-1.5 py-0.5 rounded-full text-[8px] font-black uppercase bg-[#52ffac]/20 text-[#52ffac]">
                          En Línea
                        </span>
                      </div>
                      <p className="text-[10px] text-[#8e8d9a] font-bold mt-0.5">
                        Consultas técnicas, contratos y cotizaciones
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#8e8d9a] group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
                </button>
              </div>
            )}

            {/* Grid of tiles */}
            <div className="px-3 pt-2 pb-1">
              {role === 'client' && isFleetCoordinator && (
                <>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="fleet" icon={Globe} label="Mi Flota" nav={navigateClient} cur={currentClientTab} color="#f59e0b" />
                    <STile tab="dashboard" icon={Truck} label="Vehículos" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="team" icon={Users} label="Conductores" nav={navigateClient} cur={currentClientTab} color="#52ffac" />
                    <STile tab="quotes" icon={FileCheck2} label="Rutas" nav={navigateClient} cur={currentClientTab} />
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 mb-1.5">
                    <STile tab="audit" icon={FileText} label="Combustible" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="chat" icon={MessageSquare} label="Chat Flota" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="settings" icon={Settings} label="Ajustes" nav={navigateClient} cur={currentClientTab} />
                  </div>
                </>
              )}
              {role === 'client' && isBuildingCoordinator && (
                <>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="dashboard" icon={LayoutDashboard} label="Equipos" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="team" icon={Users} label="Técnicos" nav={navigateClient} cur={currentClientTab} color="#52ffac" />
                    <STile tab="ai" icon={BrainCircuit} label="Diagnóstico" nav={navigateClient} cur={currentClientTab} color="#52ffac" />
                    <STile tab="quotes" icon={FileCheck2} label="Preventivos" nav={navigateClient} cur={currentClientTab} />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="inventory" icon={Package} label="Repuestos" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="warranties" icon={ShieldCheck} label="Garantías" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="audit" icon={FileText} label="Bitácora" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="chat" icon={MessageSquare} label="Mensajes" nav={navigateClient} cur={currentClientTab} />
                  </div>
                </>
              )}
              {role === 'client' && !isFleetCoordinator && !isBuildingCoordinator && (
                <>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="dashboard" icon={LayoutDashboard} label="Equipos" nav={navigateClient} cur={currentClientTab} />
                    {canAccessTeam && <STile tab="team" icon={Users} label="Personal" nav={navigateClient} cur={currentClientTab} color="#52ffac" />}
                    <STile tab="ai" icon={BrainCircuit} label="Diagnóstico" nav={navigateClient} cur={currentClientTab} color="#52ffac" />
                    <STile tab="warranties" icon={ShieldCheck} label="Garantías" nav={navigateClient} cur={currentClientTab} />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="quotes" icon={FileCheck2} label="Contratos" nav={navigateClient} cur={currentClientTab} />
                    {canAccessInventory && <STile tab="inventory" icon={Package} label="Repuestos" nav={navigateClient} cur={currentClientTab} />}
                    <STile tab="subscriptions" icon={Star} label="Mi Plan" nav={navigateClient} cur={currentClientTab} color="#f59e0b" />
                    <STile tab="chat" icon={MessageSquare} label="Mensajes" nav={navigateClient} cur={currentClientTab} />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    {canAccessFleet && <STile tab="fleet" icon={Globe} label="Mi Flota" nav={navigateClient} cur={currentClientTab} />}
                    {canAccessAudit && <STile tab="audit" icon={FileText} label="Combustible" nav={navigateClient} cur={currentClientTab} />}
                    <STile tab="marketplace" icon={Store} label="Técnicos" nav={navigateClient} cur={currentClientTab} />
                    <STile tab="settings" icon={Settings} label="Ajustes" nav={navigateClient} cur={currentClientTab} />
                  </div>
                </>
              )}
              {role === 'tech' && (
                <>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="received" icon={Inbox} label="Bandeja" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="bidding_market" icon={Layers} label="Trabajos" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="agenda" icon={CalendarDays} label="Agenda" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="wallet" icon={PieChart} label="Billetera" nav={navigateTech} cur={currentTechTab} color="#52ffac" />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="loyalty" icon={Star} label="Beneficios" nav={navigateTech} cur={currentTechTab} color="#f59e0b" />
                    <STile tab="inventory" icon={Package} label="Inventario" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="mantech_id" icon={ShieldCheck} label="Carnet QR" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="community" icon={Users} label="Comunidad" nav={navigateTech} cur={currentTechTab} />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="chat" icon={MessageSquare} label="Mensajes" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="subscriptions" icon={Zap} label="Mi Plan" nav={navigateTech} cur={currentTechTab} color="#f59e0b" />
                    <STile tab="profile" icon={User} label="Perfil" nav={navigateTech} cur={currentTechTab} />
                    <STile tab="settings" icon={Settings} label="Ajustes" nav={navigateTech} cur={currentTechTab} />
                  </div>
                </>
              )}
              {role === 'driver' && (
                <>
                  <div className="grid grid-cols-5 gap-1.5 mb-1.5">
                    <STile tab="cockpit" icon={Truck} label="Cabina" nav={navigateDriver} cur={currentDriverTab} color="#f59e0b" />
                    <STile tab="routes" icon={Navigation} label="Ruta GPS" nav={navigateDriver} cur={currentDriverTab} color="#00d2ff" />
                    <STile tab="inspection" icon={ClipboardCheck} label="Inspección" nav={navigateDriver} cur={currentDriverTab} color="#818cf8" />
                    <STile tab="fuel" icon={Fuel} label="Combustible" nav={navigateDriver} cur={currentDriverTab} color="#52ffac" />
                    <STile tab="chat" icon={MessageSquare} label="Despacho" nav={navigateDriver} cur={currentDriverTab} />
                  </div>
                </>
              )}
              {role === 'admin' && (
                <>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="finance" icon={DollarSign} label="Finanzas" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="validator" icon={ShieldCheck} label="Validación" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="audit" icon={FileText} label="Historial" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="tickets" icon={MessageSquare} label="Soporte" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="ads" icon={Zap} label="Anuncios" nav={navigateAdmin} cur={currentAdminTab} color="#f59e0b" />
                    <STile tab="logistics" icon={Truck} label="Flotas" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="users" icon={Users} label="Usuarios" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="inventory" icon={Package} label="Inventario" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 mb-1.5">
                    <STile tab="alerts" icon={BellRing} label="Alertas" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                    <STile tab="settings" icon={Settings} label="Ajustes" nav={navigateAdmin} cur={currentAdminTab} color="#e11d48" />
                  </div>
                </>
              )}
            </div>

            {/* Support & Logout */}
            <div className="mx-3 mb-2 mt-1 border-t border-white/5 pt-2 space-y-1" style={{ paddingBottom: 'max(env(safe-area-inset-bottom),1rem)' }}>
              <button onClick={() => { setIsMobileMenuOpen(false); onShowSupport(); }} className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-[#8a879d] hover:text-white hover:bg-white/5 transition-all">
                <div className="flex items-center gap-3"><HelpCircle className="w-4 h-4 text-[#5d3cfe]" /><span className="text-[11px] font-black uppercase tracking-widest">Centro de Ayuda y Soporte</span></div>
                <ChevronRight className="w-4 h-4 opacity-30" />
              </button>
              <button onClick={() => { logout(); setIsMobileMenuOpen(false); }} className="w-full flex items-center justify-between px-4 py-2.5 rounded-xl text-[#474556] hover:text-rose-400 hover:bg-rose-500/5 transition-all">
                <div className="flex items-center gap-3"><LogOut className="w-4 h-4" /><span className="text-[11px] font-black uppercase tracking-widest">{t('exit', 'Cerrar Sesión')}</span></div>
                <ChevronRight className="w-4 h-4 opacity-30" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE INFORMACIÓN DEL PLAN ACTUAL */}
      {isPlanModalOpen && (role === 'client' || role === 'tech') && (
        <div
          className="fixed inset-0 z-[700] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-fade-in"
          onClick={() => setIsPlanModalOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[88vh] bg-[#121317] border border-white/10 rounded-[1.75rem] overflow-hidden shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header fijo */}
            <div
              className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3 shrink-0"
              style={{ background: `linear-gradient(135deg, ${planColor}18, rgba(18,19,23,0.95))` }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 shadow-lg"
                  style={{ borderColor: `${planColor}45`, background: `${planColor}18`, color: planColor }}
                >
                  <PlanBadgeIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <span className="text-[9px] font-black uppercase tracking-widest block leading-tight" style={{ color: planColor }}>
                    Tu Plan Actual
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-white uppercase tracking-tight truncate leading-tight">
                    {currentPlanDetails.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsPlanModalOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-[#c8c4d9] hover:text-white transition-all shrink-0"
                aria-label="Cerrar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body con scroll limpio */}
            <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
              {/* Estado + Precio */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-[#181920] border border-white/5 space-y-0.5">
                  <span className="text-[9px] font-black uppercase tracking-widest text-[#8a879d] block">Tarifa Mensual</span>
                  <p className="text-base sm:text-lg font-black text-white">{currentPlanDetails.price}</p>
                </div>
                <div className="p-3 rounded-2xl bg-[#181920] border border-white/5 space-y-0.5">
                  <span className="text-[9px] font-black uppercase tracking-widest text-[#8a879d] block">Estado</span>
                  {isGracePeriod ? (
                    <p className="text-xs font-black uppercase text-rose-400 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" /> Gracia ({graceDaysRemaining ?? 1}d)
                    </p>
                  ) : subscription.status === 'pending_payment_verification' ? (
                    <p className="text-xs font-black uppercase text-amber-400 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" /> Verificando Pago
                    </p>
                  ) : subscription.status === 'expired' && subscription.previousPlanId ? (
                    <p className="text-xs font-black uppercase text-amber-300">Degradado a Base</p>
                  ) : (
                    <p className="text-xs font-black uppercase text-[#52ffac] flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Activo
                    </p>
                  )}
                </div>
              </div>

              {/* Fecha de corte (solo si es plan de pago) */}
              {((role === 'client' && activePlan !== 'plan-free') || (role === 'tech' && activePlan !== 'plan-basic')) && subscription.nextBillingDate && (
                <div className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between gap-2 text-xs ${
                  isGracePeriod
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-white/[0.03] border-white/10 text-[#c8c4d9]'
                }`}>
                  <div className="flex items-center gap-2 font-bold min-w-0">
                    <Calendar className="w-4 h-4 shrink-0" style={{ color: planColor }} />
                    <span className="truncate">
                      {isGracePeriod ? 'Venció:' : 'Próximo corte:'}{' '}
                      <strong className="text-white">
                        {new Date(subscription.nextBillingDate).toLocaleDateString('es-PA', { day: '2-digit', month: 'long', year: 'numeric' })}
                      </strong>
                    </span>
                  </div>
                  {isGracePeriod ? (
                    <span className="text-[10px] font-black uppercase text-rose-400 shrink-0">
                      Quedan {graceDaysRemaining ?? 1}d
                    </span>
                  ) : daysUntilExpiration !== null && daysUntilExpiration >= 0 ? (
                    <span className="text-[10px] font-black uppercase text-[#52ffac] shrink-0">
                      {daysUntilExpiration} días
                    </span>
                  ) : null}
                </div>
              )}

              <p className="text-xs text-[#c8c4d9] leading-snug">{currentPlanDetails.summary}</p>

              {/* Beneficios incluidos */}
              <div className="space-y-1.5">
                <span className="text-[9px] font-black uppercase tracking-widest text-[#8a879d] block">
                  Beneficios incluidos en tu plan
                </span>
                <ul className="space-y-1.5 bg-[#0d0e12] border border-white/5 rounded-2xl p-3.5">
                  {currentPlanDetails.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs font-semibold text-white/90 leading-snug">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#52ffac] shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <p className="text-[10px] text-[#8a879d] leading-snug">
                Nota: Los planes mensuales incluyen <b>3 días de gracia</b> tras la fecha de corte antes de pasar automáticamente al plan base sin borrar tus registros.
              </p>
            </div>

            {/* Footer fijo con botones siempre visibles */}
            <div className="px-5 py-3.5 border-t border-white/10 bg-[#14151a] flex flex-col sm:flex-row gap-2.5 shrink-0">
              {!isHiredCoordinator && (
                <button
                  type="button"
                  onClick={() => {
                    setIsPlanModalOpen(false);
                    if (role === 'client') navigateClient('subscriptions');
                    else if (role === 'tech') navigateTech('subscriptions');
                  }}
                  className="flex-1 py-2.5 px-4 bg-[#5d3cfe] hover:brightness-110 text-white rounded-xl text-[10px] font-black uppercase tracking-widest shadow-lg shadow-[#5d3cfe]/25 transition-all active:scale-95"
                >
                  {isGracePeriod ? 'Renovar Plan Ahora ➔' : 'Gestionar / Cambiar Plan ➔'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsPlanModalOpen(false)}
                className="py-2.5 px-5 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        @keyframes slideUp {
          from { transform: translateY(100%); }
          to { transform: translateY(0); }
        }
        .bg-white\/8 { background-color: rgba(255,255,255,0.08); }
      `}</style>
    </div>
  );
}

