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
  callRoom?: string;
  isVoiceOnly?: boolean;
  type?: string;
  title?: string;
  body?: string;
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

export function dispatchNotificationNavigation(raw: Partial<NotificationNavPayload> | null | undefined): void {
  if (!raw) return;
  const rawVoice = (raw as any).isVoiceOnly;
  const payload: NotificationNavPayload = {
    assetId: raw.assetId ? String(raw.assetId).trim() : undefined,
    requestId: raw.requestId ? String(raw.requestId).trim() : undefined,
    agendaId: raw.agendaId ? String(raw.agendaId).trim() : undefined,
    callRoom: raw.callRoom ? String(raw.callRoom).trim() : undefined,
    isVoiceOnly: rawVoice === true || rawVoice === 'true',
    type: raw.type ? String(raw.type).trim() : undefined,
    title: raw.title ? String(raw.title) : undefined,
    body: raw.body ? String(raw.body) : undefined,
    receivedAt: Date.now()
  };

  if (!payload.assetId && !payload.requestId && !payload.agendaId && !payload.callRoom && !payload.type) return;

  pendingNavMemory = payload;
  try {
    sessionStorage.setItem(PENDING_NAV_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignorar si storage no disponible
  }

  window.dispatchEvent(new CustomEvent(NOTIFICATION_NAV_EVENT, { detail: payload }));
}

export function getPendingNotificationNavigation(): NotificationNavPayload | null {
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

  // 1. Soporte Deep Link por URL (ej. al tocar una notificación Web Push)
  try {
    const params = new URLSearchParams(window.location.search);
    const assetId = params.get('assetId') || undefined;
    const requestId = params.get('requestId') || undefined;
    const agendaId = params.get('agendaId') || undefined;
    const type = params.get('notifType') || undefined;
    if (assetId || requestId || agendaId) {
      dispatchNotificationNavigation({ assetId, requestId, agendaId, type });
      params.delete('assetId');
      params.delete('requestId');
      params.delete('agendaId');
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
    const data = (action?.notification?.data || {}) as Record<string, any>;
    dispatchNotificationNavigation({
      assetId: data.assetId || data.asset_id,
      requestId: data.requestId || data.request_id,
      agendaId: data.agendaId || data.agenda_id,
      callRoom: data.callRoom || data.call_room,
      isVoiceOnly: data.isVoiceOnly === 'true' || data.isVoiceOnly === true,
      type: data.type,
      title: action?.notification?.title || data.title,
      body: action?.notification?.body || data.body
    });
  }).catch((err) => console.warn('Aviso listener pushNotificationActionPerformed:', err));

  // 3. Toque en Notificación Local (respaldo offline en Android / iOS)
  LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    console.log('👆 Usuario abrió notificación Local:', action);
    triggerHaptic('light');
    const extra = (action?.notification?.extra || {}) as Record<string, any>;
    dispatchNotificationNavigation({
      assetId: extra.assetId || extra.asset_id,
      requestId: extra.requestId || extra.request_id,
      agendaId: extra.agendaId || extra.agenda_id,
      type: extra.type,
      title: action?.notification?.title,
      body: action?.notification?.body
    });
  }).catch((err) => console.warn('Aviso listener localNotificationActionPerformed:', err));
}

