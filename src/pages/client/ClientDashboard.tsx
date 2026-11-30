import React, { useState } from 'react';
import { Asset, MaintenanceReminder, JobRequest, InventoryItem, UserSubscription, TechCategory, ChatMessage, TechProfile } from '../../types';
import AssetIntelligentCard from '../../components/AssetIntelligentCard';
import FuelAuditModule from '../../components/FuelAuditModule';
import HomeEmergencySOS from '../../components/HomeEmergencySOS';
import VerticalDashboard from '../../components/VerticalDashboard';
import Skeleton from '../../components/Skeleton';
import {
  Search, ChevronLeft, ChevronRight, LayoutDashboard, Trash2, Check, Download,
  Truck, CheckCircle2, AlertTriangle, Globe, BrainCircuit, ShieldCheck, Layers, Package,
  Store, FileCheck2, FileText, Star, MessageSquare, ArrowRight, Video, MapPin, Activity, Shield,
  Users, PieChart, Building2, ShieldAlert, Fuel, History, Calendar, Clock, Timer, X, Plus, Zap, DollarSign, ListChecks, Pencil
} from 'lucide-react';
import FleetDashboard from '../../components/FleetDashboard';
import DiagnosticAIView from '../../components/DiagnosticAIView';
import WarrantyVaultModule from '../../components/WarrantyVaultModule';
import InventoryModule from '../../components/InventoryModule';
import SubscriptionModule from '../../components/SubscriptionModule';
import SupportChatWidget from '../../components/SupportChatWidget';
import MantechIDModule from '../../components/MantechIDModule';
import TechnicianRadar from '../../components/TechnicianRadar';
import MarketingBanner from '../../components/MarketingBanner';
import EnterpriseTeamManager from '../../components/EnterpriseTeamManager';
import * as XLSX from 'xlsx';
import { downloadWorkbookAsExcel } from '../../utils/pdfExport';
import { useTranslation } from 'react-i18next';
import { PayPalButtons } from "@paypal/react-paypal-js";
import { doc, setDoc, deleteDoc, updateDoc, collection, addDoc, serverTimestamp, query, where, onSnapshot, orderBy } from 'firebase/firestore';
import { db } from '../../firebase';
import { toast } from 'react-hot-toast';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useUI } from '../../context/UIContext';
import { useBusinessLogic } from '../../hooks/useBusinessLogic';

