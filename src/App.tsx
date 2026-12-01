import { Toaster, toast } from 'react-hot-toast';
import React, { useState, useEffect } from 'react';
import { PayPalScriptProvider, PayPalButtons } from "@paypal/react-paypal-js";
import GooglePayButton from '@google-pay/button-react';
import { AnimatePresence } from 'framer-motion';
import {
  syncLocalMaintenanceNotifications,
  initNotificationActionListeners,
  getPendingNotificationNavigation,
  clearPendingNotificationNavigation,
  NOTIFICATION_NAV_EVENT,
  type NotificationNavPayload
} from './services/pushNotifications';
import { useAuth } from './context/AuthContext';
import { useData } from './context/DataContext';
import { useUI } from './context/UIContext';
import { useGpsTracking } from './hooks/useGpsTracking';
import { useBusinessLogic } from './hooks/useBusinessLogic';
import { db } from './firebase';
import { doc, updateDoc, setDoc, getDoc, query, collection, where, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { verifyPaymentOrder } from './services/api';

// Router & Components
import AppRouter from './routes/AppRouter';
import InAppLogConsole from './components/InAppLogConsole';
import FirstLoginSecurityModal from './components/FirstLoginSecurityModal';
import NotificationCenter from './components/NotificationCenter';
import SupportModal from './components/SupportModal';
import Chatbot247 from './components/Chatbot247';
import AssetRegisterModal from './components/AssetRegisterModal';
import TechnicianProfileModal from './components/TechnicianProfileModal';
import TechnicianEditProfileModal from './components/TechnicianEditProfileModal';
import UserProfileEditModal from './components/UserProfileEditModal';
import SignaturePad from './components/SignaturePad';
import AssetEngineeringReportModal from './components/AssetEngineeringReportModal';
import ServiceReportModal from './components/ServiceReportModal';
import FuelAuditModal from './components/FuelAuditModal';
import PreTripInspectionModal from './components/PreTripInspectionModal';
import QuoteModal from './components/QuoteModal';
import MaterialModal from './components/MaterialModal';
import UnforeseenModal from './components/UnforeseenModal';
import PriceAdjustmentModal from './components/PriceAdjustmentModal';
import ReasonModal from './components/ReasonModal';
import ConfirmationModal from './components/ConfirmationModal';
import InfoModal from './components/InfoModal';
import VideoCallModal from './components/VideoCallModal';
import Star from 'lucide-react/dist/esm/icons/star';
import X from 'lucide-react/dist/esm/icons/x';
import Globe from 'lucide-react/dist/esm/icons/globe';
import BrainCircuit from 'lucide-react/dist/esm/icons/brain-circuit';
import ShieldCheck from 'lucide-react/dist/esm/icons/shield-check';
import BadgeCheck from 'lucide-react/dist/esm/icons/badge-check';
import Truck from 'lucide-react/dist/esm/icons/truck';
import MessageSquare from 'lucide-react/dist/esm/icons/message-square';
import CreditCard from 'lucide-react/dist/esm/icons/credit-card';
import Download from 'lucide-react/dist/esm/icons/download';
import Zap from 'lucide-react/dist/esm/icons/zap';
import Building2 from 'lucide-react/dist/esm/icons/building-2';
import Logo from './components/Logo';

import { AssetService } from './services/assetService';
import { cleanForFirebase } from './utils/firebaseHelpers';
import { compressImage } from './utils/imageHelpers';
import { useAndroidNative } from './hooks/useAndroidNative';

export default function App() {
  const { user, userData, loggedInName, loggedInEmail, isLoggedIn, subscription, logout, role } = useAuth();
  const { assets, requests, technicians, agenda, isDataLoading, assetsLoaded } = useData();
  const { modals, activeData, closeModal, openModal, closeAllModals, tabs, setTab, setFocusedAssetId } = useUI();
  const business = useBusinessLogic();
  const gps = useGpsTracking();

  // Initialize Android Native Integration (Hardware Back button, Status Bar, Splash Screen, Haptics)
  useAndroidNative({
    modals,
    closeModal,
    closeAllModals,
    role,
    tabs,
    setTab
  });

  const [ratingVal, setRatingVal] = useState(5);
  const [unreadCount, setUnreadCount] = useState(0);
  const [manualSecurityModalOpen, setManualSecurityModalOpen] = useState(false);
  const [pendingNotifNav, setPendingNotifNav] = useState<NotificationNavPayload | null>(() => getPendingNotificationNavigation());

  // Inicializar listeners de toque (tap) en notificaciones desde el arranque (soporta app cerrada o en segundo plano)
  useEffect(() => {
    initNotificationActionListeners();
    const existing = getPendingNotificationNavigation();
    if (existing) setPendingNotifNav(existing);

    const handleNotifNav = (ev: Event) => {
      const detail = (ev as CustomEvent<NotificationNavPayload>).detail;
      if (detail) setPendingNotifNav(detail);
    };
    window.addEventListener(NOTIFICATION_NAV_EVENT, handleNotifNav);
    return () => window.removeEventListener(NOTIFICATION_NAV_EVENT, handleNotifNav);
  }, []);

  // Ejecutar navegación al equipo / sección de la notificación una vez cargados los datos
  useEffect(() => {
    if (!pendingNotifNav || !isLoggedIn || !role) return;

    const { type, assetId, requestId, agendaId, callRoom, isVoiceOnly } = pendingNotifNav;

    // 1. Llamada o Videollamada entrante
    if (type === 'call') {
      closeAllModals();
      if (role === 'client') setTab('client', 'chat');
      else if (role === 'tech') setTab('tech', 'chat');
      if (callRoom) {
        openModal('videoCall', { videoRoom: callRoom, isVoiceOnly: Boolean(isVoiceOnly) });
      }
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 2. Mensajes de Chat de una Orden
    if (type === 'chat') {
      closeAllModals();
      if (role === 'client') setTab('client', 'chat');
      else if (role === 'tech') setTab('tech', 'chat');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 3. Cotizaciones, Solicitudes y Subastas Abiertas
    if (type === 'quote' || type === 'request' || type === 'bidding') {
      closeAllModals();
      if (role === 'client') setTab('client', 'quotes');
      else if (role === 'tech') setTab('tech', 'received');
      else if (role === 'admin') setTab('admin', 'requests');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 4. Notificación vinculada a un equipo específico (Mantenimiento, SOS, Pre-Viaje)
    if (assetId) {
      // Esperar SIEMPRE a que termine la primera carga real de activos tras iniciar sesión
      if (!assetsLoaded || isDataLoading) return;

      const targetAsset = assets.find(a => a.id === assetId);
      if (!targetAsset) {
        // Verificación directa en Firestore antes de concluir que el equipo fue eliminado
        let cancelled = false;
        getDoc(doc(db, "assets", assetId))
          .then((snap) => {
            if (cancelled) return;
            if (snap.exists() && snap.data()?.status !== 'deleted') {
              const fetchedAsset = { id: snap.id, ...snap.data() } as any;
              closeAllModals();
              if (role === 'client') {
                setTab('client', 'dashboard');
                setFocusedAssetId(fetchedAsset.id);
              } else {
                openModal('engineeringReport', { asset: fetchedAsset });
              }
              toast.success(`Mostrando equipo: ${fetchedAsset.name || 'Equipo'}`, {
                id: 'notif-nav-toast',
                icon: '🛠️',
                duration: 4000
              });
            } else {
              if (role === 'client') setTab('client', 'dashboard');
              toast("El equipo de esta notificación ya no se encuentra registrado.", { id: 'notif-nav-toast' });
            }
          })
          .catch(() => {
            if (cancelled) return;
            if (role === 'client') setTab('client', 'dashboard');
            toast("El equipo de esta notificación ya no se encuentra registrado.", { id: 'notif-nav-toast' });
          })
          .finally(() => {
            if (!cancelled) {
              clearPendingNotificationNavigation();
              setPendingNotifNav(null);
            }
          });
        return () => { cancelled = true; };
      }

      closeAllModals();
      if (role === 'client') {
        setTab('client', 'dashboard');
        setFocusedAssetId(targetAsset.id);
      } else if (role === 'driver') {
        setTab('driver', 'cockpit');
        setFocusedAssetId(targetAsset.id);
      } else {
        openModal('engineeringReport', { asset: targetAsset });
      }

      if (type === 'sos') {
        toast.error(`🚨 ALERTA SOS: ${targetAsset.name}`, { id: 'notif-nav-toast', duration: 6000 });
      } else {
        toast.success(`Mostrando equipo: ${targetAsset.name}`, {
          id: 'notif-nav-toast',
          icon: '🛠️',
          duration: 4000
        });
      }
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 5. Chat de Despacho de Flota
    if (type === 'fleet_chat') {
      closeAllModals();
      if (role === 'client') setTab('client', 'fleet');
      else if (role === 'driver') setTab('driver', 'cockpit');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 6. Citas Agendadas
    if (agendaId) {
      closeAllModals();
      if (role === 'tech') setTab('tech', 'agenda');
      else if (role === 'client') setTab('client', 'quotes');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 6b. Recordatorio general sin activo vinculado
    if (pendingNotifNav.reminderId) {
      closeAllModals();
      if (role === 'client') setTab('client', 'dashboard');
      toast(pendingNotifNav.body || pendingNotifNav.title || 'Recordatorio de mantenimiento', {
        id: 'notif-nav-toast',
        icon: '🔔',
        duration: 5000
      });
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 7. Soporte / Tickets
    if (type === 'support' && role === 'admin') {
      closeAllModals();
      setTab('admin', 'support');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // 8. Facturación / Planes / Retiros
    if (type === 'billing') {
      closeAllModals();
      if (role === 'client') setTab('client', 'subscriptions');
      else if (role === 'tech') setTab('tech', 'wallet');
      else if (role === 'admin') setTab('admin', 'finance');
      clearPendingNotificationNavigation();
      setPendingNotifNav(null);
      return;
    }

    // Fallback si había requestId sin tipo
    if (requestId) {
      closeAllModals();
      if (role === 'client') setTab('client', 'quotes');
      else if (role === 'tech') setTab('tech', 'received');
    }

    clearPendingNotificationNavigation();
    setPendingNotifNav(null);
  }, [pendingNotifNav, isLoggedIn, role, assets, isDataLoading, assetsLoaded]);

  useEffect(() => {
    const handleOpenSecurity = () => setManualSecurityModalOpen(true);
    window.addEventListener('mantech-open-security', handleOpenSecurity);
    return () => window.removeEventListener('mantech-open-security', handleOpenSecurity);
  }, []);

  // Listen for notifications unread count (sin operador 'in' para evitar rechazos de reglas)
  useEffect(() => {
    if (!isLoggedIn || !user) return;
    const isAdminUser = user.email === 'admin@mantech.com';
    let uidUnreadIds = new Set<string>();
    let adminUnreadIds = new Set<string>();

    const updateTotal = () => {
      const merged = new Set<string>([...uidUnreadIds, ...adminUnreadIds]);
      setUnreadCount(merged.size);
    };

    const unsubs: Array<() => void> = [];
    const qUid = query(collection(db, "notifications"), where("userId", "==", user.uid), where("read", "==", false));
    unsubs.push(
      onSnapshot(
        qUid,
        (snap) => {
          uidUnreadIds = new Set(snap.docs.map(d => d.id));
          updateTotal();
        },
        (err) => console.warn("Notifications count snapshot error:", err)
      )
    );

    if (isAdminUser) {
      const qAdmin = query(collection(db, "notifications"), where("userId", "==", "admin@mantech.com"), where("read", "==", false));
      unsubs.push(
        onSnapshot(
          qAdmin,
          (snap) => {
            adminUnreadIds = new Set(snap.docs.map(d => d.id));
            updateTotal();
          },
          () => {}
        )
      );
    }

    return () => {
      unsubs.forEach(fn => fn());
    };
  }, [isLoggedIn, user]);

  // Limpiar alarmas locales heredadas en Android/iOS para evitar duplicados con FCM
  // (Las alertas programadas se envían y deduplican centralmente desde Firebase Cloud Functions + FCM)
  useEffect(() => {
    if (!isLoggedIn || !user) return;
    syncLocalMaintenanceNotifications().catch(console.warn);
  }, [isLoggedIn, user]);

  // Motor de Alerta Preventiva en Tiempo Real (deduplicado con Firebase Functions)
  useEffect(() => {
    if (!isLoggedIn || !user || assets.length === 0) return;

    const now = new Date();
    const todayIso = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now);
    const [ty, tm, td] = todayIso.split('-').map(Number);
    const todayUtc = Date.UTC(ty, tm - 1, td);

    const checkUpcomingMaintenances = async () => {
      for (const asset of assets) {
        if (!asset.nextMaintenanceDate || asset.status === 'deleted') continue;
        const match = String(asset.nextMaintenanceDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (!match) continue;

        const dueIso = `${match[1]}-${match[2]}-${match[3]}`;
        const dueUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        const daysLeft = Math.round((dueUtc - todayUtc) / 86400000);

        // Solo activos dentro de 7 días o vencidos en los últimos 30 días
        if (daysLeft > 7 || daysLeft < -30) continue;

        const milestone = daysLeft < 0 ? `overdue_${Math.abs(daysLeft)}` : `d${daysLeft}`;
        // Mismo formato de ID que Firebase Cloud Functions para evitar duplicados
        const notifId = `fcm_maint_${asset.id}_${dueIso}_${milestone}_${user.uid}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
        const sessionKey = `mantech_alerted_${notifId}`;
        if (sessionStorage.getItem(sessionKey)) continue;
        sessionStorage.setItem(sessionKey, 'true');

        const msgTitle = daysLeft === 1
          ? `⚠️ Mantenimiento Mañana: ${asset.name}`
          : daysLeft === 0
            ? `🛠️ Mantenimiento Hoy: ${asset.name}`
            : daysLeft < 0
              ? `🔴 Mantenimiento Vencido: ${asset.name}`
              : `📅 Alerta Preventiva (${daysLeft} días): ${asset.name}`;

        const msgBody = daysLeft > 1
          ? `Faltan ${daysLeft} días para el mantenimiento programado de ${asset.name} (${dueIso}).`
          : daysLeft === 1
            ? `Mañana (${dueIso}) es la fecha programada de mantenimiento para ${asset.name}.`
            : daysLeft === 0
              ? `Hoy (${dueIso}) corresponde el mantenimiento preventivo de ${asset.name}.`
              : `El mantenimiento preventivo de ${asset.name} (${dueIso}) lleva ${Math.abs(daysLeft)} día(s) vencido.`;

        try {
          const notifRef = doc(db, "notifications", notifId);
          const existing = await getDoc(notifRef);
          if (!existing.exists()) {
            // Al crear en Firestore sin pushSent, onNotificationCreated envía el Push FCM a todos los celulares
            await setDoc(notifRef, {
              userId: user.uid,
              title: msgTitle,
              body: msgBody,
              type: 'maintenance',
              metadata: { assetId: asset.id, dueDate: dueIso, daysLeft: String(daysLeft) },
              createdAt: serverTimestamp(),
              read: false
            });
            toast(msgBody, { icon: '🛠️', duration: 7000 });
          }
        } catch {
          // Ignorar si ya fue creado por la Cloud Function
        }
      }
    };

    checkUpcomingMaintenances();
  }, [isLoggedIn, user, assets]);

  // --- PLAN LIMITS LOGIC ---
  const getPlanLimits = (planId: string) => {
    switch(planId) {
      case 'plan-enterprise': return { maxAssets: 9999, fleet: 'full', diag: 'auto', history: 'unlimited' };
      case 'plan-pro': return { maxAssets: 25, fleet: 'lite', diag: 'assisted', history: 50 };
      case 'plan-basic': return { maxAssets: 10, fleet: 'lite', diag: 'manual', history: 10 };
      case 'plan-free':
      default: return { maxAssets: 5, fleet: 'none', diag: 'manual', history: 5 };
    }
  };

  const planLimits = getPlanLimits(subscription.planId);

  // --- HANDLERS ---
  const handleAddAsset = async (data: any) => {
    if (!user) return;

    const editingAsset = activeData.asset && assets.some(a => a.id === activeData.asset!.id)
      ? activeData.asset
      : null;

    // LÓGICA DE LÍMITES POR PLAN (solo al crear un nuevo activo, no al editar)
    if (!editingAsset && assets.length >= planLimits.maxAssets) {
      toast.error(`Límite excedido. Su plan actual (${subscription.planId.replace('plan-', '').toUpperCase()}) solo permite ${planLimits.maxAssets} activos.`, { id: 'asset-save-toast' });
      closeModal('asset');
      if (role === 'client') setTab('client', 'subscriptions');
      return;
    }

    // Limpieza profunda de datos para Firebase (Elimina undefined)
    const cleanData = cleanForFirebase(data);
    const effectiveOwnerId = userData?.companyId || user.uid;

    try {
      let targetAssetId = editingAsset ? editingAsset.id : null;
      if (editingAsset) {
        await AssetService.updateAsset(editingAsset.id, cleanData);
        toast.success("Equipo actualizado.", { id: 'asset-save-toast' });
      } else {
        const docRef = await AssetService.createAsset({ ...cleanData, clientId: effectiveOwnerId, registeredAt: new Date().toISOString() });
        targetAssetId = docRef.id;
        toast.success("Equipo registrado.", { id: 'asset-save-toast' });
      }

      // Sincronización automática de recordatorios de mantenimiento (respaldado también por Cloud Function)
      if (targetAssetId && cleanData.nextMaintenanceDate) {
        try {
          const dueMs = new Date(`${cleanData.nextMaintenanceDate}T09:00:00`).getTime();
          const alertMs = dueMs - 7 * 24 * 60 * 60 * 1000;
          const alertDateIso = !isNaN(alertMs) ? new Date(alertMs).toISOString().split('T')[0] : cleanData.nextMaintenanceDate;
          const isUrgent = dueMs - Date.now() <= 7 * 24 * 60 * 60 * 1000;
          await setDoc(doc(db, "reminders", `rem_${targetAssetId}`), {
            id: `rem_${targetAssetId}`,
            assetId: targetAssetId,
            clientId: effectiveOwnerId,
            title: `Mantenimiento Preventivo: ${cleanData.name || 'Activo'}`,
            description: `Servicio programado para ${cleanData.name || 'unidad'} ${cleanData.licensePlate ? `(Placa: ${cleanData.licensePlate})` : ''} — Alerta 7 días antes (${alertDateIso})`,
            dueDate: cleanData.nextMaintenanceDate,
            alertDate: alertDateIso,
            status: isUrgent ? 'urgent' : 'pending',
            type: 'general',
            updatedAt: serverTimestamp()
          }, { merge: true });
        } catch (remErr) {
          console.warn("Aviso sincronizando reminder desde cliente:", remErr);
        }
      }
    } catch (err: any) {
      console.error("Firebase Error:", err);
      const detail = err?.code ? ` (${err.code})` : '';
      toast.error(`Error al guardar el activo${detail}.`, { id: 'asset-save-toast' });
    }
    closeModal('asset');
  };

  const handleUploadAvatar = async (file: File) => {
    if (!user) return;

    const loadingToast = toast.loading("Procesando imagen industrial...");

    try {
      // Punto #1: Compresión en el cliente para evitar el límite de 1MB de Firestore
      const compressedBase64 = await compressImage(file, 300, 0.6);

      // Actualizar documento de usuario global
      await setDoc(doc(db, "users", user.uid), {
        profileImage: compressedBase64
      }, { merge: true });

      // Si es técnico, actualizar también su perfil de marketplace para que el carnet se vea bien
      if (role === 'tech') {
        const userSnap = await getDoc(doc(db, "users", user.uid));
        const techId = userSnap.data()?.techId;
        if (techId) {
          await updateDoc(doc(db, "technicians", techId), {
            profileImage: compressedBase64
          });
        }
      }

      toast.success("Avatar optimizado y actualizado.", { id: loadingToast });
    } catch (err) {
      console.error("Image Processing Error:", err);
      toast.error("La imagen es demasiado pesada o no es válida.", { id: loadingToast });
    }
  };

  return (
    <PayPalScriptProvider options={{
      clientId: import.meta.env.VITE_PAYPAL_CLIENT_ID || "AQlNSkeKwqDGOMyXc_ehPacJUlyAmzF3BCsb7i0wlyGU-XNy01E99EbMen-Ue5I1tiOs2BlbMkM9shiY",
      currency: "USD",
      intent: "capture",
      components: "buttons,googlepay",
      "disable-funding": "paylater,venmo",
      locale: "es_PA"
    }}>
      <Toaster
        position="top-center"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#1c1d21',
            color: '#fff',
            borderRadius: '1.2rem',
            border: '1px solid rgba(255,255,255,0.1)',
            fontSize: '11px',
            fontWeight: '900',
            textTransform: 'uppercase',
            letterSpacing: '0.1em',
            padding: '16px 24px',
            boxShadow: '0 20px 40px rgba(0,0,0,0.4)',
            maxWidth: '450px'
          },
          success: {
            iconTheme: {
              primary: '#52ffac',
              secondary: '#000',
            },
            style: {
              border: '1px solid rgba(82,255,172,0.2)',
              boxShadow: '0 0 20px rgba(82,255,172,0.1)'
            }
          },
          error: {
            iconTheme: {
              primary: '#f43f5e',
              secondary: '#fff',
            },
            style: {
              border: '1px solid rgba(244,63,94,0.2)',
              boxShadow: '0 0 20px rgba(244,63,94,0.1)'
            }
          }
        }}
      />

      <AppRouter
        unreadCount={unreadCount}
        onShowNotifications={() => openModal('notification')}
        onShowSupport={() => openModal('support')}
        planLimits={planLimits}
        handleUploadAvatar={handleUploadAvatar}
        {...business}
        {...gps}
      />

      <InAppLogConsole />

      {isLoggedIn && user && (role === 'driver' || !!userData?.companyId || userData?.mustChangePassword === true) && (userData?.mustChangePassword === true || manualSecurityModalOpen) && (
        <FirstLoginSecurityModal
          userUid={user.uid}
          userName={loggedInName || 'Usuario'}
          userEmail={loggedInEmail || user.email || ''}
          isMandatory={userData?.mustChangePassword === true}
          onComplete={() => setManualSecurityModalOpen(false)}
          onClose={() => setManualSecurityModalOpen(false)}
        />
      )}

      <AnimatePresence>
        {modals.asset && (
          <AssetRegisterModal
            isOpen={modals.asset}
            onClose={() => closeModal('asset')}
            onAdd={handleAddAsset}
            assetToEdit={activeData.asset}
            maxAssets={planLimits.maxAssets}
            currentAssetsCount={assets.length}
          />
        )}

        {modals.tech && (
          <TechnicianProfileModal
            isOpen={modals.tech}
            onClose={() => closeModal('tech')}
            tech={activeData.tech}
            assets={assets}
            initialAssetId={activeData.asset?.id}
            onRequestQuote={business.handleRequestQuote}
            isAdmin={role === 'admin'}
            onVerifyTech={(tid) => business.handleVerifyTechnician(tid, true)}
          />
        )}

        {modals.editTech && (
          <TechnicianEditProfileModal
            isOpen={modals.editTech}
            onClose={() => closeModal('editTech')}
            profile={activeData.tech || technicians.find(t => t.userId === user?.uid) || { id: 'new', name: loggedInName, category: 'mecanico' } as any}
            onSave={async (updatedData) => {
              const targetTech = activeData.tech || technicians.find(t => t.userId === user?.uid);
              if (targetTech?.id && targetTech.id !== 'new') {
                await updateDoc(doc(db, "technicians", targetTech.id), updatedData);
              }
              if (user?.uid) {
                await updateDoc(doc(db, "users", user.uid), {
                  name: updatedData.name || loggedInName,
                  title: updatedData.title || '',
                  phone: updatedData.phone || '',
                  location: updatedData.location || '',
                  companyName: updatedData.companyName || ''
                });
              }
              toast.success("Perfil técnico actualizado correctamente.");
              closeModal('editTech');
            }}
          />
        )}

        {modals.editProfile && (
          <UserProfileEditModal
            isOpen={modals.editProfile}
            onClose={() => closeModal('editProfile')}
            userData={userData}
            userEmail={loggedInEmail || user?.email || ''}
            role={role}
            onSave={async (updatedData) => {
              if (!user?.uid) return;
              await updateDoc(doc(db, "users", user.uid), {
                name: updatedData.name,
                phone: updatedData.phone || '',
                location: updatedData.location || '',
                company: updatedData.company || '',
                companyName: updatedData.company || '',
                cedula: updatedData.cedula || ''
              });
              if (role === 'tech') {
                const userSnap = await getDoc(doc(db, "users", user.uid));
                const techId = userSnap.data()?.techId;
                if (techId) {
                  await updateDoc(doc(db, "technicians", techId), {
                    name: updatedData.name,
                    phone: updatedData.phone || '',
                    location: updatedData.location || '',
                    companyName: updatedData.company || ''
                  });
                }
              }
              toast.success("Perfil actualizado correctamente.");
              closeModal('editProfile');
            }}
          />
        )}

        {modals.signature && activeData.requestId && (
          <div className="fixed inset-0 z-[500] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div className="max-w-md w-full bg-[#121317] border border-[#2a2b2f] p-10 rounded-[3rem] space-y-10 shadow-2xl text-center">
               <h3 className="text-2xl font-black text-white uppercase tracking-tight">Cierre de <span className="text-[#5d3cfe]">Garantía</span></h3>
               <div className="flex justify-center gap-3 py-4 border-y border-[#2a2b2f]/50">
                  {[1,2,3,4,5].map(s => <button key={s} onClick={() => setRatingVal(s)} className="hover:scale-110 transition-transform"><Star className={`w-10 h-10 ${ratingVal >= s ? 'fill-amber-500 text-amber-500' : 'text-[#2a2b2f]'}`} /></button>)}
               </div>
               <SignaturePad onSave={sig => { business.handleCompleteJob(activeData.requestId!, sig, ratingVal, ""); closeModal('signature'); }} onCancel={() => closeModal('signature')} />
            </div>
          </div>
        )}

        {modals.support && (
          <SupportModal isOpen={modals.support} onClose={() => closeModal('support')} />
        )}

        {modals.notification && user && (
          <NotificationCenter userId={user.uid} onClose={() => closeModal('notification')} />
        )}

        {modals.payment && (
          <div className="fixed inset-0 z-[600] flex flex-col justify-end sm:justify-center sm:items-center p-0 sm:p-4 bg-black/90 backdrop-blur-xl overflow-y-auto">
             <div className="w-full h-full sm:h-auto sm:max-w-lg sm:max-h-[92vh] bg-[#0d0e12] sm:bg-[#121317] sm:border border-[#2a2b2f] rounded-none sm:rounded-3xl p-5 sm:p-8 space-y-5 sm:space-y-6 shadow-2xl animate-fade-in-up relative my-auto pt-[max(env(safe-area-inset-top),1rem)] pb-[max(env(safe-area-inset-bottom),1.5rem)] overflow-y-auto">
                <button onClick={() => closeModal('payment')} className="absolute top-4 right-4 sm:top-6 sm:right-6 p-2.5 bg-white/5 rounded-xl hover:bg-rose-600 text-white transition-all z-50 active:scale-95"><X className="w-4 h-4 sm:w-5 sm:h-5" /></button>
                <div className="text-center space-y-2.5 pt-4 sm:pt-0">
                   <div className="w-12 h-12 sm:w-16 sm:h-16 bg-[#52ffac]/10 rounded-2xl flex items-center justify-center mx-auto text-[#52ffac] border border-[#52ffac]/20 shadow-lg shadow-[#52ffac]/10">
                      <CreditCard className="w-6 h-6 sm:w-8 sm:h-8" />
                   </div>
                   <h3 className="text-xl sm:text-2xl font-black text-white uppercase tracking-tight">Checkout Seguro</h3>
                   <p className="text-[8px] sm:text-[10px] text-[#8a879d] font-black uppercase tracking-[0.3em]">Procesamiento Encriptado AES-256</p>
                </div>

                <div className="bg-white/5 border border-white/10 p-5 sm:p-6 rounded-[1.5rem] sm:rounded-[2rem] space-y-4">
                   <div className="flex justify-between items-center">
                      <span className="text-[10px] font-black text-[#c8c4d9] uppercase tracking-widest">Concepto</span>
                      <span className="text-xs font-black text-white uppercase">
                        {activeData.plan
                          ? `Suscripción ${role === 'tech' ? 'Especialista' : 'Corporativa'}: ${activeData.plan.replace('plan-','').toUpperCase()}`
                          : (activeData.request?.amountPaid && activeData.request.amountPaid > 0)
                            ? `Saldo Pendiente: ${activeData.request?.assetName}`
                            : `Reserva de Inspección: ${activeData.request?.assetName}`}
                      </span>
                   </div>
                   <div className="h-px bg-white/5"></div>
                   <div className="flex justify-between items-end">
                      <span className="text-[10px] font-black text-[#c8c4d9] uppercase tracking-widest mb-1">Monto a Depositar</span>
                      <p className="text-4xl font-black text-[#52ffac] italic tracking-tighter leading-none">
                        ${(() => {
                          if (activeData.plan) {
                            if (role === 'tech') return activeData.plan === 'plan-pro' ? '45' : '99';
                            return activeData.plan === 'plan-pro' ? '89' : activeData.plan === 'plan-enterprise' ? '199' : '29';
                          }
                          const req = activeData.request;
                          if (!req) return '0';
                          if (req.amountPaid && req.amountPaid > 0) {
                             return (req.price - req.amountPaid).toFixed(2);
                          }
                          return (req.visitFeeAmount || 15).toFixed(2);
                        })()}
                      </p>
                   </div>
                </div>

                <div className="space-y-3">
                   <button
                     onClick={() => {
                        if (activeData.plan) {
                          business.handleRequestSubscription(user!.uid, activeData.plan);
                        } else {
                          business.handleAcceptQuote(activeData.request?.id || '', 'yappy');
                        }
                        closeModal('payment');
                     }}
                     className="w-full py-4 bg-[#52ffac] text-[#0d0e12] rounded-2xl text-[11px] font-black uppercase tracking-widest shadow-xl shadow-[#52ffac]/20 hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-3"
                   >
                      <Zap className="w-4 h-4 fill-current" /> Pagar vía YAPPY (Automático)
                   </button>

                   <button
                     onClick={() => {
                        if (activeData.plan) {
                          business.handleRequestSubscription(user!.uid, activeData.plan);
                        } else {
                          business.handleAcceptQuote(activeData.request?.id || '', 'ach');
                        }
                        closeModal('payment');
                     }}
                     className="w-full py-4 bg-[#1c1d21] border border-[#2a2b2f] text-white hover:border-[#5d3cfe] rounded-2xl text-[11px] font-black uppercase tracking-widest transition-all flex items-center justify-center gap-3"
                   >
                      <Building2 className="w-4 h-4 text-[#5d3cfe]" /> Transferencia ACH (Conciliación Automática)
                   </button>

                   <div className="rounded-2xl overflow-hidden shadow-none hover:border-[#5d3cfe] active:scale-[0.98] transition-all h-[54px] bg-[#1c1d21] border border-[#2a2b2f]">
                      <GooglePayButton
                        environment={import.meta.env.VITE_GOOGLE_PAY_ENV === 'PRODUCTION' ? 'PRODUCTION' : 'TEST'}
                        buttonColor="black"
                        buttonType="pay"
                        buttonSizeMode="fill"
                        buttonRadius={16}
                        style={{ width: '100%', height: '52px', border: 'none', outline: 'none' }}
                        paymentRequest={{
                          apiVersion: 2,
                          apiVersionMinor: 0,
                          allowedPaymentMethods: [
                            {
                              type: 'CARD',
                              parameters: {
                                allowedAuthMethods: ['PAN_ONLY', 'CRYPTOGRAM_3DS'],
                                allowedCardNetworks: ['MASTERCARD', 'VISA'],
                              },
                              tokenizationSpecification: {
                                type: 'PAYMENT_GATEWAY',
                                parameters: {
                                  gateway: import.meta.env.VITE_GOOGLE_PAY_GATEWAY || 'example',
                                  gatewayMerchantId: import.meta.env.VITE_GOOGLE_PAY_GATEWAY_MERCHANT_ID || 'exampleGatewayMerchantId',
                                },
                              },
                            },
                          ],
                          merchantInfo: {
                            merchantId: import.meta.env.VITE_GOOGLE_PAY_MERCHANT_ID || 'BCR2DN6DRKU6TODA',
                            merchantName: 'MantechPro PA',
                          },
                          transactionInfo: {
                            totalPriceStatus: 'FINAL',
                            totalPriceLabel: 'Total',
                            totalPrice: activeData.plan
                              ? (role === 'tech'
                                  ? (activeData.plan === 'plan-pro' ? '45.00' : '99.00')
                                  : (activeData.plan === 'plan-pro' ? '89.00' : activeData.plan === 'plan-enterprise' ? '199.00' : '29.00'))
                              : (activeData.request?.price || '0').toString(),
                            currencyCode: 'USD',
                            countryCode: 'PA',
                          },
                        }}
                        onLoadPaymentData={async (paymentRequest: any) => {
                          const loading = toast.loading("Verificando transacción en servidor seguro...");
                          try {
                            const token = paymentRequest?.paymentMethodData?.tokenizationData?.token || `gpay-${Date.now()}`;
                            const calculatedAmount = activeData.plan
                              ? (role === 'tech'
                                  ? (activeData.plan === 'plan-pro' ? 45 : 99)
                                  : (activeData.plan === 'plan-pro' ? 89 : activeData.plan === 'plan-enterprise' ? 199 : 29))
                              : (activeData.request?.price || 0);

                            await verifyPaymentOrder({
                              orderId: token,
                              provider: 'googlepay',
                              userId: user!.uid,
                              planId: activeData.plan || null,
                              requestId: activeData.request?.id || null,
                              amount: calculatedAmount
                            });

                            toast.success("Pago verificado y registrado exitosamente.", { id: loading });
                            closeModal('payment');
                          } catch (err: any) {
                            console.error("Error validando pago:", err);
                            toast.error("Error en validación de pago por el servidor.", { id: loading });
                          }
                        }}
                      />
                   </div>

                   <div className="pt-1 [color-scheme:normal]">
                      <PayPalButtons
                        style={{ layout: "vertical", shape: "rect", color: "blue", height: 50 }}
                        createOrder={(data, actions) => {
                          const price = activeData.plan
                            ? (role === 'tech'
                                ? (activeData.plan === 'plan-pro' ? '45.00' : '99.00')
                                : (activeData.plan === 'plan-pro' ? '89.00' : activeData.plan === 'plan-enterprise' ? '199.00' : '29.00'))
                            : (activeData.request?.price || '0').toString();

                          return actions.order.create({
                            intent: "CAPTURE",
                            application_context: {
                              shipping_preference: "NO_SHIPPING"
                            },

                            purchase_units: [{
                              description: activeData.plan ? `MantechPro Subscription: ${activeData.plan}` : `MantechPro Service: ${activeData.request?.assetName}`,
                              amount: { currency_code: "USD", value: price }
                            }]
                          });
                        }}
                        onApprove={async (data, actions) => {
                          const loading = toast.loading("Validando orden con el servidor central...");
                          try {
                            const order = await actions.order!.capture();
                            const orderId = order.id || data.orderID || `paypal-${Date.now()}`;
                            const calculatedAmount = activeData.plan
                              ? (role === 'tech'
                                  ? (activeData.plan === 'plan-pro' ? 45 : 99)
                                  : (activeData.plan === 'plan-pro' ? 89 : activeData.plan === 'plan-enterprise' ? 199 : 29))
                              : (activeData.request?.price || 0);

                            await verifyPaymentOrder({
                              orderId,
                              provider: 'paypal',
                              userId: user!.uid,
                              planId: activeData.plan || null,
                              requestId: activeData.request?.id || null,
                              amount: calculatedAmount
                            });

                            toast.success("Pago verificado y suscripción activada.", { id: loading });
                            closeModal('payment');
                          } catch (err: any) {
                            console.error("Error validando pago PayPal:", err);
                            toast.error("Error al certificar el pago en el servidor.", { id: loading });
                          }
                        }}
                      />
                   </div>
                </div>
                <p className="text-[8px] text-[#474556] font-bold uppercase text-center tracking-widest">Al confirmar, usted acepta los términos de uso y licencia MantechPro.</p>
             </div>
          </div>
        )}

        {modals.demo && (
          <div className="fixed inset-0 z-[300] bg-[#0d0e12]/98 backdrop-blur-3xl flex items-center justify-center p-4">
            <div className="w-full max-w-5xl bg-[#121317] border border-white/10 rounded-[3rem] overflow-hidden shadow-[0_0_100px_rgba(93,60,254,0.15)] animate-fade-in-up relative flex flex-col md:flex-row h-full max-h-[85vh]">
              <button onClick={() => closeModal('demo')} className="absolute top-8 right-8 z-50 p-3 bg-white/5 hover:bg-rose-600 text-white rounded-2xl border border-white/10 transition-all active:scale-90 group"><X className="w-6 h-6 group-hover:rotate-90 transition-transform" /></button>
              <div className="md:w-1/3 bg-[#1c1d21] p-12 flex flex-col justify-between border-r border-white/5">
                <div className="space-y-8">
                  <Logo size="md" />
                  <div className="space-y-4">
                    <h3 className="text-3xl font-black text-white leading-none uppercase tracking-tighter">Ecosistema <br /><span className="text-[#5d3cfe]">Master V4</span></h3>
                    <p className="text-xs font-bold text-[#c8c4d9] uppercase tracking-widest opacity-60">Infraestructura de Grado Industrial.</p>
                  </div>
                </div>
                <div className="space-y-6">
                  <div className="p-5 bg-black/40 rounded-3xl border border-white/5 space-y-3">
                    <div className="flex items-center gap-2"><span className="w-2 h-2 rounded-full bg-[#52ffac] animate-pulse"></span><span className="text-[9px] font-black text-[#52ffac] uppercase tracking-[0.2em]">Servidores Activos</span></div>
                    <p className="text-[10px] text-white/40 font-medium">Uptime del 99.9% con redundancia satelital.</p>
                  </div>
                  <p className="text-[8px] font-black text-[#474556] uppercase tracking-[0.3em] text-center">© 2026 MantechPro Panama</p>
                </div>
              </div>
              <div className="md:w-2/3 p-12 overflow-y-auto custom-scrollbar bg-grid-white/[0.02]">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {[
                    { t: "Rastreo Sat-Link V4", d: "Telemetría en tiempo real.", i: Globe, c: "#52ffac" },
                    { t: "IA Predictiva", d: "Algoritmos de desgaste.", i: BrainCircuit, c: "#5d3cfe" },
                    { t: "Custodia Escrow", d: "Seguridad bancaria.", i: ShieldCheck, c: "#f59e0b" },
                    { t: "Mantech ID", d: "Récord policivo validado.", i: BadgeCheck, c: "#e11d48" },
                    { t: "Logística B2B", d: "Gestión de flotas.", i: Truck, c: "#c7bfff" },
                    { t: "Soporte 24/7", d: "Asistente virtual.", i: MessageSquare, c: "#ffffff" }
                  ].map((f, idx) => (
                    <div key={idx} className="p-8 bg-[#1c1d21]/50 border border-white/5 rounded-[2.5rem] hover:border-white/20 transition-all group">
                      <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-6 shadow-2xl transition-transform group-hover:scale-110" style={{ backgroundColor: `${f.c}10`, color: f.c }}><f.i className="w-6 h-6" /></div>
                      <h4 className="text-sm font-black text-white uppercase tracking-tight mb-2">{f.t}</h4>
                      <p className="text-[11px] text-[#c8c4d9] font-medium leading-relaxed opacity-70">{f.d}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-10 p-8 bg-[#5d3cfe] rounded-[2.5rem] flex flex-col sm:flex-row items-center justify-between gap-6 shadow-2xl">
                  <div><h4 className="text-xl font-black text-white uppercase tracking-tighter leading-none">¿Listo para escalar?</h4><p className="text-[10px] text-white/80 font-bold uppercase tracking-widest mt-2">Prueba el autodiagnóstico ahora mismo.</p></div>
                  <button onClick={() => closeModal('demo')} className="px-8 py-4 bg-white text-[#5d3cfe] rounded-2xl text-[10px] font-black uppercase tracking-widest hover:scale-105 transition-all shadow-xl">Empezar Tour Gratis</button>
                </div>
              </div>
            </div>
          </div>
        )}

        {modals.fuel && activeData.asset && (
          <FuelAuditModal
            isOpen={modals.fuel}
            onClose={() => closeModal('fuel')}
            asset={assets.find(a => a.id === activeData.asset?.id) || activeData.asset}
            onAddLog={business.handleAddFuelLog}
          />
        )}

        {modals.engineeringReport && activeData.asset && (
          <AssetEngineeringReportModal
            isOpen={modals.engineeringReport}
            onClose={() => closeModal('engineeringReport')}
            asset={assets.find(a => a.id === activeData.asset?.id) || activeData.asset}
            allAssets={assets}
          />
        )}

        {modals.report && activeData.request && (
          <ServiceReportModal
            isOpen={modals.report}
            onClose={() => closeModal('report')}
            request={requests.find(r => r.id === activeData.request?.id) || activeData.request}
          />
        )}

        {modals.preTrip && activeData.asset && (
          <PreTripInspectionModal
            isOpen={modals.preTrip}
            onClose={() => closeModal('preTrip')}
            assetName={activeData.asset.name}
            onSave={(insp) => business.handleAddPreTrip(activeData.asset!.id, insp)}
          />
        )}

        {modals.quote && activeData.request && (
          <QuoteModal
            isOpen={modals.quote}
            onClose={() => closeModal('quote')}
            request={activeData.request}
            onSend={business.handleSendQuote}
            techPlan={technicians.find(t => t.id === activeData.request?.techId)?.plan || 'basic'}
          />
        )}

        {modals.material && activeData.request && (
          <MaterialModal
            isOpen={modals.material}
            onClose={() => closeModal('material')}
            request={activeData.request}
            onSave={business.handleSaveMaterial}
          />
        )}

        {modals.unforeseen && activeData.request && (
          <UnforeseenModal
            isOpen={modals.unforeseen}
            onClose={() => closeModal('unforeseen')}
            request={activeData.request}
            onTrigger={business.handleTriggerUnforeseen}
          />
        )}

        {modals.priceAdjustment && activeData.request && (
          <PriceAdjustmentModal
            isOpen={modals.priceAdjustment}
            onClose={() => closeModal('priceAdjustment')}
            request={activeData.request}
            onAdjust={business.handleProposePriceAdjustment}
          />
        )}

        {modals.reason && (
          <ReasonModal
            isOpen={modals.reason}
            onClose={() => closeModal('reason')}
            onConfirm={activeData.onReasonConfirm}
            title={activeData.reasonTitle}
            placeholder={activeData.reasonPlaceholder}
          />
        )}

        {modals.confirmation && (
          <ConfirmationModal
            isOpen={modals.confirmation}
            onClose={() => closeModal('confirmation')}
            onConfirm={activeData.onConfConfirm}
            title={activeData.confTitle}
            message={activeData.confMessage}
            type={activeData.confType}
          />
        )}

        {modals.info && (
          <InfoModal
            isOpen={modals.info}
            onClose={() => closeModal('info')}
            slug={activeData.infoSlug}
          />
        )}

        {modals.videoCall && (
          <VideoCallModal
            isOpen={modals.videoCall}
            onClose={() => closeModal('videoCall')}
            roomName={activeData.videoRoom || 'MantechPro_Room_General'}
            userName={loggedInName || 'Usuario'}
            isVoiceOnly={Boolean(activeData.isVoiceOnly)}
          />
        )}
      </AnimatePresence>

      {isLoggedIn && role !== 'admin' && (
        <Chatbot247
          assets={assets}
          requests={requests}
          hideFloatingLauncher
          onScheduleService={(techId, assetId) => {
            business.handleRequestQuote(techId, assetId, "Solicitud vía Asistente IA");
          }}
        />
      )}
    </PayPalScriptProvider>
  );
}
