// Firebase Messaging Service Worker - MantechPro
// IMPORTANTE: Este archivo debe estar en /public para que el browser lo registre correctamente.

importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.0/firebase-messaging-compat.js');

firebase.initializeApp({
  apiKey: "AIzaSyB_D5hSU2YTOctVoWho64gK-l0MqBgFdtc",
  authDomain: "recordatoriostecnicos.firebaseapp.com",
  projectId: "recordatoriostecnicos",
  storageBucket: "recordatoriostecnicos.firebasestorage.app",
  messagingSenderId: "690946125913",
  appId: "1:690946125913:web:fb7f0d12a4aba192d18148"
});

const messaging = firebase.messaging();

// Manejo de mensajes en segundo plano (app cerrada o minimizada)
// Nota: cuando el payload incluye `notification`, el SDK de FCM ya muestra la notificación automáticamente;
// solo llamamos a `showNotification` manualmente si llega un mensaje solo de datos (data-only) para evitar duplicados.
messaging.onBackgroundMessage((payload) => {
  console.log('[firebase-messaging-sw.js] Notificación en segundo plano recibida:', payload);
  if (payload?.notification) return;

  const data = payload?.data || {};
  self.registration.showNotification(data.title || 'MantechPro', {
    body: data.body || 'Tienes una nueva notificación.',
    icon: data.icon || '/app-icon.png',
    badge: '/app-icon.png',
    data
  });
});

// Abrir la app y dirigir al equipo correspondiente al hacer clic en la notificación web
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification?.data || {};
  const params = new URLSearchParams();
  if (data.assetId) params.set('assetId', data.assetId);
  if (data.requestId) params.set('requestId', data.requestId);
  if (data.agendaId) params.set('agendaId', data.agendaId);
  if (data.type) params.set('notifType', data.type);

  const targetUrl = params.toString() ? `/?${params.toString()}` : '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