function hashToManagedId(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  const span = LOCAL_MAINT_ID_MAX - LOCAL_MAINT_ID_MIN;
  return LOCAL_MAINT_ID_MIN + (Math.abs(hash) % span);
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

function parseLocalDateAtHour(dateIso: string, hour = 8, minute = 0): Date | null {
  if (!dateIso || typeof dateIso !== 'string') return null;
  const match = dateIso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseAgendaTime(rawTime?: string): { hour: number; minute: number } | null {
  if (!rawTime || typeof rawTime !== 'string') return null;
  const match = rawTime.trim().toUpperCase().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (match[3] === 'PM' && hour < 12) hour += 12;
  if (match[3] === 'AM' && hour === 12) hour = 0;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

/**
 * Respaldo local en Android/iOS para mantenimientos programados y citas de agenda.
 * Programa alarmas reales hacia fechas futuras (7d, 3d, 1d y día 0 a las 8:00 AM)
 * para que funcionen incluso si el celular pierde conexión a internet.
 * Firebase Cloud Messaging sigue siendo el motor principal multi-dispositivo.
 */
export async function syncLocalMaintenanceNotifications(
  assets: Asset[],
  agenda: AgendaEvent[] = []
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  try {
    // Esperar a que termine el flujo de permisos de PushNotifications para no chocar diálogos
    if (permissionFlowPromise) {
      await permissionFlowPromise.catch(() => false);
    }

    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;

    await ensureAndroidAlertChannel();

    // Limpiar solo las alarmas locales de mantenimiento gestionadas por este sincronizador
    const pending = await LocalNotifications.getPending();
    const toCancel = (pending.notifications || [])
      .filter(n => n.id >= LOCAL_MAINT_ID_MIN && n.id <= LOCAL_MAINT_ID_MAX)
      .map(n => ({ id: n.id }));

    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }

    const nowMs = Date.now();
    const candidates: Array<{
      id: number;
      title: string;
      body: string;
      at: Date;
      extra: Record<string, string>;
    }> = [];

    const milestones: Array<{ daysBefore: number; titlePrefix: string; bodyFn: (name: string, dateIso: string) => string }> = [
      {
        daysBefore: 7,
        titlePrefix: '📅 Mantenimiento en 7 días',
        bodyFn: (name, dateIso) => `Alerta preventiva: ${name} tiene mantenimiento programado el ${dateIso}.`
      },
      {
        daysBefore: 3,
        titlePrefix: '🚨 Mantenimiento en 3 días',
        bodyFn: (name, dateIso) => `Faltan 3 días para el mantenimiento programado de ${name} (${dateIso}).`
      },
      {
        daysBefore: 1,
        titlePrefix: '⚠️ Mantenimiento Mañana',
        bodyFn: (name, dateIso) => `Mañana (${dateIso}) corresponde el mantenimiento de ${name}.`
      },
      {
        daysBefore: 0,
        titlePrefix: '🛠️ Mantenimiento Hoy',
        bodyFn: (name, dateIso) => `Hoy (${dateIso}) se debe realizar el mantenimiento de ${name}.`
      }
    ];

    for (const asset of assets) {
      if (!asset?.nextMaintenanceDate || asset.status === 'deleted') continue;
      const dueDate = parseLocalDateAtHour(asset.nextMaintenanceDate, 8, 0);
      if (!dueDate) continue;

      for (const m of milestones) {
        const triggerAt = new Date(dueDate.getTime() - m.daysBefore * 86400000);
        if (triggerAt.getTime() > nowMs + 10000) {
          candidates.push({
            id: hashToManagedId(`asset_${asset.id}_${asset.nextMaintenanceDate}_d${m.daysBefore}`),
            title: `${m.titlePrefix}: ${asset.name}`,
            body: m.bodyFn(asset.name, asset.nextMaintenanceDate),
            at: triggerAt,
            extra: {
              type: 'maintenance',
              assetId: asset.id,
              dueDate: asset.nextMaintenanceDate
            }
          });
        }
      }
    }

    for (const ev of agenda) {
      if (!ev?.date || ev.status === 'completed' || ev.status === 'cancelled') continue;
      const baseMorning = parseLocalDateAtHour(ev.date, 8, 0);
      const agendaExtra = {
        type: 'maintenance',
        agendaId: ev.id,
        requestId: ev.requestId || '',
        date: ev.date
      };
      if (baseMorning) {
        const dayBefore = new Date(baseMorning.getTime() - 86400000);
        if (dayBefore.getTime() > nowMs + 10000) {
          candidates.push({
            id: hashToManagedId(`agenda_${ev.id}_${ev.date}_d1`),
            title: `📅 Cita Mañana: ${ev.title}`,
            body: `Tienes un mantenimiento agendado mañana (${ev.date}${ev.time ? ` a las ${ev.time}` : ''}).`,
            at: dayBefore,
            extra: agendaExtra
          });
        }
        if (baseMorning.getTime() > nowMs + 10000) {
          candidates.push({
            id: hashToManagedId(`agenda_${ev.id}_${ev.date}_d0`),
            title: `🛠️ Cita Hoy: ${ev.title}`,
            body: `Hoy (${ev.date}${ev.time ? ` a las ${ev.time}` : ''}) tienes programado: ${ev.title}.`,
            at: baseMorning,
            extra: agendaExtra
          });
        }
      }

      const parsedTime = parseAgendaTime(ev.time);
      if (parsedTime) {
        const exactTime = parseLocalDateAtHour(ev.date, parsedTime.hour, parsedTime.minute);
        if (exactTime) {
          const oneHourBefore = new Date(exactTime.getTime() - 60 * 60 * 1000);
          if (oneHourBefore.getTime() > nowMs + 10000) {
            candidates.push({
              id: hashToManagedId(`agenda_${ev.id}_${ev.date}_1h`),
              title: `⏰ Cita en 1 hora (${ev.time})`,
              body: `${ev.title} inicia en 1 hora.`,
              at: oneHourBefore,
              extra: agendaExtra
            });
          }
        }
      }
    }

    // Ordenar cronológicamente y limitar a las 40 más próximas para respetar cuotas de AlarmManager
    candidates.sort((a, b) => a.at.getTime() - b.at.getTime());
    const scheduledBatch = candidates.slice(0, 40).map(item => ({
      id: item.id,
      title: item.title,
      body: item.body,
      channelId: MANTECH_ALERT_CHANNEL_ID,
      smallIcon: 'ic_stat_mantech',
      iconColor: '#5d3cfe',
      extra: item.extra,
      schedule: {
        at: item.at,
        allowWhileIdle: true
      }
    }));

    if (scheduledBatch.length > 0) {
      await LocalNotifications.schedule({ notifications: scheduledBatch });
      console.log(`⏰ ${scheduledBatch.length} respaldo(s) local(es) de mantenimiento programados en el dispositivo.`);
    }
  } catch (err) {
    console.warn('Aviso sincronizando respaldos locales de mantenimiento:', err);
  }
}
