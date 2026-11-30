import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Zap, Package, MessageSquare, Calendar, MapPin, ChevronRight, Clock, FileText, Navigation, Wrench, BellRing, Gavel, ShieldAlert,
  Check, Trash2, CheckCircle2, AlertTriangle, Pencil, Star, DollarSign, Plus, Inbox, Layers, PieChart, ShieldCheck, Download, ListChecks, Lock, Building2, Eye
} from 'lucide-react';
import { doc, updateDoc, collection, addDoc, serverTimestamp, query, where, orderBy, onSnapshot } from 'firebase/firestore';
import { db } from '../../firebase';
import { toast } from 'react-hot-toast';
import { TechProfile, ChatMessage } from '../../types';
import TechWalletModule from '../../components/TechWalletModule';
import TechCredential from '../../components/TechCredential';
import SupportChatWidget from '../../components/SupportChatWidget';
import MantechIDModule from '../../components/MantechIDModule';
import SubscriptionModule from '../../components/SubscriptionModule';
import InventoryModule from '../../components/InventoryModule';
import CommunityModule from '../../components/CommunityModule';
import ConfirmationModal from '../../components/ConfirmationModal';
import MarketingBanner from '../../components/MarketingBanner';
import PTTRadioModule from '../../components/PTTRadioModule';
import ProofOfWorkModule from '../../components/ProofOfWorkModule';
import { Geolocation } from '@capacitor/geolocation';
import { useAuth } from '../../context/AuthContext';
import { useData } from '../../context/DataContext';
import { useUI } from '../../context/UIContext';
import { useBusinessLogic } from '../../hooks/useBusinessLogic';

