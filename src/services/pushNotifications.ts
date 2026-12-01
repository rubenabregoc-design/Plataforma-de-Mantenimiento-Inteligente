import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { getMessaging, getToken, onMessage } from 'firebase/messaging';
import { doc, setDoc, updateDoc, arrayUnion, arrayRemove, serverTimestamp } from 'firebase/firestore';
import { db, app } from '../firebase';
import { toast } from 'react-hot-toast';
import { triggerHaptic } from '../hooks/useAndroidNative';
import type { Asset, AgendaEvent } from '../types';

const VAPID_KEY = import.meta.env.VITE_FIREBASE_VAPID_KEY || 'BDjB4bJgCIbGeHWbAG9DTCcoZ1f8p8Krbx6zCbDn5DaK23O4mPOdTRewqbjqx4R7QUbSm3j6WuZPlaTtg4GOxWw';
const FCM_TOKEN_STORAGE_KEY = 'mantech_current_fcm_token';
const PENDING_NAV_STORAGE_KEY = 'mantech_pending_notification_nav';
export const MANTECH_ALERT_CHANNEL_ID = 'mantech_alerts';
export const NOTIFICATION_NAV_EVENT = 'mantech-notification-navigate';

export interface NotificationNavPayload {
  assetId?: string;
  requestId?: string;
  agendaId?: string;
  reminderId?: string;
  callRoom?: string;
  isVoiceOnly?: boolean;
  type?: string;
  title?: string;
  body?: string;
  nativeEventId?: string;
  receivedAt?: number;
}

const LOCAL_MAINT_ID_MIN = 500000;
const LOCAL_MAINT_ID_MAX = 599999;

let activeUserId: string | null = null;
let nativeListenersBound = false;
let actionListenersBound = false;
let webMessageListenerBound = false;
let currentDeviceToken: string | null = null;
let permissionFlowPromise: Promise<boolean> | null = null;
let pendingNavMemory: NotificationNavPayload | null = null;
let lastDispatchedSignature = '';
let lastDispatchedAt = 0;

function normalizeNavPayload(raw: Record<string, any> | null | undefined): NotificationNavPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawVoice = raw.isVoiceOnly ?? raw.is_voice_only;
  const cleanStr = (v: unknown) => (v !== undefined && v !== null && String(v).trim() !== '' ? String(v).trim() : undefined);

  const payload: NotificationNavPayload = {
    assetId: cleanStr(raw.assetId ?? raw.asset_id),
    requestId: cleanStr(raw.requestId ?? raw.request_id),
    agendaId: cleanStr(raw.agendaId ?? raw.agenda_id),
    reminderId: cleanStr(raw.reminderId ?? raw.reminder_id),
    callRoom: cleanStr(raw.callRoom ?? raw.call_room),
    isVoiceOnly: rawVoice === true || rawVoice === 'true',
    type: cleanStr(raw.type),
    title: raw.title ? String(raw.title) : undefined,
    body: raw.body ? String(raw.body) : undefined,
    nativeEventId: cleanStr(raw.nativeEventId),
    receivedAt: Date.now()
  };

  if (
    !payload.assetId &&
    !payload.requestId &&
    !payload.agendaId &&
    !payload.reminderId &&
    !payload.callRoom &&
    !payload.type
  ) {
    return null;
  }

  return payload;
}