export default function ClientDashboard() {
  const { t, i18n } = useTranslation();
  const { userData, subscription, user, loggedInName, logout, daysUntilExpiration, graceDaysRemaining } = useAuth();
  const { assets, requests, reminders, inventory, technicians, isDataLoading } = useData();
  const { tabs, setTab, openModal, focusedAssetId, setFocusedAssetId } = useUI();
  const business = useBusinessLogic();

  const clientTab = tabs.client;
  const assetPageSize = 6;

  const [assetSearchQuery, setAssetSearchQuery] = useState('');
  const [assetCurrentPage, setAssetCurrentPage] = useState(1);
  const [selectedDashboardIds, setSelectedDashboardIds] = useState<string[]>([]);
  const [marketFilter, setMarketFilter] = useState<TechCategory | 'all'>('all');
  const [marketViewMode, setMarketViewMode] = useState<'list' | 'radar' | 'bidding'>('list');
  const [activeChatRequestId, setActiveChatRequestId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [marketSearchQuery, setMarketSearchQuery] = useState('');
  const [requiredVerificationLevel, setRequiredVerificationLevel] = useState<number>(1);
  const [isHomeSOSOpen, setIsHomeSOSOpen] = useState(false);
  const [minRatingFilter, setMinRatingFilter] = useState<number>(0);

  // Enfocar y desplazar al equipo cuando el usuario abre la app desde una notificación
  React.useEffect(() => {
    if (!focusedAssetId || clientTab !== 'dashboard') return;
    const assetIdx = assets.findIndex(a => a.id === focusedAssetId);
    if (assetIdx === -1) return;

    if (assetSearchQuery) setAssetSearchQuery('');
    const targetPage = Math.floor(assetIdx / assetPageSize) + 1;
    if (assetCurrentPage !== targetPage) setAssetCurrentPage(targetPage);

    let attempts = 0;
    const scrollInterval = window.setInterval(() => {
      attempts++;
      const el = document.getElementById(`asset-card-${focusedAssetId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        window.clearInterval(scrollInterval);
      } else if (attempts >= 15) {
        window.clearInterval(scrollInterval);
      }
    }, 120);

    const clearHighlightTimer = window.setTimeout(() => {
      setFocusedAssetId(null);
    }, 10000);

    return () => {
      window.clearInterval(scrollInterval);
      window.clearTimeout(clearHighlightTimer);
    };
  }, [focusedAssetId, clientTab, assets, assetPageSize]);

  // Función para normalizar texto (quitar acentos) para comparaciones precisas
  const normalizeText = (text: string) =>
    text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, '_');

  const categories = [
    { id: 'all', label: 'Todos' },
    { id: 'mecanico', label: 'Mecánico' },
    { id: 'tecnico_ac', label: 'Técnico A/C' },
    { id: 'electricista', label: 'Electricista' },
    { id: 'informatico', label: 'Informático' },
    { id: 'plomero', label: 'Plomero' },
    { id: 'especialista_solar', label: 'Energía Solar' },
    { id: 'ascensores', label: 'Ascensores' },
    { id: 'contra_incendio', label: 'Sist. Incendio' },
    { id: 'refrigeracion', label: 'Refrigeración' },
    { id: 'plantas_electricas', label: 'Plantas Eléc.' },
    { id: 'jardineria', label: 'Jardinería' },
    { id: 'piscinas', label: 'Piscinas' },
    { id: 'domotica', label: 'Smart Home' },
    { id: 'lavado_muebles', label: 'Lavado Muebles' },
    { id: 'albanileria', label: 'Albañilería' },
    { id: 'limpieza', label: 'Limpieza' },
    { id: 'reparacion_hogar', label: 'Reparación Hogar' },
    { id: 'entrenador', label: 'Entrenador' },
    { id: 'masajista', label: 'Masajista' },
    { id: 'chef', label: 'Chef Privado' },
    { id: 'fotografo', label: 'Fotógrafo' },
    { id: 'mascotas', label: 'Mascotas' },
    { id: 'legal', label: 'Legal' },
    { id: 'contabilidad', label: 'Contabilidad' }
  ];

  const filteredTechnicians = technicians.filter(t => {
    const matchesCategory = marketFilter === 'all' || 
      (t.category && normalizeText(t.category) === marketFilter) ||
      (t.secondaryCategories && t.secondaryCategories.some(sc => normalizeText(sc) === marketFilter));

    // Búsqueda Inteligente: Incluye nombre, título, ubicación y CATEGORÍA (principal y secundarias)
    const searchTerm = marketSearchQuery.toLowerCase();
    const matchesSearch =
      (t.name?.toLowerCase() || '').includes(searchTerm) ||
      (t.title?.toLowerCase() || '').includes(searchTerm) ||
      (t.location?.toLowerCase() || '').includes(searchTerm) ||
      (t.category?.toLowerCase() || '').includes(searchTerm.replace('é','e').replace('á','a')) ||
      (t.secondaryCategories?.some(sc => sc.toLowerCase().includes(searchTerm.replace('é','e').replace('á','a'))) || false);

    const matchesLevel = (t.verificationLevel || 1) >= requiredVerificationLevel;
    const matchesRating = (t.rating || 0) >= minRatingFilter;
    return matchesCategory && matchesSearch && matchesLevel && matchesRating;
  }).sort((a, b) => {
    // Prioridad Marketplace según plan del técnico: Partner Élite (TOP 1) > Técnico Pro (Destacado) > Standard
    const rank = (p?: string) => (p === 'enterprise' ? 3 : p === 'pro' ? 2 : 1);
    const planDiff = rank(b.plan) - rank(a.plan);
    if (planDiff !== 0) return planDiff;
    return (b.rating || 0) - (a.rating || 0);
  });

  const handleFindExpertForAsset = (asset: Asset) => {
    const reqLevel = asset.riskLevel === 'high' ? 3 : (asset.riskLevel === 'medium' ? 2 : 1);
    setRequiredVerificationLevel(reqLevel);
    setTab('client', 'marketplace');
  };

  const requestsWithChat = requests.filter(r => ['quoted', 'accepted', 'executing', 'completed', 'rated'].includes(r.status));

  React.useEffect(() => {
    if (!activeChatRequestId && requestsWithChat.length > 0) {
      setActiveChatRequestId(requestsWithChat[0].id);
    }
  }, [requestsWithChat, activeChatRequestId]);

  React.useEffect(() => {
    if (!activeChatRequestId) {
      setChatMessages([]);
      return;
    }
    const q = query(
      collection(db, "messages"),
      where("requestId", "==", activeChatRequestId),
      orderBy("timestamp", "asc")
    );
    return onSnapshot(
      q, 
      (snap) => {
        setChatMessages(snap.docs.map(d => ({ id: d.id, ...d.data(), timestamp: d.data().timestamp?.toDate?.()?.toISOString() || new Date().toISOString() })) as ChatMessage[]);
      },
      (err) => console.warn("Client chat messages error:", err)
    );
  }, [activeChatRequestId]);

  const activeRequestForChat = requests.find(r => r.id === activeChatRequestId);

  // --- MOTOR DE INTENCIONES PERSISTENTES (CONVERSIÓN DIRECTA) ---
  React.useEffect(() => {
    const intentStr = localStorage.getItem('mantech_intent');
    if (intentStr && !isDataLoading) {
      try {
        const intent = JSON.parse(intentStr);
        localStorage.removeItem('mantech_intent');

        toast(`Activando: ${intent.title || 'Protocolo Mantech'}`, {
          icon: '⚙️',
          duration: 6000,
          style: { background: '#121317', color: '#fff', border: '1px solid #5d3cfe' }
        });

        // 1. Manejo de Promociones y Diagnósticos
        if (intent.type === 'promo_reservation' || intent.type === 'diag_request') {
          if (intent.id === 'hvac_promo' || intent.cat === 'tecnico_ac') {
             setMarketFilter('tecnico_ac');
             setTab('client', 'marketplace');
          } else if (intent.id === 'fleet_diag') {
             setTab('client', 'fleet');
          } else if (intent.cat === 'plomero') {
             setMarketFilter('plomero');
             setTab('client', 'marketplace');
          }
        }

        // 2. Manejo de Calculadora ROI (Upgrade)
        if (intent.type === 'plan_upgrade') {
          setTab('client', 'subscriptions');
          toast.success("Inicie su Plan Enterprise para maximizar el ahorro calculado.");
        }

        // 3. Manejo de Bóveda de Garantías
        if (intent.type === 'warranty_vault') {
          setTab('client', 'warranties');
        }

      } catch (e) {
        console.error("Error procesando intención de marketing:", e);
      }
    }
  }, [isDataLoading, setTab]);

  const getStatusLabel = (s: string) => {
    const map: any = {
      pending: 'SOLICITADO',
      quoted: 'COTIZADO',
      accepted: 'FONDO EN CUSTODIA',
      executing: 'EN EJECUCIÓN',
      completed: 'POR CALIFICAR',
      rated: 'FINALIZADO',
      rejected: 'DENEGADO',
      disputed: 'BAJO AUDITORÍA',
      cancelled: 'ANULADO',
      pending_verification: 'VERIFICANDO PAGO'
    };
    return map[s] || s.toUpperCase();
  };

  const planLimits = {
    maxAssets: subscription.planId === 'plan-enterprise' ? 9999 : (subscription.planId === 'plan-pro' ? 25 : (subscription.planId === 'plan-basic' ? 10 : 5)),
    fleet: subscription.planId === 'plan-enterprise' ? 'full' : (subscription.planId === 'plan-pro' || subscription.planId === 'plan-basic' ? 'lite' : 'none'),
    diag: subscription.planId === 'plan-enterprise' ? 'auto' : (subscription.planId === 'plan-pro' ? 'assisted' : 'manual'),
  };

  const [overrideSubRole, setOverrideSubRole] = useState<'fleet_coordinator' | 'building_coordinator' | null | undefined>(() => {
    try {
      const saved = localStorage.getItem('mantech_active_subrole');
      if (saved === 'fleet_coordinator' || saved === 'building_coordinator') return saved;
      if (saved === 'owner') return null;
    } catch (_) {}
    return undefined;
  });

  const subRole: 'fleet_coordinator' | 'building_coordinator' | null =
    overrideSubRole !== undefined ? overrideSubRole : (userData?.subRole || null);

  const canUseFuelAudit = subscription.planId === 'plan-pro' || subscription.planId === 'plan-enterprise' || (subRole === 'fleet_coordinator' && Boolean(userData?.companyId));

  const handleSwitchSubRole = async (newSubRole: 'fleet_coordinator' | 'building_coordinator' | null) => {
    setOverrideSubRole(newSubRole);
    try {
      localStorage.setItem('mantech_active_subrole', newSubRole || 'owner');
    } catch (_) {}

    if (user?.uid) {
      setDoc(
        doc(db, 'users', user.uid),
        { uid: user.uid, subRole: newSubRole },
        { merge: true }
      ).catch(err => console.warn('Aviso sincronizando subRole:', err));
    }

    if (newSubRole === 'fleet_coordinator') {
      setTab('client', 'fleet');
      toast.success('🚛 Espacio de Coordinador de Flota activado.');
    } else if (newSubRole === 'building_coordinator') {
      setTab('client', 'dashboard');
      toast.success('🏢 Espacio de Coordinador de Edificio (PH) activado.');
    } else {
      setTab('client', 'dashboard');
      toast.success('👑 Vista de Gerencia General (Dueño) restaurada.');
    }
  };

  return (
    <div className="space-y-10 animate-fade-in">
      {/* Banner de Espacio de Coordinador (Flota o Edificio) */}
      {subRole && (
        <div className={`p-4 sm:p-5 rounded-3xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
          subRole === 'fleet_coordinator'
            ? 'bg-amber-500/10 border-amber-500/30'
            : 'bg-[#52ffac]/10 border-[#52ffac]/30'
        }`}>
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
              subRole === 'fleet_coordinator' ? 'bg-amber-500 text-black' : 'bg-[#52ffac] text-black'
            }`}>
              {subRole === 'fleet_coordinator' ? <Truck className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
            </div>
            <div>
              <h4 className="text-xs sm:text-sm font-black text-white uppercase tracking-tight">
                {subRole === 'fleet_coordinator'
                  ? '🚛 Espacio Exclusivo: Coordinador de Flota Logística'
                  : '🏢 Espacio Exclusivo: Coordinador de Edificio / Planta (PH)'}
              </h4>
              <p className="text-[10px] text-[#c8c4d9] font-bold">
                {subRole === 'fleet_coordinator'
                  ? 'Viendo únicamente vehículos de flota, rutas GPS, combustible y lote de conductores.'
                  : 'Viendo únicamente infraestructura del edificio, preventivos, repuestos y cuadrilla técnica interna.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-center">
            <button
              onClick={() => setTab('client', 'team')}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-[10px] font-black uppercase tracking-wider"
            >
              {subRole === 'fleet_coordinator' ? '+ Lote Conductores' : '+ Lote Técnicos'}
            </button>
            {!userData?.companyId && (
              <button
                onClick={() => handleSwitchSubRole(null)}
                className="px-3.5 py-2 rounded-xl bg-[#5d3cfe] text-white text-[10px] font-black uppercase tracking-wider"
              >
                Volver a Dueño
              </button>
            )}
          </div>
        </div>
      )}

      {/* Banner Período de Gracia (3 días antes de degradar a Gratis) */}
      {subscription.status === 'grace_period' && subscription.planId !== 'plan-free' && (
        <div className="bg-rose-600/15 border border-rose-500/40 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xl">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-rose-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-rose-600/30 shrink-0">
                 <ShieldAlert className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">
                   Período de Gracia Activo — {graceDaysRemaining ?? 1} {(graceDaysRemaining ?? 1) === 1 ? 'día restante' : 'días restantes'}
                 </h4>
                 <p className="text-[10px] text-rose-300 font-bold uppercase tracking-wider mt-1">
                    Tu mensualidad venció. Si no renuevas antes del cierre de los 3 días de gracia, tu cuenta pasará automáticamente a Plan Gratis (máx. 5 activos).
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('client', 'subscriptions')}
             className="px-6 py-3 bg-rose-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Renovar Ahora ➔
           </button>
        </div>
      )}

      {/* Banner Cuenta Degradada a Plan Gratis */}
      {subscription.status === 'expired' && subscription.planId === 'plan-free' && subscription.previousPlanId && (
        <div className="bg-amber-500/10 border border-amber-500/30 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-amber-500/20 border border-amber-500/30 rounded-2xl flex items-center justify-center text-amber-400 shrink-0">
                 <Clock className="w-6 h-6" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">Cuenta Degradada a Plan Gratis</h4>
                 <p className="text-[10px] text-amber-200/80 font-bold mt-1">
                    Finalizaron los 3 días de gracia sin renovación. Tus equipos se mantienen guardados; reactiva tu plan para recuperar Flota, Combustible IA y Personal.
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('client', 'subscriptions')}
             className="px-6 py-3 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Reactivar Plan ➔
           </button>
        </div>
      )}

      {/* Alerta de Facturación Próxima */}
      {subscription.status === 'active' && daysUntilExpiration !== null && daysUntilExpiration <= 3 && daysUntilExpiration >= 0 && subscription.planId !== 'plan-free' && (
        <div className="bg-rose-500/10 border border-rose-500/30 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xl animate-pulse">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-rose-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-rose-600/20 shrink-0">
                 <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">Acceso Premium por Expirar</h4>
                 <p className="text-[9px] text-rose-400 font-black uppercase tracking-widest mt-1">
                    Su suscripción vence en <span className="text-white underline">{daysUntilExpiration === 0 ? 'menos de 24 horas' : `${daysUntilExpiration} días`}</span>. Evite entrar en período de gracia.
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('client', 'subscriptions')}
             className="px-6 py-3 bg-rose-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Renovar Ahora ➔
           </button>
        </div>
      )}

      {clientTab === 'dashboard' && (
        <div className="space-y-10">
          <MarketingBanner placement="client" />
          <header className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6">
             <div>
                <h1 className="text-4xl font-black text-white tracking-tighter uppercase leading-none">Mi <span className="text-[#5d3cfe]">Portafolio</span></h1>
                <p className="text-[#c8c4d9] font-medium mt-3 italic opacity-60">Gestión activa de activos en Panamá.</p>
             </div>
             <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                <div className="relative flex-1 md:w-64">
                   <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#474556]" />
                   <input
                     type="text"
                     placeholder="Buscar equipo..."
                     value={assetSearchQuery}
                     onChange={(e) => { setAssetSearchQuery(e.target.value); setAssetCurrentPage(1); }}
                     className="w-full bg-[#121317] border border-[#2a2b2f] rounded-2xl py-3 pl-12 pr-6 text-xs text-white focus:border-[#5d3cfe] outline-none transition-all"
                   />
                </div>
                {assets.length > 0 && (
                  <button
                    onClick={() => {
                      const visibleIds = assets
                        .filter(a => a.name.toLowerCase().includes(assetSearchQuery.toLowerCase()) || a.licensePlate?.toLowerCase().includes(assetSearchQuery.toLowerCase()))
                        .map(a => a.id);
                      if (selectedDashboardIds.length === visibleIds.length && visibleIds.length > 0) {
                        setSelectedDashboardIds([]);
                      } else {
                        setSelectedDashboardIds(visibleIds);
                      }
                    }}
                    className={`px-5 py-3.5 rounded-2xl text-[10px] font-black uppercase tracking-widest border transition-all flex items-center gap-2 shrink-0 ${
                      selectedDashboardIds.length > 0
                        ? 'bg-[#5d3cfe]/20 border-[#5d3cfe] text-white'
                        : 'bg-[#121317] border-[#2a2b2f] text-[#c8c4d9] hover:border-white/20'
                    }`}
                  >
                    <ListChecks className="w-4 h-4 text-[#52ffac]" />
                    {selectedDashboardIds.length > 0 ? `Deseleccionar (${selectedDashboardIds.length})` : 'Seleccionar Lote'}
                  </button>
                )}
                {selectedDashboardIds.length > 0 && (
                  <button
                    onClick={() => openModal('confirmation', {
                      confTitle: "Eliminar Activos en Lote",
                      confMessage: `¿Estás seguro de eliminar permanentemente ${selectedDashboardIds.length} activo(s) seleccionados? Esta acción borrará los registros de la base de datos.`,
                      confType: 'danger',
                      onConfConfirm: async () => {
                        await business.handleBulkDeleteAssets(selectedDashboardIds);
                        setSelectedDashboardIds([]);
                      }
                    })}
                    className="px-6 py-3.5 bg-rose-600 hover:bg-rose-500 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-2xl shadow-rose-600/30 transition-all flex items-center gap-2 shrink-0 animate-fade-in"
                  >
                    <Trash2 className="w-4 h-4" /> Eliminar Lote ({selectedDashboardIds.length})
                  </button>
                )}
                <button onClick={() => openModal('asset')} className="px-8 py-3.5 bg-[#5d3cfe] text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-2xl shadow-[#5d3cfe]/20 transition-all hover:scale-105 active:scale-95 shrink-0">+ Registrar</button>
             </div>
          </header>

          {isDataLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
               {[1,2,3].map(i => <Skeleton key={i} className="h-64" />)}
            </div>
          ) : (
            <div className="space-y-12">
              {/* Bienvenido Banner Movido Arriba */}
              <VerticalDashboard
                assets={assets}
                requests={requests}
                userName={userData?.name || 'Usuario'}
                onSeeAll={() => {
                  setTab('client', 'dashboard');
                  setTimeout(() => {
                    const el = document.getElementById('assets-portfolio-grid');
                    if (el) {
                      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }, 80);
                }}
                onOpenAssetReport={(asset) => openModal('engineeringReport', { asset })}
              />

              <div id="assets-portfolio-grid" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-2">
                {assets.filter(a =>
                  a.name.toLowerCase().includes(assetSearchQuery.toLowerCase()) ||
                  a.licensePlate?.toLowerCase().includes(assetSearchQuery.toLowerCase())
                ).length > 0 ? (
                  assets.filter(a =>
                    a.name.toLowerCase().includes(assetSearchQuery.toLowerCase()) ||
                    a.licensePlate?.toLowerCase().includes(assetSearchQuery.toLowerCase())
                  ).slice((assetCurrentPage - 1) * assetPageSize, assetCurrentPage * assetPageSize).map(a => (
                    <AssetIntelligentCard
                      key={a.id}
                      asset={a}
                      requests={requests}
                      isHighlighted={focusedAssetId === a.id}
                      isSelected={selectedDashboardIds.includes(a.id)}
                      onToggleSelect={(id) => {
                        setSelectedDashboardIds(prev =>
                          prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
                        );
                      }}
                      onOpenDetails={(asset) => openModal('fuel', { asset })}
                      onOpenPreTrip={(asset) => openModal('preTrip', { asset })}
                      onFindExpert={handleFindExpertForAsset}
                      onEdit={(asset) => openModal('asset', { asset })}
                      onDelete={(id) => openModal('confirmation', {
                        confTitle: "Eliminar Activo",
                        confMessage: "¿Estás seguro de eliminar este activo permanentemente?",
                        confType: 'danger',
                        onConfConfirm: () => business.handleDeleteAsset(id)
                      })}
                    />
                  ))
                ) : (
                  <div className="col-span-full py-24 bg-[#121317] border border-dashed border-white/5 rounded-[3rem] text-center space-y-6">
                    <div className="w-20 h-20 bg-white/5 rounded-full flex items-center justify-center mx-auto opacity-20">
                       <Package className="w-10 h-10 text-white" />
                    </div>
                    <div className="space-y-2">
                       <h3 className="text-sm font-black text-white uppercase tracking-widest">Sin Equipos Registrados</h3>
                       <p className="text-[10px] text-[#474556] font-black uppercase tracking-[0.3em] max-w-xs mx-auto">Comience registrando su primer activo (Vehículo, A/C, Planta Eléctrica) para iniciar el monitoreo inteligente.</p>
                    </div>
                    <button onClick={() => openModal('asset')} className="px-8 py-3 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase tracking-widest shadow-lg shadow-[#5d3cfe]/20">Registrar Ahora</button>
                  </div>
                )}
              </div>

              {/* Fuel Audit (Profesional / Enterprise) + Botón de Pánico SOS */}
              {assets.some(a => ['car', 'moto', 'generator'].includes(a.type)) && (
                <div className={`grid grid-cols-1 ${canUseFuelAudit ? 'lg:grid-cols-2' : ''} gap-8`}>
                  {canUseFuelAudit && (
                    <FuelAuditModule
                      assets={assets.filter(a => ['car', 'moto', 'generator'].includes(a.type))}
                      onSaveLog={business.handleAddFuelLog}
                    />
                  )}

                  {/* Tarjeta de Disparo SOS */}
                  <div
                    onClick={() => setIsHomeSOSOpen(true)}
                    className="bg-rose-600/10 border border-rose-600/30 rounded-[3rem] p-10 flex flex-col items-center justify-center gap-6 cursor-pointer hover:bg-rose-600/20 transition-all group relative overflow-hidden"
                  >
                     <div className="absolute top-0 right-0 w-32 h-32 bg-rose-600 opacity-5 blur-3xl rounded-full translate-x-10 -translate-y-10 group-hover:scale-150 transition-transform"></div>
                     <div className="w-20 h-20 bg-rose-600 rounded-full flex items-center justify-center text-white shadow-2xl shadow-rose-600/40 group-hover:scale-110 transition-all animate-pulse">
                        <ShieldAlert className="w-10 h-10" />
                     </div>
                     <div className="text-center space-y-2 relative z-10">
                        <h4 className="text-2xl font-black text-white uppercase tracking-tighter italic">Botón de Pánico SOS</h4>
                        <p className="text-[10px] font-bold text-rose-400 uppercase tracking-[0.3em]">Asistencia Técnica Crítica 24/7</p>
                     </div>
                     <div className="px-6 py-2 bg-rose-600 text-white rounded-full text-[9px] font-black uppercase tracking-widest group-hover:bg-white group-hover:text-rose-600 transition-colors">
                        Activar Protocolo
                     </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {clientTab === 'fleet' && (
        <FleetDashboard
          assets={assets}
          reminders={reminders}
          onManageAsset={(a) => openModal('asset', { asset: a })}
          onOpenEmergencySOS={() => setIsHomeSOSOpen(true)}
          mode={planLimits.fleet as any}
          planId={subscription.planId}
          onBulkUpdate={async (assetIds: string[], update: Partial<Asset>) => {
            try {
              for (const id of assetIds) {
                await business.handleUpdateAsset(id, update);
              }
              toast.success(`Se actualizaron ${assetIds.length} activos.`);
            } catch (err) {
              console.error("Bulk update error:", err);
              toast.error("Error al actualizar activos en lote.");
            }
          }}
          onBulkDelete={async (assetIds: string[]) => {
            await business.handleBulkDeleteAssets(assetIds);
          }}
          onBulkRegister={async (newAssets: any[]) => {
            try {
              if (assets.length + newAssets.length > planLimits.maxAssets) {
                const available = Math.max(0, planLimits.maxAssets - assets.length);
                toast.error(`Tu plan permite máximo ${planLimits.maxAssets} activos (cupo disponible: ${available}). Actualiza a Enterprise para carga ilimitada.`);
                setTab('client', 'subscriptions');
                return;
              }
              const effectiveOwnerId = userData?.companyId || user?.uid;
              for (const assetData of newAssets) {
                await addDoc(collection(db, "assets"), {
                  ...assetData,
                  clientId: effectiveOwnerId,
                  status: 'active',
                  createdAt: serverTimestamp()
                });
              }
              toast.success(`Se registraron ${newAssets.length} unidades exitosamente.`);
            } catch (err) {
              console.error("Bulk register error:", err);
              toast.error("Error al registrar unidades masivamente.");
            }
          }}
          onStartGps={(id: string) => {
            const target = assets.find(a => a.id === id);
            if (target) openModal('routeStart', { asset: target });
          }}
          onTogglePause={() => {
            toast.success("Estado de ruta actualizado.");
          }}
          onAddCheckpoint={(a) => openModal('checkpoint', { asset: a })}
          onContactSupport={() => openModal('corpSupport')}
          trackingAssetId={null}
          tripStatus="idle"
        />
      )}

      {clientTab === 'ai' && <DiagnosticAIView assets={assets} onFindTechnicians={(c) => { setMarketFilter(c); setTab('client', 'marketplace'); }} mode={planLimits.diag as any} />}

      {clientTab === 'warranties' && <WarrantyVaultModule assets={assets} onNavigate={(t) => setTab('client', t)} />}

      {clientTab === 'marketplace' && (
        <div className="space-y-10">
          <header className="flex flex-col xl:flex-row justify-between items-start xl:items-end gap-6">
            <div className="flex-1 w-full min-w-0">
               <h1 className="text-4xl font-black text-white uppercase tracking-tighter leading-none mb-6">Marketplace <span className="text-[#5d3cfe]">Expertos</span></h1>

               {/* BARRA DE BÚSQUEDA Y FILTRO RATING */}
               <div className="flex flex-col md:flex-row gap-4 mb-6">
                  <div className="relative flex-1">
                    <Search className="absolute left-5 top-1/2 -translate-y-1/2 w-5 h-5 text-[#474556]" />
                    <input
                      type="text"
                      placeholder="Busca por nombre, especialidad o zona..."
                      value={marketSearchQuery}
                      onChange={(e) => setMarketSearchQuery(e.target.value)}
                      className="w-full bg-[#121317] border border-[#2a2b2f] rounded-[1.5rem] py-5 pl-16 pr-6 text-sm font-bold text-white focus:border-[#5d3cfe] outline-none transition-all shadow-inner"
                    />
                  </div>

                  <div className="bg-[#121317] border border-[#2a2b2f] rounded-[1.5rem] p-2 flex items-center gap-3 px-6 shadow-inner">
                     <div className="flex flex-col">
                        <span className="text-[7px] font-black text-[#5d3cfe] uppercase tracking-widest">Filtrar por</span>
                        <span className="text-[9px] font-black text-[#474556] uppercase tracking-widest">{minRatingFilter === 0 ? 'Cualquier Calificación' : `Mínimo ${minRatingFilter}.0 Estrellas`}</span>
                     </div>
                     <div className="flex gap-1 ml-2">
                        {[1, 2, 3, 4, 5].map((star) => (
                           <button
                             key={star}
                             onClick={() => setMinRatingFilter(minRatingFilter === star ? 0 : star)}
                             className="transition-transform active:scale-90"
                           >
                             <Star
                               className={`w-5 h-5 ${minRatingFilter >= star ? 'text-amber-500 fill-amber-500' : 'text-[#2a2b2f]'} hover:text-amber-400`}
                             />
                           </button>
                        ))}
                     </div>
                  </div>
               </div>

               {requiredVerificationLevel > 1 && (
                 <div className="mb-6 p-4 bg-amber-500/10 border border-amber-500/30 rounded-2xl flex items-center justify-between animate-fade-in">
                    <div className="flex items-center gap-3">
                       <ShieldCheck className="w-5 h-5 text-amber-500" />
                       <p className="text-[10px] font-black text-white uppercase tracking-widest">
                          Filtro de Seguridad: Mostrando solo especialistas <span className="text-amber-500">{requiredVerificationLevel === 3 ? 'MASTER' : 'SENIOR'}</span>
                       </p>
                    </div>
                    <button
                      onClick={() => setRequiredVerificationLevel(1)}
                      className="px-4 py-1.5 bg-amber-500 text-black rounded-lg text-[8px] font-black uppercase tracking-widest hover:brightness-110 transition-all"
                    >
                       Quitar Filtro
                    </button>
                 </div>
               )}

               <div className="flex gap-4 overflow-x-auto pb-6 px-4 -mx-4 custom-scrollbar">
                 {categories.map(c => (
                   <button
                     key={c.id}
                     onClick={() => setMarketFilter(c.id as any)}
                     className={`flex-shrink-0 px-8 py-3 rounded-full border transition-all text-[10px] font-black uppercase tracking-widest ${marketFilter === c.id ? 'bg-[#5d3cfe] border-[#5d3cfe] text-white shadow-xl shadow-[#5d3cfe]/20' : 'border-[#2a2b2f] text-[#c8c4d9] hover:border-[#5d3cfe]'}`}
                   >
                     {c.label}
                   </button>
                 ))}
                 <div className="w-10 shrink-0 h-1"></div>
               </div>
            </div>

            {/* SELECTOR DE VISTA CORREGIDO */}
            <div className="bg-[#1c1d21] p-2 rounded-[1.5rem] border border-[#2a2b2f] flex gap-1 shrink-0 w-full xl:w-auto overflow-x-auto mb-6 xl:mb-0 custom-scrollbar-hidden">
               {[
                 { id: 'list', label: 'Listado', icon: LayoutDashboard },
                 { id: 'radar', label: 'Radar Satelital', icon: Globe },
                 { id: 'bidding', label: 'Subasta Pública', icon: Layers }
               ].map(mode => (
                 <button
                   key={mode.id}
                   onClick={() => setMarketViewMode(mode.id as any)}
                   className={`flex-1 xl:flex-none flex items-center justify-center gap-2 px-6 py-3 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all whitespace-nowrap ${marketViewMode === mode.id ? 'bg-[#5d3cfe] text-white shadow-lg' : 'text-[#474556] hover:text-[#c8c4d9]'}`}
                 >
                   <mode.icon className="w-3.5 h-3.5" />
                   {mode.label}
                 </button>
               ))}
            </div>
          </header>

          {isDataLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
               {[1,2,3].map(i => <Skeleton key={i} className="h-96" />)}
            </div>
          ) : marketViewMode === 'list' ? (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
               {filteredTechnicians.length > 0 ? filteredTechnicians.map(t => (
                 <div key={t.id} className="bg-[#121317] border border-[#2a2b2f] p-8 rounded-[3rem] flex flex-col gap-6 relative overflow-hidden group hover:border-[#5d3cfe]/50 transition-all shadow-2xl">
                    {/* ... (resto de la tarjeta se mantiene igual) ... */}
                    <div className="flex items-center gap-5">
                       <div className="w-16 h-16 rounded-2xl bg-[#1c1d21] border border-[#2a2b2f] flex items-center justify-center text-[#c7bfff] font-black text-2xl shadow-inner relative overflow-hidden">
                          {t.profileImage ? (
                             <img src={t.profileImage} className="w-full h-full object-cover" alt={t.name} />
                          ) : (
                             t.name[0]
                          )}
                          {t.verificationLevel === 3 && <div className="absolute -top-2 -right-2 bg-amber-500 p-1.5 rounded-lg shadow-lg border border-white/20 animate-bounce z-10"><Shield className="w-3 h-3 text-black" /></div>}
                       </div>
                       <div>
                          <h4 className="font-black text-white text-base uppercase tracking-tight">{t.name}</h4>
                          <div className="flex items-center gap-2 mt-1">
                             <p className="text-[10px] font-black text-[#52ffac] uppercase tracking-[0.2em]">{t.category.replace('_',' ')}</p>
                             <span className={`px-2 py-0.5 rounded-md text-[7px] font-black uppercase ${t.verificationLevel === 3 ? 'bg-amber-500/20 text-amber-500' : t.verificationLevel === 2 ? 'bg-indigo-500/20 text-indigo-400' : 'bg-white/5 text-white/40'}`}>
                                {t.verificationLevel === 3 ? 'Master' : t.verificationLevel === 2 ? 'Senior' : 'Básico'}
                             </span>
                          </div>
                          {t.secondaryCategories && t.secondaryCategories.length > 0 && (
                             <div className="flex flex-wrap gap-1 mt-1.5">
                                {t.secondaryCategories.slice(0, 2).map((sc, scI) => (
                                   <span key={scI} className="text-[7px] font-bold text-[#c7bfff] bg-[#5d3cfe]/10 border border-[#5d3cfe]/20 px-1.5 py-0.5 rounded">
                                      + {sc.replace('_', ' ')}
                                   </span>
                                ))}
                                {t.secondaryCategories.length > 2 && (
                                   <span className="text-[7px] font-bold text-[#8e8d9a] px-1 py-0.5">
                                      +{t.secondaryCategories.length - 2} más
                                   </span>
                                )}
                             </div>
                          )}
                       </div>
                    </div>
                    <div className="grid grid-cols-3 gap-4 py-4 border-y border-[#2a2b2f]/50 bg-[#0d0e12]/30 px-4 rounded-2xl text-center">
                       <div>
                          <div className="text-amber-500 font-black text-sm flex items-center justify-center gap-1">
                             <Star className="w-3 h-3 fill-amber-400" /> {t.rating || 5}
                          </div>
                          <span className="text-[8px] text-[#474556] font-bold uppercase">Rating</span>
                       </div>
                       <div>
                          <div className="text-white font-black text-sm">{t.experienceYears || 0}a</div>
                          <span className="text-[8px] text-[#474556] font-bold uppercase">Exp.</span>
                       </div>
                       <div>
                          <div className="text-[#52ffac] font-black text-sm">${t.hourlyRate || 0}</div>
                          <span className="text-[8px] text-[#474556] font-bold uppercase">Hr.</span>
                       </div>
                    </div>
                    <button onClick={() => openModal('tech', { tech: t })} className="w-full py-4 bg-[#1c1d21] hover:bg-[#5d3cfe] text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] transition-all shadow-lg active:scale-[0.98]">Ver Perfil & Agendar</button>
                 </div>
               )) : (
                 <div className="col-span-full py-20 bg-[#121317] border border-dashed border-white/5 rounded-[3rem] text-center opacity-40">
                   <p className="text-xs font-black uppercase tracking-widest italic">No se encontraron especialistas con los filtros actuales.</p>
                 </div>
               )}
            </div>
          ) : marketViewMode === 'bidding' ? (
            <div className="space-y-8 animate-fade-in">
              <div className="p-8 bg-[#5d3cfe]/10 border border-[#5d3cfe]/20 rounded-[2.5rem] flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="flex items-center gap-4">
                    <div className="w-14 h-14 rounded-2xl bg-[#5d3cfe] flex items-center justify-center text-white shadow-xl">
                      <Layers className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-xl font-black text-white uppercase tracking-tight leading-none">Subasta de Servicios</h3>
                      <p className="text-[10px] text-[#c8c4d9] uppercase tracking-widest mt-1">Especialistas Partner compiten por tu ticket.</p>
                    </div>
                </div>
                <button onClick={() => {
                   openModal('reason', {
                     reasonTitle: "Nueva Subasta Pública",
                     reasonPlaceholder: "Describa el fallo o requerimiento para que los técnicos puedan pujar...",
                     onReasonConfirm: (desc) => {
                       const assetId = prompt("Ingrese ID de activo:"); // Simplificado, idealmente un selector
                       if(assetId) business.handlePostOpenMarket(assetId, desc);
                     }
                   });
                }} className="px-8 py-4 bg-[#52ffac] text-black rounded-2xl text-[10px] font-black uppercase shadow-xl">Nueva Subasta +</button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                 {requests.filter(r => r.status === 'open_bidding').map(req => (
                    <div key={req.id} className="bg-[#121317] border border-white/5 p-8 rounded-[2.5rem] space-y-6 relative overflow-hidden group">
                       <div className="flex justify-between items-center">
                          <div className="flex items-center gap-3">
                             <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-[#5d3cfe]"><Package className="w-5 h-5" /></div>
                             <h4 className="font-black text-white uppercase tracking-tight">{req.assetName}</h4>
                          </div>
                          <span className="px-4 py-1.5 bg-indigo-500/10 text-indigo-400 rounded-full text-[8px] font-black uppercase tracking-widest">En Subasta</span>
                       </div>
                       <p className="text-xs text-[#c8c4d9] italic opacity-60">"{req.description}"</p>

                       {/* DETALLES DE PUJAS REALES */}
                       <div className="bg-[#0d0e12] p-5 rounded-2xl border border-white/5 space-y-4">
                          <div className="flex justify-between items-center mb-2">
                             <h5 className="text-[10px] font-black text-[#474556] uppercase tracking-widest">Propuestas Recibidas</h5>
                             <span className="px-2 py-0.5 bg-[#52ffac]/10 text-[#52ffac] rounded text-[8px] font-black">{req.bids?.length || 0}</span>
                          </div>

                          {(req.bids || []).length > 0 ? (
                            <div className="space-y-3">
                               {req.bids?.map((bid, bIdx) => (
                                 <div key={bIdx} className="flex justify-between items-center p-3 bg-white/5 rounded-xl border border-white/5 group/bid">
                                    <div>
                                       <p className="text-[11px] font-black text-white uppercase">{bid.techName}</p>
                                       <p className="text-[8px] text-[#474556] font-bold uppercase mt-0.5">Arribo en {bid.time}</p>
                                    </div>
                                    <div className="flex items-center gap-3">
                                       <span className="text-sm font-black text-[#52ffac]">${bid.price}</span>
                                       <button
                                         onClick={() => {
                                           openModal('confirmation', {
                                             confTitle: "Aceptar Oferta",
                                             confMessage: `¿Deseas aceptar la oferta de ${bid.techName} por B/. ${bid.price}? Esto generará un depósito en custodia.`,
                                             confType: 'success',
                                             onConfConfirm: () => business.handleAcceptBid(req.id, bid)
                                           });
                                         }}
                                         className="p-2 bg-[#5d3cfe] text-white rounded-lg opacity-0 group-hover/bid:opacity-100 transition-all"
                                       >
                                          <Check className="w-3 h-3" />
                                       </button>
                                    </div>
                                 </div>
                               ))}
                            </div>
                          ) : (
                            <div className="py-4 text-center">
                               <div className="w-6 h-6 border-2 border-[#5d3cfe]/20 border-t-[#5d3cfe] rounded-full animate-spin mx-auto mb-2"></div>
                               <p className="text-[8px] text-[#474556] font-bold uppercase tracking-widest">Esperando respuesta de especialistas...</p>
                            </div>
                          )}
                       </div>

                       <div className="pt-2 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                             <div className="w-1.5 h-1.5 bg-[#52ffac] rounded-full animate-ping"></div>
                             <span className="text-[9px] font-black text-[#474556] uppercase tracking-widest">Sincronización Satelital Activa</span>
                          </div>
                          <button
                            onClick={() => {
                              openModal('confirmation', {
                                confTitle: "Anular Subasta",
                                confMessage: "¿Seguro que deseas anular esta subasta pública definitivamente?",
                                confType: 'danger',
                                onConfConfirm: () => business.handleCancelRequest(req.id)
                              });
                            }}
                            className="text-[9px] font-black text-rose-500 uppercase hover:text-rose-400"
                          >
                            Anular Ticket
                          </button>
                       </div>
                    </div>
                 ))}
                 {requests.filter(r => r.status === 'open_bidding').length === 0 && (
                   <div className="col-span-full py-20 bg-[#121317] border border-dashed border-white/5 rounded-[3rem] text-center opacity-30">
                      <Layers className="w-10 h-10 mx-auto mb-4" />
                      <p className="text-[10px] font-black uppercase tracking-[0.3em]">No tienes subastas activas en este momento</p>
                   </div>
                 )}
              </div>
            </div>
          ) : marketViewMode === 'radar' ? (
            <TechnicianRadar
              technicians={technicians}
              assets={assets}
              onSelectTech={(t) => openModal('tech', { tech: t })}
            />
          ) : (
             <div className="py-20 text-center opacity-20 uppercase tracking-widest text-[10px] font-black italic animate-pulse">Iniciando sistema de radar satelital...</div>
          )}
        </div>
      )}

      {clientTab === 'quotes' && (
        <div className="space-y-12 animate-fade-in-up">
          <div className="flex flex-col md:flex-row justify-between items-end gap-6">
            <header><h1 className="text-4xl font-black text-white tracking-tighter uppercase">Gestión de <span className="text-[#52ffac]">Contratos</span></h1></header>

            {/* RESUMEN DE GASTOS UNIFICADO */}
            <div className="flex gap-4">
               <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-end shadow-xl">
                  <span className="text-[7px] font-black text-[#474556] uppercase tracking-[0.2em]">Inversión Gasolina</span>
                  <span className="text-lg font-black text-[#52ffac] leading-none mt-1">
                    ${assets.reduce((sum, a) => sum + (a.fuelLogs || []).reduce((s, l) => s + (l.price || 0), 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
               </div>
               <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-end shadow-xl">
                  <span className="text-[7px] font-black text-[#474556] uppercase tracking-[0.2em]">Servicios Técnicos</span>
                  <span className="text-lg font-black text-[#5d3cfe] leading-none mt-1">
                    ${requests.filter(r => r.status === 'completed' || r.status === 'rated').reduce((sum, r) => sum + (r.price || 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </span>
               </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* COLUMNA IZQUIERDA: CONTRATOS Y SERVICIOS */}
            <div className="lg:col-span-2 space-y-6">
              <h3 className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em] ml-2 flex items-center gap-2">
                 <FileText className="w-3.5 h-3.5" /> Tickets de Servicio
              </h3>
              {requests.filter(r => r.status !== 'open_bidding').length > 0 ? (
                requests.filter(r => r.status !== 'open_bidding').map(req => (
                  <div key={req.id} className="bg-[#121317] border border-white/5 p-5 sm:p-8 rounded-[1.5rem] sm:rounded-[2.5rem] space-y-6 sm:space-y-8 shadow-2xl relative overflow-hidden group hover:border-white/10 transition-all">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative z-10">
                      <div>
                        <div className="flex items-center gap-3">
                           <h4 className="font-black text-white text-lg sm:text-xl uppercase tracking-tighter leading-none">{req.assetName}</h4>
                           {req.assetPlate && (
                             <span className="px-2 py-0.5 bg-[#5d3cfe]/10 border border-[#5d3cfe]/20 rounded text-[7px] font-black text-[#c7bfff] uppercase tracking-widest">{req.assetPlate}</span>
                           )}
                           <span className="px-2 py-0.5 bg-white/5 border border-white/10 rounded text-[7px] font-mono text-[#474556] uppercase">ID: {req.id.slice(-4).toUpperCase()}</span>
                        </div>
                        <p className="text-[8px] font-bold text-[#474556] uppercase tracking-widest mt-2">
                           {req.techName} • SOLICITUD: {(() => {
                              const d = (req.createdAt as any)?.toDate?.() || new Date(req.createdAt);
                              return isNaN(d.getTime()) ? '---' : `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true })}`;
                           })()}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 w-full sm:w-auto">
                        <span className="flex-1 sm:flex-none text-center px-4 py-1.5 bg-[#1c1d21] border border-white/5 rounded-full text-[9px] font-black text-[#52ffac] uppercase tracking-widest shadow-inner">
                          {getStatusLabel(req.status)}
                        </span>
                        {(req.status === 'pending' || req.status === 'quoted') && (
                          <button
                            onClick={() => {
                              openModal('confirmation', {
                                confTitle: "Anular Solicitud",
                                confMessage: "¿Deseas cancelar esta solicitud de servicio definitivamente? El depósito de inspección podría estar sujeto a políticas de reembolso.",
                                confType: 'danger',
                                onConfConfirm: () => business.handleCancelRequest(req.id)
                              });
                            }}
                            className="p-2.5 bg-rose-500/10 hover:bg-rose-500 text-rose-500 hover:text-white rounded-xl transition-all group/cancel"
                            title="Cancelar Solicitud"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                        {(req.status === 'cancelled' || req.status === 'rejected' || ((req.status === 'completed' || req.status === 'rated') && userData?.role === 'admin')) && (
                          <button
                            onClick={() => {
                              openModal('confirmation', {
                                confTitle: "Eliminar Registro Histórico",
                                confMessage: userData?.role === 'admin'
                                  ? "¿Seguro que deseas eliminar este ticket finalizado? Como administrador, esta acción purgará el registro de la base de datos."
                                  : "¿Seguro que deseas eliminar este registro permanentemente de tu historial?",
                                confType: 'danger',
                                onConfConfirm: () => business.handleDeleteRequest(req.id)
                              });
                            }}
                            className="p-2.5 bg-white/5 hover:bg-rose-600 text-[#474556] hover:text-white rounded-xl transition-all"
                            title="Eliminar Registro"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                    {req.status === 'quoted' && (
                      <div className="space-y-6 animate-fade-in">
                        {/* HEADER DE CITA SUGERIDA */}
                        <div className="flex gap-3 overflow-x-auto pb-2 custom-scrollbar">
                           <div className={`bg-[#1c1d21] border p-4 rounded-2xl shrink-0 flex items-center gap-3 ${req.scheduledDate !== req.clientRequestedDate ? 'border-amber-500/30' : 'border-white/5'}`}>
                              <Calendar className={`w-4 h-4 ${req.scheduledDate !== req.clientRequestedDate ? 'text-amber-500' : 'text-[#5d3cfe]'}`} />
                              <div>
                                 <p className="text-[7px] font-black text-[#474556] uppercase">Cita Propuesta</p>
                                 <p className={`text-[10px] font-black uppercase ${req.scheduledDate !== req.clientRequestedDate ? 'text-amber-500' : 'text-white'}`}>
                                    {req.scheduledDate ? new Date(req.scheduledDate).toLocaleDateString() : 'Por definir'}
                                 </p>
                                 {req.scheduledDate !== req.clientRequestedDate && req.clientRequestedDate && (
                                   <p className="text-[6px] font-bold text-[#474556] line-through uppercase">Original: {new Date(req.clientRequestedDate).toLocaleDateString()}</p>
                                 )}
                              </div>
                           </div>
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl shrink-0 flex items-center gap-3">
                              <Clock className="w-4 h-4 text-[#5d3cfe]" />
                              <div>
                                 <p className="text-[7px] font-black text-[#474556] uppercase">Hora de Arribo</p>
                                 <p className="text-[10px] font-black text-white uppercase">{req.scheduledTime || '09:00'} {Number(req.scheduledTime?.split(':')[0] || 0) >= 12 ? 'PM' : 'AM'}</p>
                              </div>
                           </div>
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl shrink-0 flex items-center gap-3">
                              <Timer className="w-4 h-4 text-[#5d3cfe]" />
                              <div>
                                 <p className="text-[7px] font-black text-[#474556] uppercase">Duración Est.</p>
                                 <p className="text-[10px] font-black text-white uppercase">{req.scheduledDuration || 2} Horas</p>
                              </div>
                           </div>
                           {req.paymentDeadlineAt && (
                             <div className="bg-rose-500/10 border border-rose-500/20 p-4 rounded-2xl shrink-0 flex items-center gap-3 animate-pulse">
                                <AlertTriangle className="w-4 h-4 text-rose-500" />
                                <div>
                                   <p className="text-[7px] font-black text-rose-500 uppercase">Límite de Pago</p>
                                   <p className="text-[10px] font-black text-white uppercase">
                                      {new Date(req.paymentDeadlineAt).toLocaleString('es-PA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true })}
                                   </p>
                                </div>
                             </div>
                           )}
                        </div>

                        <div className="bg-[#1c1d21] p-6 rounded-3xl border border-white/5 space-y-4 shadow-inner">
                           <div className="flex items-center gap-3">
                              <div className="p-2 bg-[#5d3cfe]/10 rounded-lg text-[#5d3cfe]">
                                 <BrainCircuit className="w-4 h-4" />
                              </div>
                              <h4 className="text-[10px] font-black text-white uppercase tracking-widest">Diagnóstico y Ventajas (Pros)</h4>
                           </div>
                           <p className="text-xs text-[#c8c4d9] italic leading-relaxed">
                              {req.techNotes || "El especialista no ha brindado detalles adicionales. Puede solicitar más información vía chat."}
                           </p>

                           {/* LISTA DE TAREAS (CHECKLIST) */}
                           {req.checklist && req.checklist.length > 0 && (
                             <div className="pt-4 border-t border-white/5 space-y-3">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em]">Plan de Trabajo:</p>
                                <div className="grid grid-cols-1 gap-2">
                                   {req.checklist.map((t, tIdx) => (
                                     <div key={tIdx} className="flex items-center gap-2 text-[10px] text-white/80 font-bold uppercase">
                                        <CheckCircle2 className="w-3 h-3 text-[#52ffac]" />
                                        <span>{t.description}</span>
                                     </div>
                                   ))}
                                </div>
                             </div>
                           )}

                           {req.materials && req.materials.length > 0 && (
                             <div className="pt-4 border-t border-white/5 space-y-3">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em]">Materiales Incluidos:</p>
                                <div className="grid grid-cols-1 gap-2">
                                   {req.materials.map((m, mIdx) => (
                                     <div key={mIdx} className="flex justify-between items-center text-[10px] text-white/80 font-bold uppercase">
                                        <span>• {m.name} (x{m.quantity})</span>
                                        <span className="text-[#52ffac]">${(m.price * m.quantity).toFixed(2)}</span>
                                     </div>
                                   ))}
                                </div>
                             </div>
                           )}
                        </div>

                        <div className="bg-[#5d3cfe]/10 p-6 rounded-[2rem] border border-[#5d3cfe]/20 flex flex-col sm:flex-row justify-between items-center gap-6">
                           <div className="text-center sm:text-left">
                              <p className="text-[8px] font-black text-[#c7bfff] uppercase tracking-[0.3em] mb-1">Inversión Final Solicitada</p>
                              <h3 className="text-3xl font-black text-white italic tracking-tighter leading-none">${req.price?.toFixed(2)}</h3>
                           </div>
                           <div className="flex gap-3 w-full sm:w-auto">
                              <button
                                onClick={() => {
                                  openModal('reason', {
                                    reasonTitle: "Rechazar Cotización",
                                    reasonPlaceholder: "Explique al técnico el motivo del rechazo...",
                                    onReasonConfirm: (reason) => business.handleRejectQuote(req.id, reason)
                                  });
                                }}
                                className="flex-1 px-6 py-4 bg-white/5 border border-white/10 text-white rounded-2xl text-[9px] font-black uppercase hover:bg-rose-600 transition-all"
                              >
                                Rechazar
                              </button>
                              <button
                                onClick={() => openModal('payment', { request: req })}
                                className="flex-[1.5] px-8 py-4 bg-[#52ffac] text-black rounded-2xl text-[10px] font-black uppercase shadow-xl hover:scale-105 transition-all flex items-center justify-center gap-2"
                              >
                                <Check className="w-4 h-4" /> Aceptar y Pagar
                              </button>
                           </div>
                        </div>
                      </div>
                    )}
                    {req.status === 'rejected' && (
                      <div className="bg-rose-500/10 border border-rose-500/30 p-6 rounded-3xl space-y-4">
                         <div className="flex items-center gap-3 text-rose-500">
                            <X className="w-5 h-5" />
                            <h4 className="text-sm font-black uppercase tracking-tighter">Solicitud Denegada</h4>
                         </div>
                         <p className="text-xs text-[#c8c4d9] font-medium leading-relaxed italic">
                            Motivo: "{req.rejectionReason || "El técnico no tiene disponibilidad para esta fecha."}"
                         </p>

                         {/* MOTOR DE CASCADA AUTOMÁTICO */}
                         <div className="pt-4 border-t border-white/5 space-y-4">
                            <p className="text-[9px] font-black text-[#52ffac] uppercase tracking-widest flex items-center gap-2">
                               <Zap className="w-3 h-3 fill-current" /> Alternativas Recomendadas (Alta Calificación)
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                               {business.getRecommendedTechs(assets.find(a => a.id === req.assetId)?.type || 'mecanico', req.techId).map(t => (
                                 <div key={t.id} className="p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between group">
                                    <div>
                                       <p className="text-[10px] font-black text-white uppercase">{t.name}</p>
                                       <div className="flex items-center gap-1 mt-0.5 text-amber-500">
                                          <Star className="w-2.5 h-2.5 fill-current" />
                                          <span className="text-[8px] font-bold">{t.rating}</span>
                                       </div>
                                    </div>
                                    <button
                                      onClick={() => business.handleRequestQuote(t.id, req.assetId, req.description)}
                                      className="p-2 bg-[#5d3cfe] text-white rounded-lg opacity-0 group-hover:opacity-100 transition-all"
                                    >
                                       <Plus className="w-3 h-3" />
                                    </button>
                                 </div>
                               ))}
                            </div>
                         </div>
                      </div>
                    )}

                    {['accepted', 'executing', 'completed'].includes(req.status) && (
                      <div className="space-y-6 animate-fade-in">
                         {/* BITÁCORA DE PROGRESO TÉCNICO */}
                         <div className={`rounded-[2rem] border transition-all duration-500 overflow-hidden shadow-inner ${req.isPaused ? 'bg-amber-500/5 border-amber-500/20' : 'bg-[#52ffac]/5 border-[#52ffac]/30 shadow-[0_0_40px_rgba(82,255,172,0.05)]'}`}>
                            <header className={`px-6 py-4 border-b transition-colors duration-500 flex justify-between items-center ${req.isPaused ? 'bg-amber-500/10 border-amber-500/10' : 'bg-[#52ffac]/10 border-[#52ffac]/10'}`}>
                               <h5 className={`text-[9px] font-black uppercase tracking-[0.2em] flex items-center gap-2 ${req.isPaused ? 'text-amber-500' : 'text-[#52ffac]'}`}>
                                  {req.isPaused ? <Clock className="w-3.5 h-3.5" /> : <ListChecks className="w-3.5 h-3.5" />}
                                  {req.isPaused ? 'Bitácora en Pausa' : 'Bitácora Activa'}
                               </h5>
                               <div className="flex items-center gap-2">
                                  <div className={`w-2 h-2 rounded-full animate-ping ${req.isPaused ? 'bg-amber-500' : 'bg-[#52ffac]'}`}></div>
                                  <span className={`text-[8px] font-black uppercase tracking-widest ${req.isPaused ? 'text-amber-500' : 'text-[#52ffac]'}`}>
                                    {req.isPaused ? 'Standby' : 'En Vivo'}
                                  </span>
                               </div>
                            </header>

                            <div className="p-6 space-y-8">
                               {/* Línea de Tiempo de Eventos */}
                               <div className="space-y-4">
                                  <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em] ml-1">Historial de Operación:</p>
                                  <div className="space-y-3">
                                     {/* Evento: Despacho */}
                                     {req.technicianDispatchedAt && (
                                       <div className="flex items-start gap-3 animate-fade-in">
                                          <div className="w-1.5 h-1.5 rounded-full bg-[#5d3cfe] mt-1.5 shadow-[0_0_8px_#5d3cfe]"></div>
                                          <div>
                                             <p className="text-[10px] font-black text-white uppercase leading-none">🚀 Especialista en camino</p>
                                             <p className="text-[7px] text-[#474556] font-bold mt-1">{new Date(req.technicianDispatchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • Protocolo de Despacho V4</p>
                                          </div>
                                       </div>
                                     )}
                                     {/* Eventos desde Mensajes (Pausas, Re-cotizaciones) */}
                                     {chatMessages.filter(m => m.text.includes('⏱️') || m.text.includes('🚨') || m.text.includes('💡')).map((msg, idx) => (
                                       <div key={idx} className="flex items-start gap-3 animate-fade-in">
                                          <div className="w-1.5 h-1.5 rounded-full bg-amber-500 mt-1.5 shadow-[0_0_8px_rgba(245,158,11,0.5)]"></div>
                                          <div>
                                             <p className="text-[10px] font-black text-white uppercase leading-none truncate max-w-[200px]">{msg.text.split(':')[0]}</p>
                                             <p className="text-[7px] text-[#474556] font-bold mt-1">{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • Registro en Red</p>
                                          </div>
                                       </div>
                                     ))}
                                  </div>
                               </div>

                               {/* Checklist de Tareas */}
                               <div className="space-y-3 pt-6 border-t border-white/5">
                                  <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em] ml-1">Progreso Técnico:</p>
                                  {req.checklist && req.checklist.length > 0 ? req.checklist.map((task) => (
                                    <div key={task.id} className="flex items-center justify-between group">
                                       <div className="flex items-center gap-3">
                                          <div className={`w-5 h-5 rounded-lg border flex items-center justify-center transition-all ${task.isCompleted ? 'bg-[#52ffac] border-[#52ffac]' : 'bg-white/5 border-white/10'}`}>
                                             {task.isCompleted && <Check className="w-3 h-3 text-black stroke-[4]" />}
                                          </div>
                                          <span className={`text-[10px] font-bold uppercase tracking-tight ${task.isCompleted ? 'text-white' : 'text-[#474556]'}`}>{task.description}</span>
                                       </div>
                                       {task.isCompleted && <span className="text-[7px] font-black text-[#52ffac] uppercase tracking-widest opacity-0 group-hover:opacity-100 transition-opacity">Verificado</span>}
                                    </div>
                                  )) : (
                                    <p className="text-[8px] text-[#474556] uppercase italic text-center py-2">Esperando inicio de protocolo...</p>
                                  )}
                               </div>

                               {/* Materiales Agregados (Lista Detallada) */}
                               {req.materials && req.materials.length > 0 && (
                                 <div className="pt-6 border-t border-white/5 space-y-4">
                                    <p className="text-[9px] font-black text-[#474556] uppercase tracking-[0.2em] flex items-center gap-2.5">
                                       <Package className="w-4 h-4 text-[#5d3cfe]" /> Insumos & Repuestos vinculados:
                                    </p>
                                    <div className="grid grid-cols-1 gap-2.5">
                                       {req.materials.map((m, mIdx) => (
                                         <div key={mIdx} className="flex justify-between items-center p-3 bg-white/[0.02] border border-white/5 rounded-xl">
                                            <span className="text-[9px] font-black text-white/80 uppercase">{m.name} <span className="text-[#474556]">x{m.quantity}</span></span>
                                            <span className="text-[9px] font-black text-[#52ffac]">B/. {(m.price * m.quantity).toFixed(2)}</span>
                                         </div>
                                       ))}
                                    </div>
                                 </div>
                               )}

                               {/* Resumen de Inversión Final */}
                               <div className="pt-6 border-t border-white/10 space-y-4">
                                  <div className="flex justify-between items-center px-2">
                                     <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest">Base de Servicio (Labor)</span>
                                     <span className="text-xs font-black text-white">
                                        B/. {((req.price || 0) - (req.materials?.reduce((sum, m) => sum + (m.price * m.quantity), 0) || 0)).toFixed(2)}
                                     </span>
                                  </div>

                                  {req.materials && req.materials.length > 0 && (
                                    <div className="flex justify-between items-center px-2">
                                       <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest">Total en Insumos</span>
                                       <span className="text-xs font-black text-white">
                                          B/. {req.materials.reduce((sum, m) => sum + (m.price * m.quantity), 0).toFixed(2)}
                                       </span>
                                    </div>
                                  )}

                                  <div className="p-5 bg-[#52ffac] rounded-2xl flex justify-between items-center shadow-xl shadow-[#52ffac]/10 group">
                                     <div className="flex items-center gap-4">
                                        <div className="p-2.5 bg-black/20 rounded-xl text-black shadow-inner">
                                           <DollarSign className="w-6 h-6" />
                                        </div>
                                        <span className="text-[12px] font-black text-black uppercase tracking-tighter italic">Inversión Real Acumulada</span>
                                     </div>
                                     <span className="text-3xl font-black text-black italic tracking-tighter leading-none">
                                        B/. {((req.price || 0) + (req.visitFeePaid ? 0 : (req.visitFeeAmount || 0))).toFixed(2)}
                                     </span>
                                  </div>

                                  {req.amountPaid > 0 && (
                                    <div className="flex justify-between items-center px-4 py-2 bg-white/5 rounded-xl border border-white/5">
                                       <span className="text-[9px] font-black text-[#52ffac] uppercase italic">Saldo ya liquidado:</span>
                                       <span className="text-[10px] font-black text-white">B/. {req.amountPaid.toFixed(2)}</span>
                                    </div>
                                  )}
                               </div>
                            </div>
                         </div>

                         {/* CONTROLES DE ESTADO */}
                         {req.status === 'accepted' && (
                           <div className="bg-[#1c1d21] p-8 rounded-[2.5rem] border border-white/5 space-y-6 shadow-2xl relative overflow-hidden">
                              <div className="absolute top-0 right-0 p-8 opacity-5"><ShieldCheck className="w-24 h-24 text-[#52ffac]" /></div>
                              <div className="flex items-center gap-4 relative z-10">
                                 <div className="w-14 h-14 bg-[#52ffac]/10 border border-[#52ffac]/20 rounded-2xl flex items-center justify-center text-[#52ffac] shadow-lg">
                                    <ShieldCheck className="w-8 h-8" />
                                 </div>
                                 <div>
                                    <h4 className="text-xl font-black text-white uppercase tracking-tight">Depósito en Custodia</h4>
                                    <p className="text-[9px] text-[#52ffac] font-black uppercase tracking-widest">Protección Escrow MantechPro Activa</p>
                                 </div>
                              </div>
                              <div className="space-y-4 relative z-10">
                                 <p className="text-xs text-[#c8c4d9] leading-relaxed">
                                    Sus fondos (B/. {req.price?.toFixed(2)}) están bloqueados por seguridad. El técnico ya puede ver que el depósito existe, pero **no recibirá el dinero** hasta que usted firme de conformidad al finalizar la labor.
                                 </p>
                                 <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                                    <div className="p-4 bg-white/5 rounded-xl border border-white/5">
                                       <p className="text-[8px] font-black text-[#474556] uppercase mb-1">Próximo Paso:</p>
                                       <p className="text-[10px] font-bold text-white uppercase italic">Esperar Arribo del Técnico</p>
                                    </div>
                                    <div className="p-4 bg-white/5 rounded-xl border border-white/5">
                                       <p className="text-[8px] font-black text-[#474556] uppercase mb-1">Garantía:</p>
                                       <p className="text-[10px] font-bold text-[#52ffac] uppercase italic">Activada tras firma final</p>
                                    </div>
                                 </div>
                              </div>
                              <button
                                onClick={() => {
                                  openModal('confirmation', {
                                    confTitle: "Reportar Incumplimiento",
                                    confMessage: "¿El técnico no se ha presentado a la hora acordada? Esto iniciará un proceso de devolución inmediata de su depósito.",
                                    confType: 'danger',
                                    onConfConfirm: () => business.handleReportNoShow(req.id)
                                  });
                                }}
                                className="w-full py-4 bg-rose-600/10 border border-rose-600/20 text-rose-500 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-rose-600 hover:text-white transition-all relative z-10"
                              >
                                 Reportar Incumplimiento (No llegó)
                              </button>
                           </div>
                         )}

                         {req.status === 'executing' && !req.isPaused && (
                           <div className="bg-[#1c1d21] p-6 rounded-2xl border border-white/5 space-y-4 shadow-2xl">
                              <div className="flex items-center gap-3 text-[#52ffac]">
                                 <Activity className="w-5 h-5 animate-pulse" />
                                 <h4 className="text-sm font-black uppercase tracking-tighter">En ejecución técnica</h4>
                              </div>
                              <p className="text-[10px] text-[#c8c4d9] font-medium leading-relaxed">
                                 El especialista se encuentra trabajando en su unidad. Puede seguir el progreso en la bitácora superior.
                              </p>
                           </div>
                         )}

                         {req.status === 'completed' && (
                           <div className="bg-[#52ffac]/10 border border-[#52ffac]/30 p-8 rounded-[2.5rem] space-y-6 shadow-2xl animate-fade-in-up relative overflow-hidden">
                              <div className="absolute top-0 right-0 p-8 opacity-10"><ShieldCheck className="w-24 h-24 text-[#52ffac]" /></div>
                              <div className="flex items-center gap-4 relative z-10">
                                 <div className="w-14 h-14 bg-[#52ffac] rounded-2xl flex items-center justify-center text-black shadow-lg shadow-[#52ffac]/20">
                                    <CheckCircle2 className="w-8 h-8" />
                                 </div>
                                 <div>
                                    <h4 className="text-xl font-black text-white uppercase tracking-tight italic">Protocolo Concluido</h4>
                                    <p className="text-[9px] text-[#52ffac] font-black uppercase tracking-widest">Validación de Garantía Pendiente</p>
                                 </div>
                              </div>
                              <p className="text-xs text-white/80 leading-relaxed max-w-sm relative z-10">
                                 El especialista ha certificado la finalización de las labores técnicas. Por favor, realice la inspección final, firme de conformidad para <span className="font-black text-[#52ffac]">activar su cobertura de garantía</span> y liberar el depósito en custodia.
                              </p>
                              <button
                                onClick={() => openModal('signature', { requestId: req.id })}
                                className="w-full py-5 bg-[#52ffac] text-black rounded-2xl text-[11px] font-black uppercase tracking-[0.2em] shadow-xl shadow-[#52ffac]/20 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-3 relative z-10"
                              >
                                 <Pencil className="w-4 h-4" /> Cerrar Ticket & Activar Garantía
                              </button>
                           </div>
                         )}
                      </div>
                    )}

                    {req.status === 'rated' && (
                      <div className={`p-6 md:p-8 rounded-[2rem] border space-y-5 shadow-2xl relative overflow-hidden ${req.warrantyClaim?.active ? 'bg-amber-500/10 border-amber-500/30' : 'bg-[#5d3cfe]/10 border-[#5d3cfe]/30'}`}>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
                          <div className="flex items-center gap-4">
                            <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg ${req.warrantyClaim?.active ? 'bg-amber-500 text-black' : 'bg-[#5d3cfe] text-white'}`}>
                              <ShieldCheck className="w-6 h-6" />
                            </div>
                            <div>
                              <h4 className="text-base md:text-lg font-black text-white uppercase tracking-tight italic">
                                {req.warrantyClaim?.active
                                  ? '🛡️ Reclamo de Garantía Activo (Retrabajo sin Costo)'
                                  : req.warrantyClaim?.status === 'resolved'
                                  ? '✅ Garantía Mantech Protection Atendida'
                                  : '🛡️ Cobertura Mantech Protection Activa (30 Días)'}
                              </h4>
                              <p className="text-[9px] font-black uppercase tracking-widest text-[#52ffac] mt-0.5">
                                Especialista Asignado: {req.techName} • Mano de Obra Correctiva B/. 0.00
                              </p>
                            </div>
                          </div>
                          {req.rating && (
                            <div className="px-4 py-2 bg-black/40 border border-white/10 rounded-xl text-[10px] font-black text-amber-400 uppercase tracking-widest self-start sm:self-auto">
                              ★ {req.rating}/5 Calificado
                            </div>
                          )}
                        </div>

                        {req.warrantyClaim?.active ? (
                          <div className="bg-black/50 p-5 rounded-2xl border border-amber-500/20 space-y-3 relative z-10">
                            <div className="flex items-center justify-between">
                              <span className="text-[9px] font-black uppercase tracking-widest text-amber-400">
                                Estado: {req.warrantyClaim.status === 'in_rework' ? '🛠️ Técnico Confirmado / En Atención' : '⏳ Técnico Notificado (SLA 24h)'}
                              </span>
                              <span className="text-[9px] font-bold text-[#c8c4d9]">
                                {new Date(req.warrantyClaim.claimedAt).toLocaleDateString('es-PA')}
                              </span>
                            </div>
                            <p className="text-xs text-white/90 italic">
                              Motivo reportado al técnico: "{req.warrantyClaim.reason}"
                            </p>
                            <div className="flex flex-wrap gap-3 pt-2">
                              <button
                                onClick={() => { setActiveChatRequestId(req.id); setTab('client', 'chat'); }}
                                className="px-5 py-3 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all"
                              >
                                Abrir Chat de Garantía con {req.techName}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-4 relative z-10">
                            <p className="text-xs text-[#c8c4d9] leading-relaxed">
                              Si el equipo <strong className="text-white">{req.assetName}</strong> presenta nuevamente la misma falla reportada dentro de los 30 días posservicio, activa la orden de <strong className="text-[#52ffac]">Retrabajo sin Costo</strong>. El sistema notificará de inmediato a <strong className="text-white">{req.techName}</strong> en su celular, reactivará el chat directo y alertará al Centro de Control (con respaldo de segundo especialista si no atiende en 24h).
                            </p>
                            <div className="flex flex-col sm:flex-row gap-3">
                              <button
                                onClick={() => {
                                  openModal('reason', {
                                    reasonTitle: '🛡️ Activar Garantía (Retrabajo sin Costo)',
                                    reasonPlaceholder: `Describe qué falla reincidente presenta ${req.assetName} para notificar de inmediato al técnico ${req.techName}...`,
                                    onReasonConfirm: (reason: string) => business.handleClaimWarranty(req.id, reason)
                                  });
                                }}
                                className="flex-1 py-4 bg-amber-500 text-black rounded-2xl text-[10px] font-black uppercase tracking-[0.15em] shadow-xl shadow-amber-500/20 hover:brightness-110 transition-all flex items-center justify-center gap-2"
                              >
                                <ShieldCheck className="w-4 h-4" /> Solicitar Retrabajo por Garantía (Notificar al Técnico)
                              </button>
                              <button
                                onClick={() => openModal('report', { request: req })}
                                className="px-6 py-4 bg-white/5 border border-white/10 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-white/10 transition-all"
                              >
                                Ver Acta / PDF
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {req.unforeseenProposal?.status === 'pending' && (
                      <div className="bg-rose-500/10 border border-rose-500/30 p-8 rounded-[2.5rem] space-y-6 animate-pulse hover:animate-none relative overflow-hidden">
                         <div className="absolute top-0 right-0 p-8 opacity-5"><Plus className="w-24 h-24 text-rose-500" /></div>
                         <div className="flex items-center gap-4 relative z-10">
                            <div className="w-12 h-12 bg-rose-600 rounded-2xl flex items-center justify-center text-white shadow-lg">
                               <AlertTriangle className="w-6 h-6" />
                            </div>
                            <div>
                               <h4 className="text-xl font-black text-white uppercase tracking-tight italic">Costo Extra Detectado</h4>
                               <p className="text-[9px] text-rose-500 font-black uppercase tracking-widest">Ajuste por Imprevisto en Sitio</p>
                            </div>
                         </div>

                         <div className="bg-black/60 p-6 rounded-3xl border border-white/5 space-y-4 relative z-10">
                            <div className="flex justify-between items-center border-b border-white/5 pb-4">
                               <div className="space-y-1">
                                  <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest leading-none">Inversión Adicional</span>
                                  <p className="text-[8px] text-[#52ffac] font-black uppercase tracking-tighter">B/. {(req.amountPaid || 0).toFixed(2)} ya pagados se restarán del total</p>
                               </div>
                               <div className="text-right">
                                  <span className="text-[10px] font-black text-[#5d3cfe] uppercase tracking-widest block mb-1">Monto a Liquidar</span>
                                  <p className="text-3xl font-black text-rose-500 italic leading-none">B/. {(req.unforeseenProposal.extraCost).toFixed(2)}</p>
                               </div>
                            </div>
                            <div className="space-y-2 pt-2">
                               <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest flex items-center gap-2">Análisis Técnico:</span>
                               <p className="text-xs text-white/80 italic leading-relaxed">"{req.unforeseenProposal.reason}"</p>
                            </div>
                         </div>

                         <div className="bg-[#52ffac]/5 border border-[#52ffac]/20 p-4 rounded-2xl flex items-center justify-between">
                            <span className="text-[9px] font-black text-[#52ffac] uppercase">Costo Final Acumulado (Total):</span>
                            <span className="text-sm font-black text-white">B/. {((req.amountPaid || 0) + (req.price || 0) + req.unforeseenProposal.extraCost - (req.amountPaid || 0)).toFixed(2)}</span>
                         </div>

                         <div className="flex gap-4 relative z-10">
                            <button
                              onClick={() => business.handleRespondToUnforeseen(req.id, false)}
                              className="flex-1 py-4 bg-white/5 border border-white/10 text-white rounded-2xl text-[9px] font-black uppercase hover:bg-rose-600 transition-all"
                            >
                              Rechazar (Pagar solo inspección)
                            </button>
                            <button
                              onClick={() => business.handleRespondToUnforeseen(req.id, true)}
                              className="flex-[1.5] py-4 bg-rose-600 text-white rounded-2xl text-[9px] font-black uppercase shadow-xl shadow-rose-600/20 hover:scale-[1.02] active:scale-95 transition-all"
                            >
                              Aceptar & Iniciar Trabajo
                            </button>
                         </div>
                      </div>
                    )}

                    {req.priceAdjustment?.status === 'pending' && (
                      <div className="bg-amber-500/10 border border-amber-500/30 p-8 rounded-[2.5rem] space-y-6 animate-pulse hover:animate-none relative overflow-hidden">
                         <div className="absolute top-0 right-0 p-8 opacity-5"><DollarSign className="w-24 h-24 text-amber-500" /></div>
                         <div className="flex items-center gap-4 relative z-10">
                            <div className="w-12 h-12 bg-amber-500 rounded-2xl flex items-center justify-center text-black shadow-lg shadow-amber-500/20">
                               <AlertTriangle className="w-6 h-6" />
                            </div>
                            <div>
                               <h4 className="text-xl font-black text-white uppercase tracking-tight italic">Propuesta de Ajuste Técnico</h4>
                               <p className="text-[9px] text-amber-500 font-black uppercase tracking-widest">Requiere su aprobación para continuar</p>
                            </div>
                         </div>

                         <div className="bg-black/60 p-6 rounded-3xl border border-white/5 space-y-4 relative z-10">
                            <div className="flex justify-between items-end border-b border-white/5 pb-4">
                               <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest">Nuevo Presupuesto Total</span>
                               <p className="text-3xl font-black text-[#52ffac] italic leading-none">B/. {req.priceAdjustment.newPrice.toFixed(2)}</p>
                            </div>
                            <div className="space-y-2 pt-2">
                               <span className="text-[10px] font-black text-[#474556] uppercase tracking-widest flex items-center gap-2"><FileText className="w-3.5 h-3.5" /> Justificación del Especialista:</span>
                               <p className="text-xs text-white/80 italic leading-relaxed">"{req.priceAdjustment.reason}"</p>
                            </div>
                         </div>

                         <div className="flex gap-4 relative z-10">
                            <button
                              onClick={() => business.handleRespondToAdjustment(req.id, false)}
                              className="flex-1 py-4 bg-white/5 border border-white/10 text-white rounded-2xl text-[9px] font-black uppercase hover:bg-rose-600 transition-all"
                            >
                              Rechazar
                            </button>
                            <button
                              onClick={() => business.handleRespondToAdjustment(req.id, true)}
                              className="flex-[1.5] py-4 bg-amber-500 text-black rounded-2xl text-[9px] font-black uppercase shadow-xl shadow-amber-500/20 hover:scale-[1.02] active:scale-95 transition-all"
                            >
                              Aceptar Ajuste & Proceder
                            </button>
                         </div>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="py-20 bg-[#121317] border border-dashed border-white/5 rounded-[3rem] text-center opacity-40">
                   <p className="text-[10px] font-black uppercase tracking-widest italic">No hay servicios registrados en el sistema.</p>
                </div>
              )}

              {/* NUEVA SECCIÓN: ALERTAS DE SEGURIDAD PRE-VIAJE */}
              <h3 className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em] ml-2 pt-6 flex items-center gap-2">
                 <ShieldAlert className="w-3.5 h-3.5 text-rose-500" /> Alertas de Seguridad Pre-Viaje
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                 {assets.some(a => (a.preTripInspections || []).some(i => i.result === 'warning')) ? (
                   assets.flatMap(a => (a.preTripInspections || []).filter(i => i.result === 'warning').map(i => ({ ...i, assetName: a.name }))).sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((insp, idx) => (
                    <div key={idx} className="bg-rose-500/5 border border-rose-500/20 p-6 rounded-[2rem] space-y-4 relative overflow-hidden group">
                       <div className="flex justify-between items-start">
                          <div>
                             <h4 className="text-sm font-black text-white uppercase tracking-tight">{insp.assetName}</h4>
                             <p className="text-[8px] text-rose-500 font-black uppercase mt-1">
                                {new Date(insp.date).toLocaleDateString()} • {new Date(insp.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()} • FALLO DETECTADO
                             </p>
                          </div>
                          <AlertTriangle className="w-5 h-5 text-rose-500 animate-pulse" />
                       </div>

                       <div className="space-y-2">
                          <p className="text-[7px] font-black text-[#474556] uppercase tracking-widest">Puntos Críticos con Fallo:</p>
                          <div className="flex flex-wrap gap-2">
                             {insp.items.filter((i: any) => i.status === 'fail').map((item: any, iIdx: number) => (
                                <span key={iIdx} className="px-2 py-1 bg-rose-500 text-white text-[7px] font-black rounded-md uppercase">
                                   {item.label}
                                </span>
                             ))}
                          </div>
                       </div>

                       <div className="pt-2 border-t border-white/5">
                          <p className="text-[9px] text-white/40 font-black uppercase tracking-widest mb-1">Comentarios:</p>
                          <p className="text-[10px] text-white/60 italic">"{insp.observations || 'Sin comentarios técnicos adicionales'}"</p>
                       </div>
                    </div>
                   ))
                 ) : (
                    <div className="col-span-full py-12 bg-[#121317] border border-dashed border-white/5 rounded-[2.5rem] text-center opacity-30">
                       <ShieldCheck className="w-8 h-8 mx-auto mb-3 text-[#52ffac]" />
                       <p className="text-[9px] font-black uppercase tracking-widest">No hay alertas de seguridad pendientes.</p>
                    </div>
                 )}
              </div>
            </div>

            {/* COLUMNA DERECHA: HISTORIAL UNIFICADO DE COMBUSTIBLE */}
            <div className="space-y-6">
               <h3 className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em] ml-2 flex items-center gap-2">
                  <Fuel className="w-3.5 h-3.5" /> Auditoría de Combustible
               </h3>
               <div className="bg-[#121317] border border-white/5 rounded-[2.5rem] p-6 space-y-4 shadow-2xl min-h-[450px]">
                  {assets.some(a => (a.fuelLogs || []).length > 0) ? (
                    assets.flatMap(a => (a.fuelLogs || []).map(l => ({ ...l, assetName: a.name }))).sort((a,b) => new Date(b.date).getTime() - new Date(a.date).getTime()).slice(0, 10).map((log, idx) => (
                      <div key={idx} className="bg-[#0d0e12] p-4 rounded-2xl border border-white/5 flex items-center justify-between group hover:border-[#52ffac]/30 transition-all shadow-lg">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 bg-white/5 rounded-xl flex items-center justify-center text-[#52ffac]/40 shadow-inner"><Fuel className="w-4 h-4" /></div>
                          <div>
                            <p className="text-[10px] font-black text-white uppercase leading-none">{log.assetName}</p>
                            <p className="text-[7px] text-[#474556] font-bold uppercase mt-1">{new Date(log.date).toLocaleDateString()} • {log.gallons.toFixed(2)} Gal.</p>
                          </div>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-black text-[#52ffac]">${log.price.toFixed(2)}</p>
                          <p className="text-[6px] text-[#474556] font-black uppercase tracking-widest">Validado</p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center text-center p-10 space-y-4 opacity-20">
                       <History className="w-8 h-8 text-[#474556]" />
                       <p className="text-[9px] font-black text-[#474556] uppercase tracking-widest leading-relaxed">Sin movimientos de carga detectados.</p>
                    </div>
                  )}
               </div>
            </div>
          </div>
        </div>
      )}

      {clientTab === 'inventory' && (
        <InventoryModule
          items={inventory}
          assets={assets}
          onUpdateQuantity={business.handleUpdateInventoryQuantity}
          onAddItem={business.handleAddInventoryItem}
          onDeleteItem={business.handleDeleteInventoryItem}
          onUpdateItem={business.handleUpdateInventoryItem}
        />
      )}

      {clientTab === 'subscriptions' && (
        <SubscriptionModule
          subscription={subscription}
          daysUntilExpiration={daysUntilExpiration}
          graceDaysRemaining={graceDaysRemaining}
          onUpgrade={(planId) => {
            if (planId === 'plan-free') {
              business.handleApproveSubscription(user!.uid, planId);
            } else {
              openModal('payment', { plan: planId });
            }
          }}
          role="client"
        />
      )}

      {clientTab === 'chat' && (
        <div className="h-auto md:h-[650px] flex flex-col md:flex-row gap-4 md:gap-6 animate-fade-in-up">
           {/* Lista de Chats Activos */}
           <div className="w-full md:w-80 max-h-[220px] md:max-h-none md:h-full bg-[#121317] border border-white/5 rounded-[2rem] flex flex-col overflow-hidden shrink-0 shadow-2xl">
              <div className="p-4 md:p-6 border-b border-white/5 bg-white/[0.02]">
                 <h3 className="text-[10px] font-black text-white uppercase tracking-[0.3em]">Canales Técnicos</h3>
              </div>
              <div className="flex-1 overflow-y-auto p-3 md:p-4 space-y-2 md:space-y-3 custom-scrollbar">
                 {requestsWithChat.map(r => (
                    <button
                      key={r.id}
                      onClick={() => setActiveChatRequestId(r.id)}
                      className={`w-full p-4 md:p-5 rounded-[1.5rem] text-left transition-all border group relative overflow-hidden ${activeChatRequestId === r.id ? 'bg-[#5d3cfe] border-[#5d3cfe] text-white shadow-xl' : 'bg-white/5 border-white/5 text-[#c8c4d9] hover:bg-white/10 hover:border-white/10'}`}
                    >
                       {activeChatRequestId !== r.id && (
                          <div className="absolute top-0 left-0 w-1 h-full bg-[#5d3cfe] opacity-0 group-hover:opacity-100 transition-opacity"></div>
                       )}
                       <div className="flex justify-between items-center mb-1">
                          <p className={`text-[9px] font-black uppercase tracking-widest ${activeChatRequestId === r.id ? 'text-white/70' : 'text-[#5d3cfe]'}`}>{r.assetName}</p>
                          <ChevronRight className={`w-3 h-3 transition-transform ${activeChatRequestId === r.id ? 'translate-x-1' : 'opacity-20'}`} />
                       </div>
                       <p className="text-sm font-black truncate uppercase tracking-tight">{r.techName}</p>
                    </button>
                 ))}
                 {requestsWithChat.length === 0 && (
                    <div className="py-20 text-center space-y-4 opacity-20">
                       <MessageSquare className="w-8 h-8 mx-auto" />
                       <p className="text-[8px] font-black uppercase tracking-[0.3em]">Sin chats activos</p>
                    </div>
                 )}
              </div>
           </div>

           {/* Ventana de Mensajería */}
           <div className="flex-1 min-w-0 h-[560px] md:h-full">
              <SupportChatWidget
                role="client"
                request={activeRequestForChat || null}
                messages={chatMessages}
                onSendMessage={(txt, img) => {
                  if (!activeChatRequestId) return;
                  addDoc(collection(db, "messages"), {
                    requestId: activeChatRequestId,
                    sender: 'client',
                    text: txt,
                    image: img || null,
                    timestamp: serverTimestamp()
                  });
                }}
                onStartVideoCall={(room, voice) => {
                  openModal('videoCall', { videoRoom: room, isVoiceOnly: voice });
                  if (activeChatRequestId) {
                    addDoc(collection(db, "messages"), {
                      requestId: activeChatRequestId,
                      sender: 'client',
                      text: voice ? '📞 [Llamada de voz iniciada]' : '📹 [Videollamada iniciada]',
                      callRoom: room,
                      isVoiceOnly: Boolean(voice),
                      timestamp: serverTimestamp()
                    });
                  }
                }}
              />
           </div>
        </div>
      )}

      {clientTab === 'audit' && (() => {
        const nowMs = Date.now();
        const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
        const fuelAssets = assets.filter(a => ['car', 'moto', 'generator'].includes(a.type));

        const auditRows = assets.map(a => {
          const dueIso = a.nextMaintenanceDate ? String(a.nextMaintenanceDate).slice(0, 10) : '';
          const dueMs = dueIso ? new Date(`${dueIso}T23:59:59`).getTime() : NaN;
          const hasUrgentRem = reminders.some(r => r.assetId === a.id && r.status === 'urgent');
          const isOverdue = !Number.isNaN(dueMs) && dueMs < nowMs;
          const isUpcoming = !Number.isNaN(dueMs) && !isOverdue && (dueMs - nowMs) <= sevenDaysMs;
          const status: 'overdue' | 'upcoming' | 'ok' =
            isOverdue ? 'overdue' : (isUpcoming || hasUrgentRem ? 'upcoming' : 'ok');

          const logs = a.fuelLogs || [];
          const fuelSpend = logs.reduce((s, l) => s + Number(l.price || 0), 0);
          const anomalies = logs.filter(l => l.status === 'anomaly').length;
          const maintSpend = Number(a.totalMaintenanceSpend || 0);

          return {
            asset: a,
            dueIso,
            status,
            fuelLogsCount: logs.length,
            anomalies,
            fuelSpend,
            maintSpend
          };
        });

        const totalAudited = auditRows.length;
        const okCount = auditRows.filter(r => r.status === 'ok').length;
        const attentionCount = totalAudited - okCount;
        const operativityPct = totalAudited > 0 ? Number(((okCount / totalAudited) * 100).toFixed(1)) : 100;
        const totalFuelLogs = auditRows.reduce((s, r) => s + r.fuelLogsCount, 0);
        const totalAnomalies = auditRows.reduce((s, r) => s + r.anomalies, 0);
        const totalSpend = auditRows.reduce((s, r) => s + r.maintSpend + r.fuelSpend, 0);

        const handleExportAuditExcel = (signedExecutive: boolean) => {
          const dateTag = new Date().toISOString().split('T')[0];
          const auditCode = `MP-AUD-${Date.now().toString(36).toUpperCase()}`;
          const detailSheet = auditRows.map((r, idx) => ({
            'No.': idx + 1,
            'Activo / Equipo': r.asset.name,
            'Placa / Serie': r.asset.licensePlate || r.asset.serialNumber || '---',
            'Categoría': r.asset.category || 'GENERAL',
            'Sede': r.asset.location || 'Principal',
            'Último Mtto': r.asset.lastMaintenanceDate || '---',
            'Próximo Mtto': r.dueIso || '---',
            'Cargas Combustible': r.fuelLogsCount,
            'Anomalías Combustible': r.anomalies,
            'Inversión Total ($)': Number((r.maintSpend + r.fuelSpend).toFixed(2)),
            'Estado Cumplimiento': r.status === 'overdue' ? 'VENCIDO' : r.status === 'upcoming' ? 'PRÓXIMO / URGENTE' : 'AL DÍA'
          }));

          const wb = XLSX.utils.book_new();
          if (signedExecutive) {
            const summarySheet = [
              { 'Campo': 'Código de Auditoría Firmada', 'Valor': auditCode },
              { 'Campo': 'Empresa / Titular', 'Valor': userData?.company || loggedInName || 'Cliente MantechPro' },
              { 'Campo': 'Fecha de Emisión', 'Valor': new Date().toLocaleString('es-PA') },
              { 'Campo': 'Plan Certificado', 'Valor': subscription.planId.replace('plan-', '').toUpperCase() },
              { 'Campo': 'Total Equipos Auditados', 'Valor': totalAudited },
              { 'Campo': 'Índice de Operatividad (%)', 'Valor': `${operativityPct}%` },
              { 'Campo': 'Equipos Al Día', 'Valor': okCount },
              { 'Campo': 'Equipos con Atención / Vencidos', 'Valor': attentionCount },
              { 'Campo': 'Anomalías de Combustible', 'Valor': totalAnomalies },
              { 'Campo': 'Inversión Acumulada ($)', 'Valor': Number(totalSpend.toFixed(2)) },
              { 'Campo': 'Sello de Validación', 'Valor': 'CERTIFICADO DIGITAL MANTECHPRO PA' }
            ];
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summarySheet), "Resumen_Firmado");
          }
          XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailSheet.length > 0 ? detailSheet : [{ 'Estado': 'Sin equipos registrados' }]), "Detalle_Cumplimiento");
          downloadWorkbookAsExcel(wb, signedExecutive ? `Auditoria_Firmada_${dateTag}.xlsx` : `Reporte_Auditoria_${dateTag}.xlsx`);
          toast.success(signedExecutive ? `Auditoría Mensual Firmada (${auditCode}) descargada.` : "Reporte de Auditoría Excel descargado.");
        };

        return (
        <div className="space-y-8 animate-fade-in pb-16">
           <header className="flex flex-col md:flex-row justify-between items-start md:items-end gap-4">
              <div>
                 <h1 className="text-3xl sm:text-4xl font-black text-white uppercase tracking-tighter">
                   Auditoría y <span className="text-[#5d3cfe]">Combustible</span>
                 </h1>
                 <p className="text-[10px] text-[#8a879d] font-black uppercase tracking-[0.25em] mt-2">
                   Cumplimiento Técnico Real e Inteligencia de Consumo
                 </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  onClick={() => handleExportAuditExcel(false)}
                  className="px-5 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-2"
                >
                  <Download className="w-4 h-4 text-[#52ffac]" /> Exportar Excel (.xlsx)
                </button>
                {subscription.planId === 'plan-enterprise' && (
                  <button
                    onClick={() => handleExportAuditExcel(true)}
                    className="px-6 py-3 bg-amber-500 text-black rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-amber-500/20 hover:brightness-110 active:scale-95 transition-all flex items-center gap-2"
                  >
                    <FileCheck2 className="w-4 h-4" /> Auditoría Mensual Firmada
                  </button>
                )}
              </div>
           </header>

           {/* KPIs Reales en Vivo */}
           <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-6 bg-[#121317] border border-white/10 rounded-[2rem] space-y-3">
                 <div className="flex justify-between items-start gap-2">
                   <span className="text-[10px] font-black uppercase tracking-widest text-[#c8c4d9]/70">Índice Operatividad</span>
                   <div className={`p-2 rounded-xl shrink-0 ${operativityPct >= 95 ? 'bg-[#52ffac]/15 text-[#52ffac]' : operativityPct >= 70 ? 'bg-amber-500/15 text-amber-400' : 'bg-rose-500/15 text-rose-400'}`}>
                      <ShieldCheck className="w-4 h-4" />
                   </div>
                 </div>
                 <p className={`text-3xl sm:text-4xl font-black tracking-tighter ${operativityPct >= 95 ? 'text-[#52ffac]' : operativityPct >= 70 ? 'text-amber-400' : 'text-rose-400'}`}>
                   {operativityPct}%
                 </p>
                 <p className="text-[10px] text-[#8a879d] font-bold uppercase">
                   {okCount} de {totalAudited} al día · Meta &gt;95%
                 </p>
              </div>

              <div className="p-6 bg-[#121317] border border-white/10 rounded-[2rem] space-y-3">
                 <div className="flex justify-between items-start gap-2">
                   <span className="text-[10px] font-black uppercase tracking-widest text-rose-400">Requieren Atención</span>
                   <div className="p-2 rounded-xl bg-rose-500/15 text-rose-400 shrink-0">
                      <ShieldAlert className="w-4 h-4" />
                   </div>
                 </div>
                 <p className="text-3xl sm:text-4xl font-black tracking-tighter text-rose-400">{attentionCount}</p>
                 <p className="text-[10px] text-[#8a879d] font-bold uppercase">
                   Vencidos o próximos (≤ 7 días)
                 </p>
              </div>

              <div className="p-6 bg-[#121317] border border-white/10 rounded-[2rem] space-y-3">
                 <div className="flex justify-between items-start gap-2">
                   <span className="text-[10px] font-black uppercase tracking-widest text-[#c7bfff]">Cargas Combustible</span>
                   <div className="p-2 rounded-xl bg-[#5d3cfe]/15 text-[#c7bfff] shrink-0">
                      <Fuel className="w-4 h-4" />
                   </div>
                 </div>
                 <p className="text-3xl sm:text-4xl font-black tracking-tighter text-white">{totalFuelLogs}</p>
                 <p className={`text-[10px] font-bold uppercase ${totalAnomalies > 0 ? 'text-rose-400' : 'text-[#52ffac]'}`}>
                   {totalAnomalies > 0 ? `⚠️ ${totalAnomalies} anomalía(s) detectada(s)` : 'Sin anomalías detectadas'}
                 </p>
              </div>

              <div className="p-6 bg-[#121317] border border-white/10 rounded-[2rem] space-y-3">
                 <div className="flex justify-between items-start gap-2">
                   <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">Gasto Auditado</span>
                   <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 shrink-0">
                      <DollarSign className="w-4 h-4" />
                   </div>
                 </div>
                 <p className="text-3xl sm:text-4xl font-black tracking-tighter text-amber-400">
                   B/. {totalSpend.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                 </p>
                 <p className="text-[10px] text-[#8a879d] font-bold uppercase">
                   Mantenimiento + Combustible
                 </p>
              </div>
           </div>

           {/* Tabla Real de Cumplimiento por Activo */}
           <div className="bg-[#121317] border border-white/10 rounded-[2rem] overflow-hidden shadow-xl">
             <div className="px-6 py-4 border-b border-white/5 flex items-center justify-between">
               <div>
                 <h3 className="text-xs font-black text-white uppercase tracking-widest">Matriz de Cumplimiento por Activo</h3>
                 <p className="text-[10px] text-[#8a879d] font-medium mt-0.5">Estado real de cronograma preventivo y trazabilidad de combustible</p>
               </div>
               <span className="px-3 py-1 bg-white/5 border border-white/10 rounded-full text-[9px] font-black text-[#c7bfff] uppercase">
                 {totalAudited} Activos
               </span>
             </div>
             <div className="overflow-x-auto custom-scrollbar">
               <table className="w-full text-left border-collapse min-w-[720px]">
                 <thead>
                   <tr className="bg-black/40 border-b border-white/5 text-[9px] font-black uppercase tracking-widest text-[#8a879d]">
                     <th className="p-4">Activo / Placa</th>
                     <th className="p-4">Último Mtto</th>
                     <th className="p-4">Próximo Mtto</th>
                     <th className="p-4 text-center">Combustible</th>
                     <th className="p-4 text-center">Estado</th>
                     <th className="p-4 text-right">Reporte</th>
                   </tr>
                 </thead>
                 <tbody className="divide-y divide-white/5 text-xs">
                   {auditRows.length === 0 ? (
                     <tr>
                       <td colSpan={6} className="p-10 text-center text-[#8a879d] font-bold">
                         Registra tus equipos o vehículos para activar la matriz de auditoría en tiempo real.
                       </td>
                     </tr>
                   ) : (
                     auditRows.map(r => (
                       <tr key={r.asset.id} className="hover:bg-white/[0.02] transition-colors">
                         <td className="p-4">
                           <div className="font-black text-white uppercase">{r.asset.name}</div>
                           <div className="text-[10px] text-[#8a879d] font-mono">
                             {r.asset.licensePlate || r.asset.serialNumber || r.asset.category || 'GENERAL'}
                           </div>
                         </td>
                         <td className="p-4 font-mono text-[#c8c4d9]">{r.asset.lastMaintenanceDate || '---'}</td>
                         <td className="p-4 font-mono text-white font-bold">{r.dueIso || '---'}</td>
                         <td className="p-4 text-center">
                           <span className="font-mono font-bold text-white">{r.fuelLogsCount}</span>
                           {r.anomalies > 0 && (
                             <span className="ml-1.5 px-2 py-0.5 bg-rose-500/15 text-rose-400 rounded-full text-[9px] font-black">
                               {r.anomalies} alerta
                             </span>
                           )}
                         </td>
                         <td className="p-4 text-center">
                           <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase border ${
                             r.status === 'overdue'
                               ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                               : r.status === 'upcoming'
                                 ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                                 : 'bg-[#52ffac]/15 text-[#52ffac] border-[#52ffac]/30'
                           }`}>
                             {r.status === 'overdue' ? 'Vencido' : r.status === 'upcoming' ? 'Próximo' : 'Al Día'}
                           </span>
                         </td>
                         <td className="p-4 text-right">
                           <button
                             onClick={() => openModal('engineeringReport', { asset: r.asset })}
                             className="px-3 py-1.5 bg-[#5d3cfe]/15 hover:bg-[#5d3cfe] text-[#c7bfff] hover:text-white border border-[#5d3cfe]/30 rounded-xl text-[9px] font-black uppercase transition-all"
                           >
                             Ver Ficha
                           </button>
                         </td>
                       </tr>
                     ))
                   )}
                 </tbody>
               </table>
             </div>
           </div>

           {/* Auditoría de Combustible IA integrada en la pestaña Combustible */}
           {fuelAssets.length > 0 && (
             <FuelAuditModule
               assets={fuelAssets}
               onSaveLog={business.handleAddFuelLog}
             />
           )}
        </div>
        );
      })()}

      {clientTab === 'team' && (
        <EnterpriseTeamManager
          companyId={userData?.companyId || user?.uid || ''}
          companyName={userData?.company || loggedInName || 'Empresa MantechPro'}
          currentSubRole={subRole}
          assets={assets}
          onSwitchSubRole={handleSwitchSubRole}
          planId={subscription.planId}
          onUpgrade={() => setTab('client', 'subscriptions')}
        />
      )}

      {clientTab === 'settings' && (
        <div className="max-w-3xl mx-auto space-y-8 pb-20 animate-fade-in text-center">
           <header className="space-y-4">
              <h2 className="text-4xl font-black text-white uppercase tracking-tighter">{t('settings_title_client', 'Ajustes de Cuenta')}</h2>
              <p className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em]">{t('settings_desc_client', 'Gestión de Seguridad e Identidad')}</p>
           </header>

           {/* Perfil del Cliente */}
           <div className="bg-[#121317] border border-white/5 p-6 sm:p-8 rounded-[2rem] flex flex-col sm:flex-row items-center justify-between gap-6 shadow-2xl">
              <div className="flex items-center gap-4 text-left min-w-0 w-full sm:w-auto">
                 <div className="w-14 h-14 rounded-2xl bg-[#5d3cfe]/10 border border-[#5d3cfe]/30 flex items-center justify-center text-[#5d3cfe] font-black text-xl shrink-0">
                    {userData?.name?.[0] || loggedInName?.[0] || 'C'}
                 </div>
                 <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                       <h3 className="text-base sm:text-lg font-black text-white uppercase tracking-tight truncate">{userData?.name || loggedInName || 'Cliente MantechPro'}</h3>
                       <span className="px-2 py-0.5 bg-[#5d3cfe]/20 text-[#c7bfff] rounded text-[8px] font-black uppercase">Cliente</span>
                    </div>
                    <p className="text-xs text-[#8e8d9a] font-medium truncate">{user?.email || '---'}</p>
                    <div className="flex items-center gap-3 mt-1 flex-wrap text-[10px] text-[#7a788d] font-bold">
                       {userData?.phone && <span>Tel: {userData.phone}</span>}
                       {userData?.company && <span>• {userData.company}</span>}
                       {userData?.location && <span>• {userData.location}</span>}
                    </div>
                 </div>
              </div>
              <button
                onClick={() => openModal('editProfile')}
                className="w-full sm:w-auto px-6 py-3 bg-[#5d3cfe] hover:bg-[#4d2ee0] text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-lg shadow-[#5d3cfe]/20 transition-all flex items-center justify-center gap-2 shrink-0 active:scale-95 cursor-pointer"
              >
                 <Pencil className="w-4 h-4" /> Editar Perfil
              </button>
           </div>

           {/* Selector de Idioma en Ajustes */}
           <div className="bg-[#121317] border border-white/5 p-8 rounded-[2.5rem] flex flex-col items-center gap-6 shadow-2xl">
              <div className="space-y-2">
                 <h4 className="text-xs font-black text-white uppercase tracking-widest">{t('language_preference', 'Preferencia de Idioma')}</h4>
                 <p className="text-[9px] text-[#474556] font-bold uppercase tracking-widest">{t('language_desc', 'Seleccione el idioma de la interfaz del ecosistema.')}</p>
              </div>
              <div className="flex bg-[#1c1d21] p-1.5 rounded-2xl border border-[#2a2b2f] w-full max-w-xs">
                 <button
                   onClick={() => i18n.changeLanguage('es')}
                   className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase transition-all ${i18n.language.startsWith('es') ? 'bg-[#5d3cfe] text-white shadow-lg' : 'text-[#474556] hover:text-[#c8c4d9]'}`}
                 >
                   Español (PA)
                 </button>
                 <button
                   onClick={() => i18n.changeLanguage('en')}
                   className={`flex-1 py-3 rounded-xl text-[10px] font-black uppercase transition-all ${i18n.language.startsWith('en') ? 'bg-[#5d3cfe] text-white shadow-lg' : 'text-[#474556] hover:text-[#c8c4d9]'}`}
                 >
                   English (US)
                 </button>
              </div>
           </div>

           <MantechIDModule
              mantechId={{ status: userData?.recordStatus || 'unverified', idNumber: '' }}
              onUpload={(type, file) => business.handleUploadMantechDocument('client', type, file)}
              role="client"
              cedula={userData?.cedula}
              plan={subscription.planId}
           />
           <button onClick={logout} className="px-12 py-4 border border-rose-500/30 text-rose-500 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-rose-600 hover:text-white transition-all shadow-xl mt-12">Cerrar Sesión Segura</button>
        </div>
      )}

      {/* Modal Global de Emergencia SOS 24/7 con Ubicación GPS Real (accesible desde Dashboard y Mapa de Flota) */}
      <HomeEmergencySOS
        isOpen={isHomeSOSOpen}
        onClose={() => setIsHomeSOSOpen(false)}
        assets={assets}
        technicians={technicians}
        onCallTech={(tech, loc) => {
          const gpsLine = loc.lat !== null && loc.lng !== null
            ? ` | GPS: https://www.google.com/maps?q=${loc.lat.toFixed(6)},${loc.lng.toFixed(6)}`
            : '';
          const refLine = loc.reference ? ` | Dirección: ${loc.reference}` : '';
          business.handleRequestQuote(
            tech.id,
            loc.assetId || assets[0]?.id || 'unknown',
            `🚨 EMERGENCIA SOS 24/7${refLine}${gpsLine}`
          );
          setIsHomeSOSOpen(false);
        }}
        onSendCentralSOS={async (loc) => {
          const targetAsset = assets.find(a => a.id === loc.assetId) || assets[0];
          const gpsUrl = loc.lat !== null && loc.lng !== null
            ? `https://www.google.com/maps?q=${loc.lat.toFixed(6)},${loc.lng.toFixed(6)}`
            : 'Sin GPS capturado';
          const coordsLabel = loc.lat !== null && loc.lng !== null
            ? `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`
            : 'Sin coordenadas';
          const summary = `🚨 EMERGENCIA SOS 24/7 — ${loggedInName || user?.email || 'Cliente'} | Equipo: ${targetAsset?.name || 'General'}${loc.reference ? ` | Dirección: ${loc.reference}` : ''} | GPS: ${gpsUrl}`;

          try {
            await addDoc(collection(db, "support_tickets"), {
              userId: user?.uid || 'unknown',
              userName: loggedInName || 'Cliente',
              userEmail: user?.email || '',
              subject: `🚨 EMERGENCIA SOS 24/7: ${targetAsset?.name || 'Asistencia Inmediata'}`,
              message: summary,
              priority: 'critical',
              status: 'open',
              coordinates: coordsLabel,
              createdAt: serverTimestamp()
            });
            await business.notifyAdmin(
              `🚨 ALERTA SOS 24/7: ${loggedInName || 'Cliente'}`,
              `${targetAsset?.name || 'Emergencia'} — ${loc.reference || coordsLabel}`
            );
            if (targetAsset?.id && loc.lat !== null && loc.lng !== null) {
              await updateDoc(doc(db, "assets", targetAsset.id), {
                latitude: loc.lat,
                longitude: loc.lng,
                emergencyAlert: {
                  active: true,
                  reportedBy: loggedInName || 'Cliente',
                  reason: loc.reference || 'Emergencia SOS 24/7',
                  coordinates: coordsLabel,
                  timestamp: new Date().toISOString()
                }
              }).catch(() => {});
            }
            toast.success("🚨 Alerta SOS enviada a Central MantechPro con tu ubicación GPS.");
            setIsHomeSOSOpen(false);
          } catch (err) {
            console.error("Error enviando SOS a central:", err);
            toast.error("No se pudo enviar la alerta SOS. Intenta nuevamente.");
          }
        }}
      />
    </div>
  );
}