export default function TechDashboard() {
  const { t, i18n } = useTranslation();
  const { user, loggedInName, userData, subscription, logout, daysUntilExpiration, graceDaysRemaining } = useAuth();
  const { requests, agenda, technicians, inventory, assets } = useData();
  const { tabs, setTab, openModal } = useUI();
  const business = useBusinessLogic();

  const techTab = tabs.tech;
  const techProfile = technicians.find(t => t.userId === user?.uid) || { id: 'new', name: loggedInName, category: 'mecanico' } as TechProfile;

  // Detección de Asignación a Camión / Cuadrilla de Flota
  const assignedAsset = assets.find(a => 
    (a.driverName && (
      a.driverName.toLowerCase().trim() === (techProfile.name || '').toLowerCase().trim() ||
      a.driverName.toLowerCase().trim() === (loggedInName || '').toLowerCase().trim() ||
      a.driverName.toLowerCase().trim() === (user?.email || '').toLowerCase().trim()
    )) ||
    (a.assignedTechId && (a.assignedTechId === techProfile.id || a.assignedTechId === user?.uid)) ||
    (techProfile.assignedAssetId && a.id === techProfile.assignedAssetId)
  );

  const isFleetDriver = Boolean(assignedAsset || techProfile.isFleetMember || techProfile.companyId);

  // Lógica de Chat Dinámica
  const [activeChatRequestId, setActiveChatRequestId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [proofOfWorkRequestId, setProofOfWorkRequestId] = useState<string | null>(null);
  const [bidDrafts, setBidDrafts] = useState<Record<string, { price: string; notes: string }>>({});

  const requestsWithChat = requests.filter(r => r.techId === techProfile.id && ['accepted', 'executing', 'completed', 'rated', 'disputed'].includes(r.status));

  useEffect(() => {
    if (!activeChatRequestId && requestsWithChat.length > 0) {
      setActiveChatRequestId(requestsWithChat[0].id);
    }
  }, [requestsWithChat, activeChatRequestId]);

  useEffect(() => {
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
      (err) => console.warn("Tech chat messages error:", err)
    );
  }, [activeChatRequestId]);

  const activeRequestForChat = requests.find(r => r.id === activeChatRequestId);

  // Lógica de Fidelidad
  const [isLoyaltyProcessing, setIsLoyaltyProcessing] = useState(false);
  const [loyaltyConfirm, setLoyaltyConfirm] = useState<{ name: string; cost: number } | null>(null);

  const executeRedeem = async (benefitName: string, cost: number) => {
    setIsLoyaltyProcessing(true);
    const success = await business.handleRedeemPoints(techProfile.id!, cost, benefitName);
    setIsLoyaltyProcessing(false);
    if (success) setLoyaltyConfirm(null);
  };

  const handleRedeemPoints = (benefitName: string, cost: number) => {
    const currentPoints = Number(techProfile.loyaltyPoints || 0);
    if (currentPoints < cost) {
      toast.error(`Puntos insuficientes. Requiere ${cost} pts.`);
      return;
    }
    setLoyaltyConfirm({ name: benefitName, cost });
  };

  const handleWithdraw = async (targetTechId: string, amount: number) => {
    const idToUse = targetTechId || techProfile.id;
    if (!idToUse || idToUse === 'new') {
      toast.error("Perfil de técnico no inicializado");
      return;
    }
    try {
      const currentWallet = techProfile.wallet || { balance: 0, pendingBalance: 0, transactions: [] };
      if (amount > (currentWallet.balance || 0)) {
        toast.error("El monto solicitado supera el balance disponible.");
        return;
      }

      const txId = `tx_${Date.now()}`;
      const newTransaction = {
        id: txId,
        type: 'debit' as const,
        description: `Solicitud de Retiro a ${currentWallet.bankName || 'Banco / Yappy'}`,
        amount: amount,
        date: new Date().toISOString(),
        status: 'pending' as const
      };

      const updatedWallet = {
        ...currentWallet,
        balance: Math.max(0, (currentWallet.balance || 0) - amount),
        pendingBalance: (currentWallet.pendingBalance || 0) + amount,
        transactions: [newTransaction, ...(currentWallet.transactions || [])]
      };

      await updateDoc(doc(db, "technicians", idToUse), {
        wallet: updatedWallet
      });

      const activeTechPlan = techProfile.plan || (subscription.planId === 'plan-enterprise' ? 'enterprise' : subscription.planId === 'plan-pro' ? 'pro' : 'basic');
      const slaMeta = activeTechPlan === 'enterprise'
        ? { priority: '24h', label: '24 HORAS (Partner Élite)' }
        : activeTechPlan === 'pro'
          ? { priority: '48h', label: '48 HORAS (Técnico Pro)' }
          : { priority: '5d', label: '5 DÍAS HÁBILES (Standard)' };

      await addDoc(collection(db, "payouts"), {
        techId: idToUse,
        techName: techProfile.name || loggedInName,
        techPlan: activeTechPlan,
        slaPriority: slaMeta.priority,
        slaLabel: slaMeta.label,
        amount,
        status: 'pending',
        bankName: currentWallet.bankName || '',
        accountNumber: currentWallet.accountNumber || '',
        accountType: currentWallet.accountType || '',
        ownerName: currentWallet.ownerName || '',
        yappyNumber: currentWallet.yappyNumber || '',
        createdAt: serverTimestamp()
      });

      await addDoc(collection(db, "audit_logs"), {
        action: 'WITHDRAWAL_REQUEST',
        performedBy: user?.email || techProfile.name || 'Técnico',
        targetId: idToUse,
        details: `Solicitud de retiro de fondos por $${amount.toFixed(2)}`,
        timestamp: new Date().toISOString()
      });

      toast.success("Solicitud de retiro registrada exitosamente.");
    } catch (err) {
      console.error("Error en solicitud de retiro:", err);
      toast.error("Ocurrió un error al procesar el retiro.");
    }
  };

  const getStatusLabel = (s: string) => {
    const map: any = {
      pending: 'SOLICITADO',
      quoted: 'COTIZADO',
      accepted: 'PAGADO',
      executing: 'EN PROCESO',
      completed: 'FINALIZADO',
      rated: 'CALIFICADO',
      rejected: 'DENEGADO',
      disputed: 'IMPREVISTO',
      cancelled: 'CANCELADO',
      pending_verification: 'VERIFICANDO PAGO'
    };
    return map[s] || s.toUpperCase();
  };

  return (
    <div className="space-y-12 animate-fade-in">
      {/* Banner Período de Gracia (Especialista) */}
      {subscription.status === 'grace_period' && subscription.planId !== 'plan-basic' && (
        <div className="bg-rose-600/15 border border-rose-500/40 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xl">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-rose-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-rose-600/30 shrink-0">
                 <ShieldAlert className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">
                   Período de Gracia — {graceDaysRemaining ?? 1} {(graceDaysRemaining ?? 1) === 1 ? 'día restante' : 'días restantes'}
                 </h4>
                 <p className="text-[10px] text-rose-300 font-bold uppercase tracking-wider mt-1">
                    Tu mensualidad venció. Si no renuevas en 3 días de gracia volverás a Técnico Standard (comisión 20%, sin multiplicador de puntos).
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('tech', 'subscriptions')}
             className="px-6 py-3 bg-rose-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Renovar Acceso ➔
           </button>
        </div>
      )}

      {/* Banner Especialista Degradado a Standard */}
      {subscription.status === 'expired' && subscription.planId === 'plan-basic' && subscription.previousPlanId && (
        <div className="bg-amber-500/10 border border-amber-500/30 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-amber-500/20 border border-amber-500/30 rounded-2xl flex items-center justify-center text-amber-400 shrink-0">
                 <Clock className="w-6 h-6" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">Perfil Degradado a Técnico Standard</h4>
                 <p className="text-[10px] text-amber-200/80 font-bold mt-1">
                    Finalizó tu período de gracia de 3 días. Tu comisión actual es 20%; reactiva tu plan Pro o Élite cuando gustes.
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('tech', 'subscriptions')}
             className="px-6 py-3 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Reactivar Plan ➔
           </button>
        </div>
      )}

      {/* Alerta de Facturación Próxima (Especialista) */}
      {subscription.status === 'active' && daysUntilExpiration !== null && daysUntilExpiration <= 3 && daysUntilExpiration >= 0 && subscription.planId !== 'plan-basic' && (
        <div className="bg-rose-500/10 border border-rose-500/30 p-5 rounded-[2rem] flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-2xl animate-pulse">
           <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-rose-600 rounded-2xl flex items-center justify-center text-white shadow-lg shadow-rose-600/20 shrink-0">
                 <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                 <h4 className="text-sm font-black text-white uppercase tracking-tight">Suscripción Técnica por Expirar</h4>
                 <p className="text-[9px] text-rose-400 font-black uppercase tracking-widest mt-1">
                    Su acceso a comisiones reducidas y beneficios PRO vence en <span className="text-white underline">{daysUntilExpiration === 0 ? 'unas horas' : `${daysUntilExpiration} días`}</span>.
                 </p>
              </div>
           </div>
           <button
             onClick={() => setTab('tech', 'subscriptions')}
             className="px-6 py-3 bg-rose-600 text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all shadow-lg shrink-0"
           >
              Renovar Acceso ➔
           </button>
        </div>
      )}

      {/* Barra de Estado de Disponibilidad */}
      <div className="bg-[#1c1d21] border border-white/5 p-5 sm:p-6 rounded-[1.5rem] sm:rounded-[2rem] flex flex-col md:flex-row items-center justify-between gap-6 shadow-2xl">
        <div className="flex items-center gap-4 w-full md:w-auto">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-all ${techProfile.isOnline ? 'bg-[#52ffac] shadow-[0_0_20px_rgba(82,255,172,0.3)] text-black' : 'bg-[#121317] border border-white/10 text-[#474556]'}`}>
            {techProfile.isOnline ? <Zap className="w-6 h-6 animate-pulse" /> : <Zap className="w-6 h-6 opacity-20" />}
          </div>
          <div>
            <h4 className="text-sm font-black text-white uppercase tracking-tight">{t('connection_status', 'Estatus de Conexión')}</h4>
            <p className={`text-[10px] font-bold uppercase tracking-widest ${techProfile.isOnline ? 'text-[#52ffac]' : 'text-[#474556]'}`}>
              {techProfile.isOnline ? t('online_radar', 'En Radar') : t('invisible_mode', 'Fuera de línea')}
            </p>
          </div>
        </div>

        <button
          onClick={async () => {
            if (!techProfile.id || techProfile.id === 'new') return;
            const newOnlineStatus = !techProfile.isOnline;

            if (!newOnlineStatus) {
              await updateDoc(doc(db, "technicians", techProfile.id), { isOnline: false });
              toast.success("Modo Fuera de Línea Activado");
              return;
            }

            // Función auxiliar para obtener coordenadas con múltiples respaldos
            const fetchBestCoords = async (): Promise<{ lat: number; lng: number } | null> => {
              // 1. Intentar con Capacitor Geolocation nativo
              try {
                const check = await Geolocation.checkPermissions();
                if (check.location !== 'granted') {
                  const req = await Geolocation.requestPermissions();
                  if (req.location !== 'granted') {
                    console.warn("Capacitor location permission denied by user");
                  }
                }

                // Intento 1A: Alta precisión
                try {
                  const p = await Geolocation.getCurrentPosition({
                    enableHighAccuracy: true,
                    timeout: 10000,
                    maximumAge: 30000
                  });
                  return { lat: p.coords.latitude, lng: p.coords.longitude };
                } catch (highAccErr) {
                  // Intento 1B: Precisión estándar / WiFi (ideal en interiores)
                  const pLow = await Geolocation.getCurrentPosition({
                    enableHighAccuracy: false,
                    timeout: 8000,
                    maximumAge: 60000
                  });
                  return { lat: pLow.coords.latitude, lng: pLow.coords.longitude };
                }
              } catch (capErr) {
                console.warn("Capacitor GPS unavailable, trying browser navigator:", capErr);
              }

              // 2. Respaldo: navigator.geolocation estándar del navegador
              if (typeof navigator !== 'undefined' && navigator.geolocation) {
                return new Promise((resolve) => {
                  navigator.geolocation.getCurrentPosition(
                    (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
                    () => {
                      // Reintento rápido en baja precisión si falló la alta
                      navigator.geolocation.getCurrentPosition(
                        (p2) => resolve({ lat: p2.coords.latitude, lng: p2.coords.longitude }),
                        () => resolve(null),
                        { enableHighAccuracy: false, timeout: 6000, maximumAge: 60000 }
                      );
                    },
                    { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }
                  );
                });
              }

              return null;
            };

            const coords = await fetchBestCoords();

            if (coords) {
              try {
                await updateDoc(doc(db, "technicians", techProfile.id), {
                  isOnline: true,
                  latitude: coords.lat,
                  longitude: coords.lng,
                  lastLocationUpdate: new Date().toISOString()
                });
                toast.success("¡En línea en el Radar con GPS activo!");
              } catch (err) {
                await updateDoc(doc(db, "technicians", techProfile.id), { isOnline: true });
                toast.success("¡En línea en el Radar!");
              }
            } else {
              // Si el usuario no dio permiso o el GPS está apagado, queda en línea sin bloquearlo
              await updateDoc(doc(db, "technicians", techProfile.id), { isOnline: true });
              toast("¡En línea en el Radar! Activa el GPS de tu equipo si deseas aparecer en el mapa satelital.", { icon: '📍' });
            }
          }}
          className={`w-full md:w-auto px-10 py-4 rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] transition-all shadow-xl active:scale-95 ${techProfile.isOnline ? 'bg-rose-500/10 border border-rose-500/20 text-rose-500 hover:bg-rose-600 hover:text-white' : 'bg-[#52ffac] text-black shadow-[#52ffac]/20 hover:brightness-110'}`}
        >
          {techProfile.isOnline ? t('stop_position', 'Desactivar Posición') : t('start_position', 'Iniciar Posición')}
        </button>
      </div>

      {/* CANAL DE RADIO PTT INDUSTRIAL (SOLO PARA TÉCNICOS / CHOFERES DE FLOTA CON CUADRILLA) */}
      {isFleetDriver && assignedAsset && (
        <PTTRadioModule
          userId={user?.uid || 'tech-user'}
          userName={`${techProfile?.name || loggedInName || 'Operador'} (${assignedAsset.licensePlate || assignedAsset.name})`}
          role="tech"
          assetId={assignedAsset.id}
          channelId={assignedAsset.ownerId || assignedAsset.id}
          channelName={assignedAsset.name}
          unitName={assignedAsset.licensePlate || 'Móvil'}
        />
      )}

      {techTab === 'received' && (
        <div className="space-y-8">
           <MarketingBanner placement="tech" />
           <header className="flex justify-between items-center">
              <h1 className="text-4xl font-black text-white uppercase tracking-tighter">{t('service_inbox', 'Bandeja de Servicios').split(' ')[0]} <span className="text-[#5d3cfe]">{t('service_inbox', 'Bandeja de Servicios').split(' ').slice(1).join(' ')}</span></h1>
              <button onClick={() => setTab('tech', 'subscriptions')} className="px-6 py-2 bg-white/5 border border-white/10 text-white rounded-xl text-[9px] font-black uppercase hover:bg-[#5d3cfe] transition-all">{t('upgrade_plan', 'Mejorar Plan')}</button>
           </header>
           <div className="grid grid-cols-1 gap-6">
             {requests.filter(r => r.status !== 'open_bidding' && r.techId === techProfile.id).length > 0 ? (
               requests.filter(r => r.status !== 'open_bidding' && r.techId === techProfile.id).map(req => (
                 <div key={req.id} className="bg-[#121317] border border-[#2a2b2f] p-5 sm:p-8 rounded-[1.5rem] sm:rounded-[2.5rem] shadow-2xl space-y-6 relative overflow-hidden group hover:border-[#5d3cfe]/30 transition-all">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative z-10">
                      <div className="flex items-center gap-4">
                         <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                            {req.clientProfileImage ? (
                               <img src={req.clientProfileImage} className="w-full h-full object-cover" alt={req.clientName} />
                            ) : (
                               <span className="text-sm font-black text-white/40">{req.clientName[0]}</span>
                            )}
                         </div>
                         <div>
                            <h4 className="font-black text-white text-lg uppercase tracking-tight">{req.clientName}</h4>
                            <div className="flex items-center gap-2 mt-1">
                               <p className="text-[8px] font-bold text-[#5d3cfe] uppercase tracking-widest">{req.assetName}</p>
                               {req.assetPlate && <span className="text-[7px] text-[#474556] font-black opacity-60 uppercase">{req.assetPlate}</span>}
                               <span className="text-[7px] text-[#474556] font-mono opacity-40 uppercase">ID: {req.id.slice(-4).toUpperCase()}</span>
                            </div>
                         </div>
                      </div>
                      <div className="flex gap-2 w-full sm:w-auto">
                        {['accepted', 'executing', 'completed', 'rated', 'disputed'].includes(req.status) && (
                          <button
                            onClick={() => { setActiveChatRequestId(req.id); setTab('tech', 'chat'); }}
                            className="p-2.5 bg-[#5d3cfe]/10 border border-[#5d3cfe]/20 text-[#c7bfff] rounded-xl hover:bg-[#5d3cfe] hover:text-white transition-all flex-1 sm:flex-none flex justify-center"
                            title="Abrir Chat"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        )}
                        <span className="flex-1 sm:flex-none text-center px-4 py-1.5 bg-[#1c1d21] border border-[#2a2b2f] rounded-full text-[9px] font-black text-[#c7bfff] uppercase tracking-widest shadow-inner">{getStatusLabel(req.status)}</span>
                      </div>
                    </div>

                    {req.priceAdjustment?.status === 'pending' && (
                       <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl flex items-center gap-3 animate-pulse">
                          <div className="w-2 h-2 rounded-full bg-amber-500"></div>
                          <p className="text-[8px] font-black text-amber-500 uppercase tracking-widest">Esperando respuesta del cliente al ajuste de B/. {req.priceAdjustment.newPrice}</p>
                       </div>
                    )}

                    {req.warrantyClaim && (
                      <div className={`p-5 rounded-2xl border space-y-4 ${req.warrantyClaim.active ? 'bg-amber-500/10 border-amber-500/40 shadow-xl' : 'bg-[#52ffac]/10 border-[#52ffac]/30'}`}>
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <ShieldCheck className={`w-5 h-5 ${req.warrantyClaim.active ? 'text-amber-400' : 'text-[#52ffac]'}`} />
                            <h5 className="text-xs font-black text-white uppercase tracking-wider">
                              {req.warrantyClaim.active
                                ? '🛡️ ORDEN DE GARANTÍA POS-SERVICIO (RETRABAJO SIN COSTO B/. 0.00)'
                                : '✅ GARANTÍA POS-SERVICIO RESUELTA'}
                            </h5>
                          </div>
                          <span className="text-[8px] font-black uppercase tracking-widest px-3 py-1 rounded-full bg-black/40 text-amber-400 border border-amber-500/30 self-start sm:self-auto">
                            {req.warrantyClaim.status === 'pending_rework' ? '⏳ Pendiente Confirmar Visita' : req.warrantyClaim.status === 'in_rework' ? '🛠️ En Atención Técnica' : '✓ Completada'}
                          </span>
                        </div>
                        <div className="p-3.5 bg-black/50 rounded-xl border border-white/5 text-xs text-white/90">
                          <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest block mb-1">Falla reincidente reportada por {req.clientName}:</span>
                          "{req.warrantyClaim.reason}"
                        </div>
                        {req.warrantyClaim.active && (
                          <div className="flex flex-wrap gap-3">
                            {req.warrantyClaim.status === 'pending_rework' && (
                              <button
                                onClick={() => business.handleUpdateWarrantyStatus(req.id, 'in_rework')}
                                className="flex-1 py-3 px-4 bg-amber-500 text-black rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all"
                              >
                                🛠️ Confirmar Visita de Garantía (Notificar Cliente)
                              </button>
                            )}
                            <button
                              onClick={() => business.handleUpdateWarrantyStatus(req.id, 'resolved')}
                              className="flex-1 py-3 px-4 bg-[#52ffac] text-black rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all"
                            >
                              ✓ Certificar Garantía Resuelta
                            </button>
                            <button
                              onClick={() => { setActiveChatRequestId(req.id); setTab('tech', 'chat'); }}
                              className="py-3 px-4 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase tracking-widest hover:brightness-110 transition-all"
                            >
                              Abrir Chat
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="p-5 bg-[#0d0e12] rounded-2xl border border-[#2a2b2f] italic text-xs text-[#c8c4d9]">"{req.description}"</div>

                    {req.status === 'pending' && (
                      <div className="flex gap-4">
                        <button
                          onClick={() => {
                            openModal('reason', {
                              reasonTitle: "Denegar Servicio",
                              reasonPlaceholder: "Indique al cliente por qué no puede atender esta solicitud...",
                              onReasonConfirm: (reason) => business.handleRejectQuote(req.id, reason)
                            });
                          }}
                          className="flex-1 py-4 bg-white/5 border border-white/10 text-rose-500 rounded-2xl text-[10px] font-black uppercase tracking-[0.1em] hover:bg-rose-600/10 transition-all"
                        >
                          Denegar
                        </button>
                        <button
                          onClick={() => openModal('quote', { request: req })}
                          className="flex-[2] py-4 bg-[#5d3cfe] text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-xl hover:scale-[1.01] active:scale-95 transition-all"
                        >
                          Aceptar y Cotizar ➔
                        </button>
                      </div>
                    )}

                    {req.status === 'quoted' && (
                      <div className="space-y-6 animate-fade-in">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-center justify-center text-center">
                              <Calendar className="w-4 h-4 text-[#5d3cfe] mb-2" />
                              <span className="text-[7px] font-black text-[#474556] uppercase">Fecha</span>
                              <p className="text-[10px] font-black text-white">{req.scheduledDate ? new Date(req.scheduledDate).toLocaleDateString() : 'N/A'}</p>
                           </div>
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-center justify-center text-center">
                              <Clock className="w-4 h-4 text-[#5d3cfe] mb-2" />
                              <span className="text-[7px] font-black text-[#474556] uppercase">Arribo</span>
                              <p className="text-[10px] font-black text-white">
                                {req.scheduledTime ? (() => {
                                   const [h, m] = req.scheduledTime.split(':');
                                   const hh = parseInt(h);
                                   const suffix = hh >= 12 ? 'PM' : 'AM';
                                   return `${hh % 12 || 12}:${m} ${suffix}`;
                                })() : '09:00 AM'}
                              </p>
                           </div>
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-center justify-center text-center">
                              <Navigation className="w-4 h-4 text-[#52ffac] mb-2" />
                              <span className="text-[7px] font-black text-[#474556] uppercase">ETA (Min)</span>
                              <p className="text-[10px] font-black text-[#52ffac]">{req.scheduledTravelTime || 30}</p>
                           </div>
                           <div className="bg-[#1c1d21] border border-white/5 p-4 rounded-2xl flex flex-col items-center justify-center text-center">
                              <DollarSign className="w-4 h-4 text-[#52ffac] mb-2" />
                              <span className="text-[7px] font-black text-[#474556] uppercase">Total</span>
                              <p className="text-[10px] font-black text-white">${req.price?.toFixed(2)}</p>
                           </div>
                        </div>

                        <div className="bg-[#0d0e12] p-6 rounded-3xl border border-[#2a2b2f] space-y-4">
                           <div className="flex items-center gap-3">
                              <div className="p-2 bg-[#5d3cfe]/10 rounded-lg text-[#5d3cfe]">
                                 <FileText className="w-4 h-4" />
                              </div>
                              <h4 className="text-[10px] font-black text-white uppercase tracking-widest">Tu Propuesta Técnica</h4>
                           </div>
                           <p className="text-xs text-[#c8c4d9] italic leading-relaxed">
                              {req.techNotes || "Sin notas adicionales."}
                           </p>

                           {req.materials && req.materials.length > 0 && (
                             <div className="pt-4 border-t border-white/5">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em] mb-2">Materiales / Repuestos:</p>
                                <div className="flex flex-wrap gap-2">
                                   {req.materials.map((m, mIdx) => (
                                     <span key={mIdx} className="px-3 py-1 bg-white/5 border border-white/10 rounded-lg text-[9px] font-bold text-white/80 uppercase">
                                        {m.name} (x{m.quantity})
                                     </span>
                                   ))}
                                </div>
                             </div>
                           )}

                           {req.checklist && req.checklist.length > 0 && (
                             <div className="pt-4 border-t border-white/5">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.2em] mb-2">Plan de Trabajo:</p>
                                <div className="space-y-1.5">
                                   {req.checklist.map((t, tIdx) => (
                                     <div key={tIdx} className="flex items-center gap-2 text-[9px] text-white/60 font-bold uppercase">
                                        <CheckCircle2 className="w-3 h-3 text-[#5d3cfe]" />
                                        <span>{t.description}</span>
                                     </div>
                                   ))}
                                </div>
                             </div>
                           )}
                        </div>

                        <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex items-center justify-center gap-3">
                           <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></div>
                           <p className="text-[9px] font-black text-amber-500 uppercase tracking-widest">Esperando Confirmación de Pago del Cliente</p>
                        </div>
                      </div>
                    )}

                    {req.status === 'accepted' && (
                      <div className="space-y-4 animate-fade-in">
                         <div className="bg-[#52ffac]/5 border border-[#52ffac]/20 p-6 rounded-3xl flex items-center justify-between">
                            <div className="flex items-center gap-4">
                               <div className={`p-3 rounded-2xl ${req.technicianDispatchedAt ? 'bg-[#5d3cfe] text-white animate-pulse' : 'bg-[#52ffac]/10 text-[#52ffac]'}`}>
                                  {req.technicianDispatchedAt ? <Navigation className="w-6 h-6" /> : <CheckCircle2 className="w-6 h-6" />}
                               </div>
                               <div>
                                  <h4 className="text-sm font-black text-white uppercase tracking-tight">
                                    {req.technicianDispatchedAt ? 'En Ruta al Sitio' : 'Servicio Pagado'}
                                  </h4>
                                  <p className="text-[9px] text-[#52ffac] font-black uppercase tracking-widest">
                                    {req.technicianDispatchedAt ? 'Posición GPS Compartida' : 'Protocolo de Inicio Activado'}
                                  </p>
                               </div>
                            </div>
                         </div>

                         {!req.technicianDispatchedAt ? (
                           <button
                             onClick={() => business.handleDispatchTechnician(req.id)}
                             className="w-full py-5 bg-[#5d3cfe] text-white rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-xl shadow-[#5d3cfe]/20 hover:scale-[1.01] active:scale-95 transition-all flex items-center justify-center gap-3"
                           >
                              <Navigation className="w-4 h-4" /> Iniciar Viaje al Sitio
                           </button>
                         ) : (
                           <button
                             onClick={async () => {
                               await updateDoc(doc(db, "requests", req.id), { status: 'executing', visitStartedAt: new Date().toISOString() });
                               toast.success("¡Trabajo iniciado en sitio!");
                             }}
                             className="w-full py-5 bg-[#52ffac] text-black rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-xl shadow-[#52ffac]/20 hover:scale-[1.01] active:scale-95 transition-all"
                           >
                              Confirmar Arribo & Iniciar Labor ➔
                           </button>
                         )}
                      </div>
                    )}

                    {req.status === 'executing' && (
                      <div className="space-y-8 animate-fade-in">
                         <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                            <button
                              onClick={() => openModal('material', { request: req })}
                              className="p-4 bg-[#1c1d21] border border-[#2a2b2f] text-white rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 hover:bg-[#5d3cfe] transition-all group"
                            >
                               <Package className="w-5 h-5 text-[#5d3cfe] group-hover:text-white" />
                               Cargar Material
                            </button>
                            <button
                              onClick={() => setProofOfWorkRequestId(req.id)}
                              className={`p-4 border rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 transition-all ${req.proofOfWork ? 'bg-[#52ffac]/10 border-[#52ffac]/20 text-[#52ffac]' : 'bg-[#1c1d21] border border-[#2a2b2f] text-white hover:bg-[#52ffac] hover:text-black'}`}
                            >
                               <ShieldCheck className="w-5 h-5" />
                               {req.proofOfWork ? 'Evidencia Lista' : 'Evidencia Fotos'}
                            </button>
                            <button
                              onClick={() => openModal('unforeseen', { request: req })}
                              className="p-4 bg-amber-500/5 border border-amber-500/20 text-amber-500 rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 hover:bg-amber-500 hover:text-black transition-all"
                            >
                               <AlertTriangle className="w-5 h-5" />
                               Re-Cotización
                            </button>
                            <button
                              onClick={() => openModal('priceAdjustment', { request: req })}
                              className="p-4 bg-[#5d3cfe]/5 border border-[#5d3cfe]/20 text-[#c7bfff] rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 hover:bg-[#5d3cfe] hover:text-white transition-all"
                            >
                               <DollarSign className="w-5 h-5" />
                               Ajuste Precio
                            </button>
                            <button
                              onClick={() => {
                                if (req.isPaused) {
                                   business.handleTogglePause(req.id, true);
                                } else {
                                  openModal('confirmation', {
                                    confTitle: "Pausar Jornada",
                                    confMessage: "¿Deseas registrar una pausa oficial? Este protocolo notificará al cliente que la sesión técnica ha concluido por hoy. El trabajo se reanudará cuando vuelvas a marcar 'Reanudar'.",
                                    confType: 'info',
                                    onConfConfirm: () => business.handleTogglePause(req.id, false)
                                  });
                                }
                              }}
                              className={`p-4 border rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 transition-all ${req.isPaused ? 'bg-[#52ffac]/10 border-[#52ffac]/30 text-[#52ffac] animate-pulse hover:bg-[#52ffac] hover:text-black' : 'bg-white/5 border-white/10 text-white/40 hover:bg-white/10'}`}
                            >
                               {req.isPaused ? <Zap className="w-5 h-5 fill-current" /> : <Clock className="w-5 h-5" />}
                               {req.isPaused ? 'Reanudar Labores' : 'Pausar (Largo)'}
                            </button>
                            <button
                              onClick={() => {
                                const allTasksDone = req.checklist?.every(t => t.isCompleted);
                                if (!allTasksDone) {
                                  toast.error("Debe completar todos los puntos de la Hoja de Ruta antes de finalizar.");
                                  return;
                                }
                                openModal('confirmation', {
                                  confTitle: "Finalizar Servicio",
                                  confMessage: "¿Ha concluido todas las labores técnicas? Esto solicitará la firma de conformidad al cliente y liberará los fondos en custodia.",
                                  confType: 'success',
                                  onConfConfirm: async () => {
                                    await updateDoc(doc(db, "requests", req.id), { status: 'completed' });
                                    await addDoc(collection(db, "messages"), {
                                      requestId: req.id, sender: 'tech',
                                      text: "🏁 SERVICIO CONCLUIDO: El especialista ha certificado la finalización de los hitos técnicos. Favor proceder con la inspección final y firma de conformidad.",
                                      timestamp: serverTimestamp()
                                    });
                                    toast.success("Hitos técnicos completados. Solicite la firma del cliente.");
                                  }
                                });
                              }}
                              className="p-4 bg-[#52ffac]/10 border border-[#52ffac]/20 text-[#52ffac] rounded-2xl text-[9px] font-black uppercase flex flex-col items-center gap-2 hover:bg-[#52ffac] hover:text-black transition-all"
                            >
                               <CheckCircle2 className="w-5 h-5" />
                               Finalizar Trabajo
                            </button>
                         </div>

                         <div className="bg-[#0d0e12] p-6 rounded-3xl border border-[#2a2b2f] space-y-4">
                            <div className="flex items-center justify-between mb-2">
                               <h4 className="text-[10px] font-black text-white uppercase tracking-widest flex items-center gap-2">
                                  <ListChecks className="w-4 h-4 text-[#5d3cfe]" /> Hoja de Ruta Técnica
                               </h4>
                               <span className="text-[8px] font-black text-[#474556] uppercase">Autoguardado en Red</span>
                            </div>

                            <div className="space-y-3">
                               {req.checklist?.map((task) => (
                                 <div
                                   key={task.id}
                                   onClick={() => business.handleToggleTask(req.id, task.id)}
                                   className={`p-4 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${task.isCompleted ? 'bg-[#52ffac]/5 border-[#52ffac]/20' : 'bg-white/5 border-white/5 opacity-60'}`}
                                 >
                                    <span className={`text-[10px] font-black uppercase ${task.isCompleted ? 'text-[#52ffac]' : 'text-white'}`}>{task.description}</span>
                                    {task.isCompleted ? <CheckCircle2 className="w-4 h-4 text-[#52ffac]" /> : <div className="w-4 h-4 rounded-full border border-white/20" />}
                                 </div>
                               ))}
                               {(!req.checklist || req.checklist.length === 0) && (
                                 <p className="text-center text-[8px] text-[#474556] uppercase italic py-4">Sin plan de trabajo definido</p>
                               )}
                            </div>
                         </div>
                         <p className="text-[7px] text-[#474556] font-black uppercase italic text-center">Se requiere la firma del cliente tras finalizar las tareas.</p>
                      </div>
                    )}
                 </div>
               ))
             ) : (
               <div className="py-20 bg-[#121317] border border-dashed border-white/5 rounded-[3rem] text-center space-y-6">
                  <div className="w-20 h-20 bg-white/5 rounded-full flex items-center justify-center mx-auto opacity-20">
                     <Inbox className="w-10 h-10 text-white" />
                  </div>
                  <div className="space-y-2">
                     <h3 className="text-sm font-black text-white uppercase tracking-widest">{t('empty_inbox_title', 'Bandeja Vacía')}</h3>
                     <p className="text-[10px] text-[#474556] font-black uppercase tracking-[0.3em] max-w-xs mx-auto">{t('empty_inbox_desc', 'No has recibido solicitudes directas aún.')}</p>
                  </div>
               </div>
             )}
           </div>
        </div>
      )}



      {techTab === 'bidding_market' && (() => {
        const effectivePlan: 'basic' | 'pro' | 'enterprise' =
          techProfile.plan || (subscription.planId === 'plan-enterprise' ? 'enterprise' : subscription.planId === 'plan-pro' ? 'pro' : 'basic');

        const openJobs = requests.filter(r => r.status === 'open_bidding' || (r.isPublic && r.status === 'pending'));

        return (
        <div className="space-y-8">
           <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div>
                <h1 className="text-4xl font-black text-white uppercase tracking-tighter italic">{t('job_market_title', 'Bolsa de Trabajo').split(' ')[0]} <span className="text-[#52ffac]">{t('job_market_title', 'Bolsa de Trabajo').split(' ').slice(1).join(' ')}</span></h1>
                <p className="text-[10px] font-black text-[#474556] uppercase tracking-[0.4em] mt-2">{t('job_market_subtitle', 'Oportunidades en Subasta Abierta')}</p>
              </div>
              <div className={`px-4 py-2.5 rounded-2xl border text-[10px] font-black uppercase tracking-wider flex items-center gap-2 self-start ${
                effectivePlan === 'enterprise'
                  ? 'bg-[#52ffac]/10 border-[#52ffac]/30 text-[#52ffac]'
                  : effectivePlan === 'pro'
                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                    : 'bg-white/5 border-white/10 text-[#c8c4d9]'
              }`}>
                <Building2 className="w-4 h-4 shrink-0" />
                {effectivePlan === 'enterprise'
                  ? 'Contratos PH: Acceso Full'
                  : effectivePlan === 'pro'
                    ? 'Contratos PH: Solo Lectura (Élite para postular)'
                    : 'Contratos PH: Bloqueados (Mejora a Pro/Élite)'}
              </div>
           </header>

           {openJobs.length === 0 ? (
             <div className="py-16 sm:py-28 px-4 sm:px-8 bg-[#121317] border border-dashed border-[#52ffac]/15 rounded-3xl sm:rounded-[3rem] text-center space-y-6 sm:space-y-8 relative overflow-hidden">
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[350px] sm:w-[500px] h-[350px] sm:h-[500px] bg-[#52ffac]/5 rounded-full blur-[100px] pointer-events-none"></div>
                <div className="relative z-10 space-y-5 sm:space-y-6">
                   <div className="w-20 h-20 sm:w-24 sm:h-24 bg-[#52ffac]/10 rounded-2xl sm:rounded-[2.5rem] flex items-center justify-center mx-auto text-[#52ffac] shadow-[0_0_40px_rgba(82,255,172,0.15)] border border-[#52ffac]/20">
                      <Layers className="w-8 h-8 sm:w-10 sm:h-10" />
                   </div>
                   <div className="space-y-2 sm:space-y-3">
                      <h3 className="text-lg sm:text-2xl font-black text-white uppercase tracking-wider italic">{t('market_calm_title', 'Mercado en Calma')}</h3>
                      <p className="text-xs sm:text-sm text-[#c8c4d9] font-normal normal-case sm:uppercase tracking-normal sm:tracking-wider max-w-md mx-auto leading-relaxed px-2">
                         {t('market_calm_desc', 'Actualmente no hay subastas activas en tu zona. MantechPro te notificará cuando una nueva solicitud esté disponible.')}
                      </p>
                   </div>
                   <div className="flex justify-center gap-4 pt-2">
                      <div className="px-5 py-2.5 bg-black/60 border border-[#52ffac]/20 rounded-full flex items-center gap-2.5 shadow-lg">
                         <span className="w-2 h-2 rounded-full bg-[#52ffac] animate-pulse"></span>
                         <span className="text-[10px] sm:text-xs font-bold text-[#52ffac] uppercase tracking-wider">{t('scanning_network', 'Escaneando Red...')}</span>
                      </div>
                   </div>
                </div>
             </div>
           ) : (
             <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
               {openJobs.map(req => {
                 const matchedAsset = assets.find(a => a.id === req.assetId);
                 const isPHContract =
                   (req as any).assetCategory === 'PH' ||
                   matchedAsset?.category === 'PH' ||
                   /\bph\b|propiedad horizontal|edificio|torre/i.test(`${req.assetName || ''} ${req.description || ''}`);

                 const alreadyBid = Array.isArray(req.bids) && req.bids.some((b: any) => b.techId === techProfile.id || b.techUserId === user?.uid);
                 const draft = bidDrafts[req.id] || { price: '', notes: '' };

                 // Nivel 1: Standard intentando ver Contrato PH -> Bloqueado
                 if (isPHContract && effectivePlan === 'basic') {
                   return (
                     <div key={req.id} className="bg-[#121317] border border-amber-500/30 rounded-[2rem] p-6 space-y-4 relative overflow-hidden shadow-xl">
                       <div className="flex items-center justify-between gap-2">
                         <span className="px-3 py-1 bg-amber-500/15 border border-amber-500/30 text-amber-400 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1.5">
                           <Building2 className="w-3 h-3" /> Contrato PH Corporativo
                         </span>
                         <Lock className="w-4 h-4 text-amber-400" />
                       </div>
                       <h4 className="text-base font-black text-white uppercase tracking-tight">Licitación PH Reservada</h4>
                       <p className="text-xs text-[#c8c4d9]/70 leading-relaxed">
                         Los contratos de Propiedad Horizontal (edificios, torres y plantas) están disponibles en modo lectura para <b>Técnico Pro</b> y con postulación completa para <b>Partner Élite</b>.
                       </p>
                       <button
                         onClick={() => setTab('tech', 'subscriptions')}
                         className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-black rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                       >
                         Desbloquear Contratos PH ➔
                       </button>
                     </div>
                   );
                 }

                 const isReadOnlyPH = isPHContract && effectivePlan === 'pro';

                 return (
                   <div key={req.id} className={`bg-[#121317] border rounded-[2rem] p-6 space-y-5 shadow-xl flex flex-col justify-between ${isPHContract ? 'border-amber-500/40' : 'border-white/10'}`}>
                     <div className="space-y-3">
                       <div className="flex items-center justify-between gap-2 flex-wrap">
                         <span className={`px-3 py-1 rounded-full text-[9px] font-black uppercase tracking-widest flex items-center gap-1.5 border ${
                           isPHContract
                             ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                             : 'bg-[#52ffac]/10 border-[#52ffac]/30 text-[#52ffac]'
                         }`}>
                           {isPHContract ? <><Building2 className="w-3 h-3" /> Contrato PH</> : 'Subasta Abierta'}
                         </span>
                         <span className="text-[10px] font-bold text-[#8a879d] uppercase">
                           {Array.isArray(req.bids) ? req.bids.length : 0} oferta(s)
                         </span>
                       </div>

                       <div>
                         <h4 className="text-lg font-black text-white uppercase tracking-tight">{req.assetName}</h4>
                         <p className="text-[10px] font-bold text-[#c7bfff] uppercase mt-0.5">Cliente: {req.clientName}</p>
                       </div>

                       <p className="text-xs text-[#c8c4d9] leading-relaxed bg-black/40 p-4 rounded-2xl border border-white/5">
                         {req.description}
                       </p>
                     </div>

                     {isReadOnlyPH ? (
                       <div className="space-y-3 pt-2 border-t border-white/5">
                         <div className="flex items-center gap-2 text-[10px] font-black uppercase text-amber-400">
                           <Eye className="w-4 h-4 shrink-0" /> Modo Lectura (Plan Técnico Pro)
                         </div>
                         <button
                           onClick={() => setTab('tech', 'subscriptions')}
                           className="w-full py-3 bg-[#5d3cfe] hover:brightness-110 text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                         >
                           Mejora a Partner Élite para Postular ➔
                         </button>
                       </div>
                     ) : alreadyBid ? (
                       <div className="p-3.5 rounded-xl bg-[#52ffac]/10 border border-[#52ffac]/30 text-[#52ffac] text-[10px] font-black uppercase text-center">
                         ✓ Ya enviaste una oferta para esta solicitud
                       </div>
                     ) : (
                       <div className="space-y-2.5 pt-2 border-t border-white/5">
                         <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                           <input
                             type="number"
                             min="1"
                             placeholder="Monto B/."
                             value={draft.price}
                             onChange={(e) => setBidDrafts(prev => ({ ...prev, [req.id]: { ...draft, price: e.target.value } }))}
                             className="bg-black border border-white/10 rounded-xl px-3.5 py-2.5 text-xs font-black text-white outline-none focus:border-[#52ffac]"
                           />
                           <input
                             type="text"
                             placeholder="Detalle breve de tu propuesta..."
                             value={draft.notes}
                             onChange={(e) => setBidDrafts(prev => ({ ...prev, [req.id]: { ...draft, notes: e.target.value } }))}
                             className="sm:col-span-2 bg-black border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#52ffac]"
                           />
                         </div>
                         <button
                           onClick={async () => {
                             const numPrice = Number(draft.price);
                             await business.handleSubmitBid(req.id, numPrice, draft.notes);
                             if (numPrice > 0) {
                               setBidDrafts(prev => ({ ...prev, [req.id]: { price: '', notes: '' } }));
                             }
                           }}
                           className="w-full py-3 bg-[#52ffac] hover:brightness-110 text-black rounded-xl text-[10px] font-black uppercase tracking-widest transition-all"
                         >
                           Enviar Oferta Ahora ➔
                         </button>
                       </div>
                     )}
                   </div>
                 );
               })}
             </div>
           )}
        </div>
        );
      })()}

      {techTab === 'agenda' && (
        <div className="space-y-8">
           <header>
              <h1 className="text-4xl font-black text-white uppercase tracking-tighter italic italic">{t('agenda', 'Agenda')}</h1>
           </header>

           <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="md:col-span-2 space-y-6">
                 <div className="p-20 bg-[#121317] border border-white/5 rounded-[3rem] text-center space-y-6">
                    <Calendar className="w-12 h-12 text-[#474556] mx-auto opacity-20" />
                    <p className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em]">{t('no_events', 'No hay eventos confirmados para esta semana')}</p>
                 </div>
              </div>
              <div className="bg-[#1c1d21] border border-white/5 rounded-[2.5rem] p-8 space-y-6">
                 <h4 className="text-[10px] font-black text-[#c7bfff] uppercase tracking-[0.3em]">{t('weekly_summary', 'Resumen Semanal')}</h4>
                 <div className="space-y-4">
                    <div className="flex justify-between items-center text-xs font-bold text-white/40">
                       <span>{t('pending_services', 'Servicios Pendientes')}</span>
                       <span>0</span>
                    </div>
                 </div>
              </div>
           </div>
        </div>
      )}

      {techTab === 'wallet' && (
        <TechWalletModule
          wallet={techProfile.wallet || { balance: 0, pendingBalance: 0, transactions: [] }}
          techId={techProfile.id!}
          onWithdraw={handleWithdraw}
          plan={techProfile.plan || 'basic'}
        />
      )}

      {techTab === 'mantech_id' && <TechCredential tech={techProfile} />}

      {techTab === 'profile' && (
        <div className="max-w-2xl mx-auto space-y-10">
          <header className="flex justify-between items-center">
            <h1 className="text-4xl font-black text-white uppercase tracking-tighter">Mi <span className="text-[#5d3cfe]">Perfil</span></h1>
            <button
              onClick={() => openModal('editTech', { tech: techProfile })}
              className="px-6 py-3 bg-white/5 border border-white/10 text-white rounded-2xl text-[10px] font-black uppercase hover:bg-white/10 transition-all flex items-center gap-2"
            >
              <Pencil className="w-4 h-4" /> Editar Perfil
            </button>
          </header>
          <div className="max-w-[300px] mx-auto scale-95 origin-top">
            <TechCredential tech={techProfile} />
          </div>
        </div>
      )}

      {techTab === 'subscriptions' && (
        <SubscriptionModule
          subscription={subscription}
          daysUntilExpiration={daysUntilExpiration}
          graceDaysRemaining={graceDaysRemaining}
          onUpgrade={(planId) => {
            if (planId === 'plan-basic') {
              business.handleApproveSubscription(user!.uid, planId);
            } else {
              openModal('payment', { plan: planId });
            }
          }}
          onNavigate={(t) => setTab('tech', t)}
          role="tech"
        />
      )}

      {techTab === 'community' && <CommunityModule />}

      {techTab === 'settings' && (
        <div className="max-w-3xl mx-auto space-y-12 pb-20 animate-fade-in text-center">
           <header className="space-y-4">
            <h2 className="text-4xl font-black text-white uppercase tracking-tighter">{t('settings_title', 'Ajustes de Perfil')}</h2>
            <p className="text-[10px] font-black text-[#474556] uppercase tracking-[0.3em]">{t('settings_desc', 'Validación de Credenciales y Sello Oficial')}</p>
         </header>

         <div className="bg-[#121317] border border-white/5 p-10 rounded-[3rem] flex flex-col items-center gap-8 shadow-2xl">
            {/* PERFIL DEL TÉCNICO */}
            <div className="w-full bg-[#1c1d21]/80 border border-white/10 p-5 sm:p-6 rounded-2xl flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 text-left">
               <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-[#5d3cfe]/20 border border-[#5d3cfe]/30 flex items-center justify-center text-[#5d3cfe] font-black text-xl shrink-0 shadow-lg">
                     {techProfile?.name?.[0] || loggedInName?.[0] || 'T'}
                  </div>
                  <div className="min-w-0">
                     <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-white uppercase tracking-tight truncate">{techProfile?.name || loggedInName || 'Especialista Técnico'}</h3>
                        <span className="text-[9px] font-bold uppercase text-[#5d3cfe] bg-[#5d3cfe]/10 px-2 py-0.5 rounded border border-[#5d3cfe]/20">Técnico</span>
                     </div>
                     <p className="text-xs text-[#a3a1b5] font-medium mt-0.5 capitalize">{techProfile?.title || techProfile?.category || 'Especialista'}</p>
                     {techProfile?.phone && <p className="text-[11px] text-[#7a788d] font-semibold mt-0.5">Tel: {techProfile.phone}</p>}
                  </div>
               </div>
               <button
                 onClick={() => openModal('editTech', { tech: techProfile })}
                 className="w-full sm:w-auto px-5 py-3 bg-[#5d3cfe] hover:bg-[#4d2ee0] text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer shadow-lg shadow-[#5d3cfe]/20"
               >
                  <Pencil className="w-4 h-4" /> Editar Perfil
               </button>
            </div>

            {/* HERRAMIENTAS DE DIAGNÓSTICO DE SISTEMA */}
            <div className="w-full space-y-4">
               <div className="flex items-center gap-2.5 justify-center">
                  <div className="w-7 h-7 rounded-xl bg-white/5 flex items-center justify-center text-[#5d3cfe]"><ShieldCheck className="w-4 h-4" /></div>
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider">Diagnóstico de Dispositivo</h4>
               </div>
               <div className="p-5 sm:p-6 bg-black/40 rounded-2xl sm:rounded-3xl border border-white/5 space-y-4">
                  <p className="text-xs text-[#a3a1b5] font-normal leading-relaxed text-center max-w-sm mx-auto">
                     Verifique la conectividad de su dispositivo con la plataforma MantechPro y la recepción de notificaciones push.
                  </p>
                  <button
                    onClick={() => business.handleSendTestPush()}
                    className="w-full py-3.5 sm:py-4 bg-[#5d3cfe] text-white rounded-xl sm:rounded-2xl text-xs font-bold uppercase tracking-wider shadow-lg shadow-[#5d3cfe]/20 hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2.5"
                  >
                     <BellRing className="w-4 h-4" /> Enviar Señal de Prueba Push
                  </button>
               </div>
            </div>

            <div className="w-full h-px bg-white/5"></div>

            <div className="space-y-4 w-full text-center">
               <div className="space-y-1">
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider">{t('language_preference', 'Preferencia de Idioma')}</h4>
                  <p className="text-xs text-[#8a879d] font-normal">{t('language_desc', 'Seleccione el idioma de la interfaz del sistema.')}</p>
               </div>
               <div className="flex bg-[#1c1d21] p-1.5 rounded-xl border border-white/10 w-full max-w-xs mx-auto">
                 <button
                   onClick={() => i18n.changeLanguage('es')}
                   className={`flex-1 py-2.5 rounded-lg text-xs font-bold uppercase transition-all ${i18n.language.startsWith('es') ? 'bg-[#5d3cfe] text-white shadow-md' : 'text-[#8a879d] hover:text-white'}`}
                 >
                   Español (PA)
                 </button>
                 <button
                   onClick={() => i18n.changeLanguage('en')}
                   className={`flex-1 py-2.5 rounded-lg text-xs font-bold uppercase transition-all ${i18n.language.startsWith('en') ? 'bg-[#5d3cfe] text-white shadow-md' : 'text-[#8a879d] hover:text-white'}`}
                 >
                   English (US)
                 </button>
              </div>
           </div>

           <MantechIDModule
              mantechId={techProfile.mantechId || { status: 'unverified', idNumber: '' }}
              onUpload={(type, file) => business.handleUploadMantechDocument('tech', type, file)}
              role="tech"
              userName={techProfile.name}
              cedula={userData?.cedula}
              plan={techProfile.plan}
           />
           <button onClick={logout} className="px-12 py-4 border border-rose-500/30 text-rose-500 rounded-2xl text-[10px] font-black uppercase tracking-widest hover:bg-rose-600 hover:text-white transition-all shadow-xl mt-12">Cerrar Sesión Segura</button>
        </div>
        </div>
      )}

      {techTab === 'chat' && (
        <div className="h-auto md:h-[650px] flex flex-col md:flex-row gap-4 md:gap-6 animate-fade-in-up">
           <div className="w-full md:w-80 max-h-[220px] md:max-h-none md:h-full bg-[#121317] border border-white/5 rounded-[2rem] flex flex-col overflow-hidden shrink-0 shadow-2xl">
              <div className="p-4 md:p-6 border-b border-white/5 bg-white/[0.02]">
                 <h3 className="text-[10px] font-black text-white uppercase tracking-[0.3em]">Bandeja de Mensajes</h3>
              </div>
              <div className="flex-1 overflow-y-auto p-3 md:p-4 space-y-2 md:space-y-3 custom-scrollbar">
                 {requestsWithChat.map(r => (
                    <button
                      key={r.id}
                      onClick={() => setActiveChatRequestId(r.id)}
                      className={`w-full p-4 md:p-5 rounded-[1.5rem] text-left transition-all border group relative overflow-hidden ${activeChatRequestId === r.id ? 'bg-[#5d3cfe] border-[#5d3cfe] text-white shadow-xl' : 'bg-white/5 border-white/5 text-[#c8c4d9] hover:bg-white/10 hover:border-white/10'}`}
                    >
                       <div className="flex justify-between items-center mb-1">
                          <p className={`text-[9px] font-black uppercase tracking-widest ${activeChatRequestId === r.id ? 'text-white/70' : 'text-[#5d3cfe]'}`}>{r.assetName}</p>
                          <ChevronRight className={`w-3 h-3 transition-transform ${activeChatRequestId === r.id ? 'translate-x-1' : 'opacity-20'}`} />
                       </div>
                       <p className="text-sm font-black truncate uppercase tracking-tight">{r.clientName}</p>
                    </button>
                 ))}
              </div>
           </div>

           <div className="flex-1 min-w-0 h-[560px] md:h-full">
              <SupportChatWidget
                role="tech"
                request={activeRequestForChat || null}
                messages={chatMessages}
                onSendMessage={(txt, img) => {
                  if (!activeChatRequestId) return;
                  addDoc(collection(db, "messages"), {
                    requestId: activeChatRequestId,
                    sender: 'tech',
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
                      sender: 'tech',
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

      {techTab === 'loyalty' && (
         <div className="max-w-5xl mx-auto space-y-12 animate-fade-in pb-20">
            <div className="bg-gradient-to-br from-[#1c1d21] to-[#0d0e12] border border-white/5 rounded-[3rem] p-12 relative overflow-hidden shadow-2xl">
               <div className="absolute top-0 right-0 p-12 opacity-10"><Star className="w-48 h-48 text-amber-500" /></div>
               <div className="relative z-10 space-y-6">
                  <span className="px-4 py-1.5 bg-amber-500/10 text-amber-500 border border-amber-500/20 rounded-full text-[9px] font-black uppercase tracking-widest">Estatus de Fidelidad</span>
                  <h1 className="text-6xl font-black text-white tracking-tighter uppercase leading-none">Club <span className="text-amber-500">Mantech</span></h1>
                  <div className="flex items-center gap-10 pt-4">
                     <div>
                        <p className="text-[10px] font-black text-[#474556] uppercase tracking-widest mb-1">Puntos Acumulados</p>
                        <h2 className="text-4xl font-black text-white italic">{Number(techProfile.loyaltyPoints || 0).toLocaleString()} <span className="text-xs text-amber-500 not-italic">pts</span></h2>
                     </div>
                  </div>
               </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
               {[
                 { t: "Transferencia Express", d: "Liquida tu saldo en menos de 4 horas.", i: Zap, color: "text-amber-500", cost: 500 },
                 { t: "Módulo Inventario Pro", d: "Control avanzado de herramientas.", i: Wrench, color: "text-emerald-500", cost: 800 }
               ].map((b, i) => {
                  const canAfford = Number(techProfile.loyaltyPoints || 0) >= b.cost;
                  return (
                    <div key={i} className="bg-[#121317] border border-white/5 p-8 rounded-[2.5rem] space-y-4 hover:border-white/20 transition-all flex flex-col justify-between shadow-xl">
                       <div className="space-y-4">
                          <div className={`w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center ${b.color} shadow-xl`}>
                             <b.i className="w-6 h-6" />
                          </div>
                          <h4 className="text-sm font-black text-white uppercase tracking-tight">{b.t}</h4>
                          <p className="text-[10px] text-[#c8c4d9] font-medium leading-relaxed opacity-60">{b.d}</p>
                       </div>
                       <button
                         onClick={() => handleRedeemPoints(b.t, b.cost)}
                         disabled={!canAfford || isLoyaltyProcessing}
                         className={`w-full mt-6 py-3 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all ${canAfford ? 'bg-white/5 text-white hover:bg-[#5d3cfe]' : 'bg-[#0d0e12] text-[#474556] cursor-not-allowed opacity-50'}`}
                       >
                          {isLoyaltyProcessing ? 'Procesando...' : canAfford ? 'Canjear' : 'Puntos Insuficientes'}
                       </button>
                    </div>
                  );
               })}
            </div>
         </div>
      )}

      {techTab === 'inventory' && (
         <div className="max-w-5xl mx-auto space-y-8 animate-fade-in pb-20">
            {techProfile.unlockedModules?.includes('inventory_pro') ? (
               <InventoryModule
                 items={inventory}
                 assets={assets}
                 onUpdateQuantity={business.handleUpdateInventoryQuantity}
                 onAddItem={business.handleAddInventoryItem}
                 onDeleteItem={business.handleDeleteInventoryItem}
                 onUpdateItem={business.handleUpdateInventoryItem}
               />
            ) : (
               <div className="bg-[#121317] border border-white/5 rounded-[3rem] p-16 text-center space-y-8 shadow-2xl relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-20 opacity-5 -rotate-12"><Package className="w-64 h-64" /></div>
                  <ShieldAlert className="w-12 h-12 mx-auto text-[#474556]" />
                  <h2 className="text-4xl font-black text-white uppercase tracking-tighter">Módulo <span className="text-[#5d3cfe]">Bloqueado</span></h2>
                  <button onClick={() => setTab('tech', 'loyalty')} className="px-10 py-4 bg-[#5d3cfe] text-white rounded-2xl text-[10px] font-black uppercase tracking-widest">Desbloquear en Club Fidelidad</button>
               </div>
            )}
         </div>
      )}

      <ConfirmationModal
        isOpen={!!loyaltyConfirm}
        onClose={() => setLoyaltyConfirm(null)}
        onConfirm={() => loyaltyConfirm && executeRedeem(loyaltyConfirm.name, loyaltyConfirm.cost)}
        title="Confirmar Canje"
        message={`¿Deseas canjear ${loyaltyConfirm?.cost} puntos?`}
        confirmText="Confirmar Canje"
        type="success"
      />

      {proofOfWorkRequestId && (
        <ProofOfWorkModule
          requestId={proofOfWorkRequestId}
          onSave={async (proofData) => {
            await updateDoc(doc(db, "requests", proofOfWorkRequestId), {
              proofOfWork: proofData,
              updatedAt: serverTimestamp()
            });
            await addDoc(collection(db, "messages"), {
              requestId: proofOfWorkRequestId,
              sender: 'tech',
              text: "📸 Evidencia técnica de labor y repuestos adjuntada con certificación GPS.",
              timestamp: serverTimestamp()
            });
            toast.success("Evidencia de labor guardada con éxito.");
            setProofOfWorkRequestId(null);
          }}
          onClose={() => setProofOfWorkRequestId(null)}
        />
      )}
    </div>
  );
}