export function dispatchNotificationNavigation(raw: Partial<NotificationNavPayload> | Record<string, any> | null | undefined): void {
  const payload = normalizeNavPayload(raw as Record<string, any>);
  if (!payload) return;

  // Marcar evento nativo como consumido para evitar reintentos duplicados del puente Android
  if (payload.nativeEventId) {
    (window as any).__MANTECH_CONSUMED_NOTIF_ID__ = payload.nativeEventId;
  }

  // Deduplicar si tanto el puente nativo (MainActivity) como Capacitor disparan por el mismo toque
  const signature = [
    payload.type || '',
    payload.assetId || '',
    payload.requestId || '',
    payload.agendaId || '',
    payload.reminderId || '',
    payload.callRoom || ''
  ].join('|');
  const now = Date.now();
  if (signature === lastDispatchedSignature && now - lastDispatchedAt < 5000) {
    return;
  }
  lastDispatchedSignature = signature;
  lastDispatchedAt = now;

  pendingNavMemory = payload;
  try {
    sessionStorage.setItem(PENDING_NAV_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignorar si storage no disponible
  }

  window.dispatchEvent(new CustomEvent(NOTIFICATION_NAV_EVENT, { detail: payload }));
}

function consumeInitialNativeNotification(): NotificationNavPayload | null {
  try {
    const win = window as any;
    const raw = win.__MANTECH_INITIAL_NOTIF__;
    if (!raw) return null;
    delete win.__MANTECH_INITIAL_NOTIF__;
    const payload = normalizeNavPayload(raw);
    if (!payload) return null;
    if (payload.nativeEventId) {
      win.__MANTECH_CONSUMED_NOTIF_ID__ = payload.nativeEventId;
    }
    return payload;
  } catch {
    return null;
  }
}

export function getPendingNotificationNavigation(): NotificationNavPayload | null {
  const fromNative = consumeInitialNativeNotification();
  if (fromNative) {
    dispatchNotificationNavigation(fromNative);
    return pendingNavMemory;
  }
  if (pendingNavMemory) return pendingNavMemory;
  try {
    const raw = sessionStorage.getItem(PENDING_NAV_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as NotificationNavPayload;
      // Descartar navegaciones muy viejas (> 2 minutos)
      if (!parsed.receivedAt || Date.now() - parsed.receivedAt < 120000) {
        pendingNavMemory = parsed;
        return parsed;
      }
      sessionStorage.removeItem(PENDING_NAV_STORAGE_KEY);
    }
  } catch {
    // Ignorar
  }
  return null;
}

export function clearPendingNotificationNavigation(): void {
  pendingNavMemory = null;
  try {
    sessionStorage.removeItem(PENDING_NAV_STORAGE_KEY);
  } catch {
    // Ignorar
  }
}

/**
 * Registra los listeners de toque (tap) en notificaciones desde el arranque de la app
 * para capturar tanto aperturas en frío (app cerrada) como en segundo plano.
 */
export function initNotificationActionListeners(): void {
  if (actionListenersBound) return;
  actionListenersBound = true;

  // 0. Puente directo para intents nativos inyectados por MainActivity.java (cold start y warm start)
  (window as any).__MANTECH_HANDLE_NATIVE_NOTIF__ = (raw: Record<string, any>) => {
    try {
      delete (window as any).__MANTECH_INITIAL_NOTIF__;
    } catch {
      // Ignorar
    }
    triggerHaptic('light');
    dispatchNotificationNavigation(raw);
  };

  const initialNative = consumeInitialNativeNotification();
  if (initialNative) {
    dispatchNotificationNavigation(initialNative);
  }

  // 1. Soporte Deep Link por URL (ej. al tocar una notificación Web Push)
  try {
    const params = new URLSearchParams(window.location.search);
    const assetId = params.get('assetId') || undefined;
    const requestId = params.get('requestId') || undefined;
    const agendaId = params.get('agendaId') || undefined;
    const reminderId = params.get('reminderId') || undefined;
    const type = params.get('notifType') || undefined;
    if (assetId || requestId || agendaId || reminderId) {
      dispatchNotificationNavigation({ assetId, requestId, agendaId, reminderId, type });
      params.delete('assetId');
      params.delete('requestId');
      params.delete('agendaId');
      params.delete('reminderId');
      params.delete('notifType');
      const cleanSearch = params.toString();
      const newUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
      window.history.replaceState({}, '', newUrl);
    }
  } catch {
    // Ignorar
  }

  if (!Capacitor.isNativePlatform()) return;

  // 2. Toque en Notificación Push de Firebase (barra de Android / iOS)
  PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    console.log('👆 Usuario abrió notificación Push FCM:', action);
    triggerHaptic('light');
    const merged = {
      ...((action?.notification as any)?.extra || {}),
      ...(action?.notification?.data || {})
    } as Record<string, any>;
    dispatchNotificationNavigation({
      ...merged,
      title: action?.notification?.title || merged.title,
      body: action?.notification?.body || merged.body
    });
  }).catch((err) => console.warn('Aviso listener pushNotificationActionPerformed:', err));

  // 3. Toque en Notificación Local (compatibilidad con notificaciones locales previas)
  LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    console.log('👆 Usuario abrió notificación Local:', action);
    triggerHaptic('light');
    const merged = {
      ...((action?.notification as any)?.data || {}),
      ...(action?.notification?.extra || {})
    } as Record<string, any>;
    dispatchNotificationNavigation({
      ...merged,
      title: action?.notification?.title || merged.title,
      body: action?.notification?.body || merged.body
    });
  }).catch((err) => console.warn('Aviso listener localNotificationActionPerformed:', err));
}

/**
 * Crea el canal de notificaciones de máxima prioridad (`mantech_alerts`)
 * tanto en PushNotifications (FCM) como en LocalNotifications (respaldo offline).
 * Nota: se omite `sound` para que Android use el sonido predeterminado del sistema
 * (en Capacitor pasar sound:'default' buscaría /res/raw/default y silenciaría el canal).
 */
export async function ensureAndroidAlertChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;

  const channelConfig = {
    id: MANTECH_ALERT_CHANNEL_ID,
    name: 'Alertas Operativas MantechPro',
    description: 'Notificaciones de mantenimientos programados, citas, órdenes y emergencias',
    importance: 5 as const,
    visibility: 1 as const,
    vibration: true,
    lights: true,
    lightColor: '#5d3cfe'
  };

  await Promise.allSettled([
    PushNotifications.createChannel(channelConfig),
    LocalNotifications.createChannel(channelConfig)
  ]);
}

async function persistTokenToFirestore(userId: string, token: string, platform: 'android' | 'ios' | 'web'): Promise<void> {
  if (!userId || !token) return;
  currentDeviceToken = token;
  try {
    localStorage.setItem(FCM_TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignorar si storage no disponible
  }

  const payload: Record<string, any> = {
    pushTokens: arrayUnion(token),
    lastTokenUpdate: serverTimestamp()
  };

  if (platform === 'android') {
    payload.pushToken = token;
    payload.androidPushToken = token;
    payload.platform = 'android';
  } else if (platform === 'ios') {
    payload.pushToken = token;
    payload.iosPushToken = token;
    payload.platform = 'ios';
  } else {
    // En Web NO sobrescribimos `pushToken` ni `platform` para no desconectar celulares Android/iOS
    payload.webPushToken = token;
    payload.lastWebTokenUpdate = serverTimestamp();
  }

  const userRef = doc(db, 'users', userId);
  try {
    await updateDoc(userRef, payload);
    console.log(`✅ Token FCM (${platform}) sincronizado en Firestore para usuario ${userId}`);
  } catch (err: any) {
    // Si el documento de usuario aún se está creando en primer inicio de sesión, reintentar tras un instante
    if (err?.code === 'not-found') {
      setTimeout(() => {
        updateDoc(userRef, payload).catch((retryErr) => {
          setDoc(userRef, payload, { merge: true }).catch(() => console.error('Error guardando token FCM en Firestore:', retryErr));
        });
      }, 2500);
    } else {
      console.error('Error guardando token FCM en Firestore:', err);
    }
  }
}

/**
 * Registra el dispositivo para notificaciones push (Firebase Cloud Messaging).
 * Soporta múltiples celulares y navegadores simultáneamente sin sobrescribirse entre sí.
 */
export async function registerPushToken(userId: string): Promise<void> {
  if (!userId) return;
  activeUserId = userId;

  // ==========================================
  // RUTA 1: CELULAR NATIVO ANDROID / iOS (Capacitor + FCM)
  // ==========================================
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform() === 'ios' ? 'ios' : 'android';
    try {
      await ensureAndroidAlertChannel();

      // 1. Solicitar permiso una sola vez (evita colisiones con LocalNotifications en Android 13+)
      permissionFlowPromise = (async () => {
        let permStatus = await PushNotifications.checkPermissions();
        if (permStatus.receive === 'prompt' || permStatus.receive === 'prompt-with-rationale') {
          permStatus = await PushNotifications.requestPermissions();
        }
        return permStatus.receive === 'granted';
      })();

      const granted = await permissionFlowPromise;
      if (!granted) {
        console.warn('🔕 Permiso de notificaciones nativas denegado por el usuario.');
        return;
      }

      // 2. IMPORTANTE: Registrar listeners ANTES de llamar a PushNotifications.register()
      // para evitar perder el evento 'registration' cuando FCM responde inmediatamente.
      if (!nativeListenersBound) {
        nativeListenersBound = true;

        await PushNotifications.addListener('registration', async (token) => {
          console.log('✅ Token FCM Nativo recibido:', token.value?.slice(0, 20) + '...');
          if (activeUserId && token?.value) {
            await persistTokenToFirestore(activeUserId, token.value, platform);
          }
        });

        await PushNotifications.addListener('registrationError', (error) => {
          console.error('❌ Error de registro FCM nativo:', error);
        });

        await PushNotifications.addListener('pushNotificationReceived', (notification) => {
          console.log('📲 Notificación Push FCM en Primer Plano:', notification);
          triggerHaptic('medium');
          toast(notification.body || notification.title || 'Nueva alerta MantechPro', {
            icon: '🔔',
            duration: 6000,
            style: {
              background: '#16171d',
              color: '#fff',
              border: '1px solid #5d3cfe',
              borderRadius: '1rem',
              fontSize: '11px',
              fontWeight: '800'
            }
          });
        });
      }

      // Asegurar también los listeners de toque (tap) en notificaciones
      initNotificationActionListeners();

      // 3. Registrar con Firebase Cloud Messaging Nativo
      await PushNotifications.register();

      // Si ya tenemos el token en memoria/cache de esta sesión, asegurar que se guarde para el userId actual
      if (currentDeviceToken) {
        await persistTokenToFirestore(userId, currentDeviceToken, platform);
      }

      return;
    } catch (nativeErr) {
      console.error('❌ Error inicializando notificaciones nativas:', nativeErr);
      return;
    }
  }

  // ==========================================
  // RUTA 2: NAVEGADOR WEB / PWA (Firebase Web Push)
  // ==========================================
  if (!('Notification' in window) || !('serviceWorker' in navigator)) {
    console.warn('🔕 Entorno web sin soporte de notificaciones push.');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    await navigator.serviceWorker.ready;

    if (Notification.permission === 'denied') {
      console.log('🔕 Notificaciones bloqueadas en los permisos del navegador.');
      return;
    }

    const messaging = getMessaging(app);
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    if (permission !== 'granted') return;

    if (!VAPID_KEY) {
      console.warn('⚠️ Falta VAPID_KEY en el entorno para Web Push.');
      return;
    }

    let token = '';
    try {
      token = await getToken(messaging, {
        vapidKey: VAPID_KEY,
        serviceWorkerRegistration: registration
      });
    } catch (pushErr: any) {
      if (pushErr?.name === 'AbortError') {
        await new Promise(resolve => setTimeout(resolve, 3000));
        token = await getToken(messaging, {
          vapidKey: VAPID_KEY,
          serviceWorkerRegistration: registration
        });
      } else {
        throw pushErr;
      }
    }

    if (token) {
      await persistTokenToFirestore(userId, token, 'web');
    }

    if (!webMessageListenerBound) {
      webMessageListenerBound = true;
      onMessage(messaging, (payload) => {
        const { title, body } = payload.notification || {};
        if (title || body) {
          toast(body || title || 'Nueva alerta MantechPro', {
            icon: '🔔',
            duration: 6000,
            style: {
              background: '#16171d',
              color: '#fff',
              border: '1px solid #5d3cfe'
            }
          });
        }
      });
    }
  } catch (err: any) {
    console.warn('ℹ️ Servicio de notificaciones Push Web no disponible en este entorno/navegador:', err?.message || err);
  }
}

/**
 * Desvincula el token de ESTE dispositivo al cerrar sesión para evitar
 * que reciba alertas de otra cuenta si cambia de usuario en el mismo teléfono.
 */
export async function unregisterPushToken(userId?: string | null): Promise<void> {
  const targetUid = userId || activeUserId;
  activeUserId = null;

  let token = currentDeviceToken;
  if (!token) {
    try {
      token = localStorage.getItem(FCM_TOKEN_STORAGE_KEY);
    } catch {
      token = null;
    }
  }
  if (!targetUid || !token) return;

  try {
    await updateDoc(doc(db, 'users', targetUid), {
      pushTokens: arrayRemove(token)
    });
  } catch {
    // No bloquear logout si está sin conexión
  }
}

/**
 * Limpia cualquier alarma local heredada (IDs 500000..599999) en Android/iOS.
 * Todas las alertas programadas de mantenimientos y citas se envían y deduplican
 * de forma centralizada mediante Firebase Cloud Functions + FCM (con cola TTL de 24h),
 * evitando notificaciones duplicadas a las 8:00 AM en el teléfono.
 */
export async function syncLocalMaintenanceNotifications(
  _assets: Asset[] = [],
  _agenda: AgendaEvent[] = []
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  try {
    // Esperar a que termine el flujo de permisos de PushNotifications para no chocar diálogos
    if (permissionFlowPromise) {
      await permissionFlowPromise.catch(() => false);
    }

    const pending = await LocalNotifications.getPending();
    const toCancel = (pending.notifications || [])
      .filter(n => n.id >= LOCAL_MAINT_ID_MIN && n.id <= LOCAL_MAINT_ID_MAX)
      .map(n => ({ id: n.id }));

    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
      console.log(`🧹 ${toCancel.length} alarma(s) local(es) heredada(s) cancelada(s) para evitar duplicados con FCM.`);
    }
  } catch (err) {
    console.warn('Aviso limpiando alarmas locales heredadas:', err);
  }
}
