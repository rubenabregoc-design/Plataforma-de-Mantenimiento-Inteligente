import { onSchedule } from "firebase-functions/v2/scheduler";
import { onDocumentCreated, onDocumentUpdated, onDocumentWritten } from "firebase-functions/v2/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { info, warn, error as logError } from "firebase-functions/logger";
import admin from "firebase-admin";
import { format } from "date-fns";
import fetch from "node-fetch";

const app = admin.apps.length === 0 ? admin.initializeApp() : admin.apps[0];
const db = admin.firestore(app);

setGlobalOptions({ maxInstances: 10, region: "us-central1" });

const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const SENDER_EMAIL = process.env.SENDER_EMAIL || 'info@mantech-pro.com';
const SENDER_NAME = 'Mantech Pro Global';
const PANAMA_TZ = 'America/Panama';

// --- UTILIDADES DE FECHA (HORA PANAMÁ, SIN ERRORES DE ZONA HORARIA) ---

function getPanamaNowParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: PANAMA_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    }).formatToParts(date);

    const map = {};
    for (const p of parts) {
        if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hour = map.hour === '24' ? 0 : Number(map.hour || 0);
    return {
        dateIso: `${map.year}-${map.month}-${map.day}`,
        year: Number(map.year),
        month: Number(map.month),
        day: Number(map.day),
        hour,
        minute: Number(map.minute || 0)
    };
}

function normalizeDateIso(rawDate) {
    if (!rawDate || typeof rawDate !== 'string') return null;
    const match = rawDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    return `${match[1]}-${match[2]}-${match[3]}`;
}

function diffCalendarDaysFromPanamaToday(dueDateRaw, panamaTodayIso = getPanamaNowParts().dateIso) {
    const dueIso = normalizeDateIso(dueDateRaw);
    if (!dueIso || !panamaTodayIso) return null;
    const [dy, dm, dd] = dueIso.split('-').map(Number);
    const [ty, tm, td] = panamaTodayIso.split('-').map(Number);
    const dueUtc = Date.UTC(dy, dm - 1, dd);
    const todayUtc = Date.UTC(ty, tm - 1, td);
    if (Number.isNaN(dueUtc) || Number.isNaN(todayUtc)) return null;
    return Math.round((dueUtc - todayUtc) / 86400000);
}

function parseTimeToMinutes(rawTime) {
    if (!rawTime || typeof rawTime !== 'string') return null;
    const str = rawTime.trim().toUpperCase();
    const match = str.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/);
    if (!match) return null;
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const meridiem = match[3];
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return hours * 60 + minutes;
}

function sanitizeDocId(raw) {
    return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
}

// --- MOTOR DE NOTIFICACIONES MULTICANAL (MULTI-DISPOSITIVO ANDROID / iOS / WEB) ---

function extractUserTokens(userData) {
    if (!userData || typeof userData !== 'object') return [];
    const set = new Set();
    if (Array.isArray(userData.pushTokens)) {
        for (const t of userData.pushTokens) {
            if (typeof t === 'string' && t.trim().length > 20) set.add(t.trim());
        }
    }
    for (const key of ['androidPushToken', 'iosPushToken', 'webPushToken', 'pushToken']) {
        const val = userData[key];
        if (typeof val === 'string' && val.trim().length > 20) set.add(val.trim());
    }
    return Array.from(set);
}

async function resolveUserDocs(userId) {
    if (!userId || typeof userId !== 'string') return [];
    const directDoc = await db.collection("users").doc(userId).get();
    if (directDoc.exists) return [directDoc];

    if (userId.includes('@')) {
        const byEmail = await db.collection("users").where("email", "==", userId).get();
        if (!byEmail.empty) return byEmail.docs;
        if (userId === 'admin@mantech.com') {
            const byRole = await db.collection("users").where("role", "==", "admin").get();
            return byRole.docs;
        }
    }
    return [];
}

async function sendFcmToUser(userId, title, body, data = {}, options = {}) {
    try {
        const userDocs = await resolveUserDocs(userId);
        if (userDocs.length === 0) {
            warn(`⚠️ [FCM] Usuario no encontrado para envío push: ${userId}`);
            return { sent: 0, failed: 0 };
        }

        const tokenOwnerMap = new Map();
        for (const uDoc of userDocs) {
            const tokens = extractUserTokens(uDoc.data());
            for (const token of tokens) {
                if (!tokenOwnerMap.has(token)) {
                    tokenOwnerMap.set(token, uDoc);
                }
            }
        }

        const tokens = Array.from(tokenOwnerMap.keys());
        if (tokens.length === 0) {
            info(`ℹ️ [FCM] Usuario ${userId} no tiene tokens push registrados todavía.`);
            return { sent: 0, failed: 0 };
        }

        const stringData = {
            title: String(title || 'MantechPro'),
            body: String(body || '')
        };
        for (const [k, v] of Object.entries(data || {})) {
            if (v !== undefined && v !== null) {
                stringData[k] = String(v);
            }
        }

        const androidNotification = {
            channelId: 'mantech_alerts',
            sound: 'default',
            icon: 'ic_stat_mantech',
            color: '#5d3cfe',
            defaultVibrateTimings: true,
            visibility: 'public',
            priority: 'max'
        };
        if (options?.tag) {
            androidNotification.tag = sanitizeDocId(options.tag).slice(0, 80);
        }

        const response = await admin.messaging().sendEachForMulticast({
            tokens,
            notification: {
                title: String(title || 'MantechPro'),
                body: String(body || '')
            },
            data: stringData,
            android: {
                priority: 'high',
                ttl: 86400 * 1000,
                notification: androidNotification
            },
            apns: {
                headers: {
                    'apns-priority': '10'
                },
                payload: {
                    aps: {
                        alert: {
                            title: String(title || 'MantechPro'),
                            body: String(body || '')
                        },
                        sound: 'default',
                        badge: 1
                    }
                }
            },
            webpush: {
                headers: {
                    Urgency: 'high'
                },
                notification: {
                    title: String(title || 'MantechPro'),
                    body: String(body || ''),
                    icon: '/app-icon.png',
                    badge: '/app-icon.png'
                }
            }
        });

        // Limpiar automáticamente tokens vencidos o desinstalados
        const invalidCodes = new Set([
            'messaging/registration-token-not-registered',
            'messaging/invalid-registration-token',
            'messaging/invalid-argument'
        ]);

        const cleanupPromises = [];
        response.responses.forEach((resp, idx) => {
            if (!resp.success && resp.error) {
                const badToken = tokens[idx];
                const code = resp.error.code || '';
                warn(`⚠️ [FCM] Fallo en token de ${userId} (${code}): ${resp.error.message}`);
                if (invalidCodes.has(code)) {
                    const ownerDoc = tokenOwnerMap.get(badToken);
                    if (ownerDoc) {
                        const ownerData = ownerDoc.data() || {};
                        const patch = {
                            pushTokens: admin.firestore.FieldValue.arrayRemove(badToken)
                        };
                        if (ownerData.pushToken === badToken) patch.pushToken = admin.firestore.FieldValue.delete();
                        if (ownerData.androidPushToken === badToken) patch.androidPushToken = admin.firestore.FieldValue.delete();
                        if (ownerData.iosPushToken === badToken) patch.iosPushToken = admin.firestore.FieldValue.delete();
                        if (ownerData.webPushToken === badToken) patch.webPushToken = admin.firestore.FieldValue.delete();
                        cleanupPromises.push(ownerDoc.ref.update(patch).catch(() => {}));
                    }
                }
            }
        });

        if (cleanupPromises.length > 0) {
            await Promise.allSettled(cleanupPromises);
        }

        info(`📲 [FCM] Push enviado a ${userId}: ${response.successCount} éxito(s), ${response.failureCount} fallo(s) de ${tokens.length} dispositivo(s).`);
        return { sent: response.successCount, failed: response.failureCount };
    } catch (err) {
        logError("💥 Error Push FCM:", err.message);
        return { sent: 0, failed: 1 };
    }
}

async function registrarNotificacion(userId, title, body, type, metadata = {}, docId = null) {
    try {
        const payload = {
            userId,
            title,
            body,
            type: type || 'system', // 'maintenance' | 'system' | 'billing' | 'chat' | 'sos'
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            read: false,
            metadata,
            pushSent: true
        };
        if (docId) {
            await db.collection("notifications").doc(sanitizeDocId(docId)).set(payload, { merge: true });
        } else {
            await db.collection("notifications").add(payload);
        }
    } catch (err) {
        logError("💥 Error registrando notificación en base de datos:", err.message);
    }
}

async function enviarPush(userId, title, body, data = {}, docId = null) {
    if (!userId) return;
    await sendFcmToUser(userId, title, body, data);
    await registrarNotificacion(userId, title, body, data.type || 'system', data, docId);
}

/**
 * Envío atómico con deduplicación: garantiza que cada alerta programada
 * (activo + fecha + hito + usuario) se entregue exactamente una vez.
 */
async function enviarPushConDeduplicacion(dedupId, userId, title, body, data = {}) {
    if (!userId || !dedupId) return false;
    const safeId = sanitizeDocId(dedupId);
    const notifRef = db.collection("notifications").doc(safeId);

    try {
        await notifRef.create({
            userId,
            title,
            body,
            type: data.type || 'maintenance',
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            read: false,
            metadata: data,
            pushSent: true
        });
    } catch (err) {
        if (err?.code === 6 || String(err?.message || '').includes('ALREADY_EXISTS')) {
            return false;
        }
        logError(`💥 Error creando notificación deduplicada ${safeId}:`, err.message);
        return false;
    }

    await sendFcmToUser(userId, title, body, data, { tag: safeId });
    return true;
}

async function getMaintenanceRecipients(clientId, asset = {}, options = {}) {
    const { includeDriver = true, excludeUserId = null } = options;
    const recipients = new Set();
    if (clientId) recipients.add(clientId);
    if (includeDriver && asset?.assignedDriverId) recipients.add(asset.assignedDriverId);
    if (asset?.assignedTechId) recipients.add(asset.assignedTechId);

    if (clientId) {
        try {
            const membersSnap = await db.collection("users").where("companyId", "==", clientId).get();
            const isVehicle = asset?.type === 'car' || asset?.type === 'moto';
            membersSnap.forEach(docSnap => {
                const u = docSnap.data() || {};
                const subRole = u.subRole || null;
                if (subRole === 'fleet_coordinator' && isVehicle) {
                    recipients.add(docSnap.id);
                } else if (subRole === 'building_coordinator' && !isVehicle) {
                    recipients.add(docSnap.id);
                } else if (!subRole && u.role === 'client') {
                    recipients.add(docSnap.id);
                }
            });
        } catch (err) {
            warn(`⚠️ No se pudieron consultar miembros corporativos de ${clientId}:`, err.message);
        }
    }

    if (excludeUserId) recipients.delete(excludeUserId);
    return Array.from(recipients);
}

function buildMaintenanceAlert(assetName, dueDateIso, diasRestantes, allowAnyWithinWindow = false) {
    const label = assetName || 'tu activo';
    if (diasRestantes === 7) {
        return {
            milestone: 'd7',
            title: `📅 Mantenimiento en 7 días: ${label}`,
            body: `Alerta preventiva: ${label} tiene mantenimiento programado para el ${dueDateIso} (en 1 semana).`,
            sendEmail: false
        };
    }
    if (diasRestantes === 3) {
        return {
            milestone: 'd3',
            title: `🚨 Protocolo Próximo (3 días): ${label}`,
            body: `Faltan 3 días para el mantenimiento programado de ${label} (${dueDateIso}).`,
            sendEmail: true
        };
    }
    if (diasRestantes === 1) {
        return {
            milestone: 'd1',
            title: `⚠️ Mantenimiento Mañana: ${label}`,
            body: `Mañana (${dueDateIso}) corresponde el mantenimiento programado de ${label}.`,
            sendEmail: false
        };
    }
    if (diasRestantes === 0) {
        return {
            milestone: 'd0',
            title: `🛠️ Mantenimiento Hoy: ${label}`,
            body: `Hoy (${dueDateIso}) corresponde ejecutar el mantenimiento programado de ${label}.`,
            sendEmail: true
        };
    }
    if (diasRestantes === -1 || diasRestantes === -3 || diasRestantes === -7) {
        return {
            milestone: `overdue_${Math.abs(diasRestantes)}`,
            title: `🔴 Mantenimiento Vencido: ${label}`,
            body: `El mantenimiento programado de ${label} (${dueDateIso}) lleva ${Math.abs(diasRestantes)} día(s) vencido.`,
            sendEmail: false
        };
    }
    if (allowAnyWithinWindow && diasRestantes > 1 && diasRestantes < 7) {
        return {
            milestone: `d${diasRestantes}`,
            title: `⚠️ Mantenimiento Programado (${diasRestantes} días): ${label}`,
            body: `Faltan ${diasRestantes} días para el mantenimiento programado de ${label} (${dueDateIso}).`,
            sendEmail: false
        };
    }
    if (allowAnyWithinWindow && diasRestantes < 0 && diasRestantes >= -30) {
        return {
            milestone: `overdue_${Math.abs(diasRestantes)}`,
            title: `🔴 Mantenimiento Vencido: ${label}`,
            body: `El mantenimiento de ${label} (${dueDateIso}) se encuentra vencido hace ${Math.abs(diasRestantes)} día(s).`,
            sendEmail: false
        };
    }
    return null;
}

async function processMaintenanceAlertForItem({ itemKey = '', assetId = '', assetName, clientId, dueDate, asset = {}, allowAnyWithinWindow = false, extraData = {} }) {
    const dueIso = normalizeDateIso(dueDate);
    if (!dueIso || !clientId) return 0;

    const diasRestantes = diffCalendarDaysFromPanamaToday(dueIso);
    if (diasRestantes === null) return 0;

    const alertInfo = buildMaintenanceAlert(assetName, dueIso, diasRestantes, allowAnyWithinWindow);
    if (!alertInfo) return 0;

    const recipients = await getMaintenanceRecipients(clientId, asset);
    const dedupKey = itemKey || assetId || 'item';
    let sentCount = 0;

    for (const targetUid of recipients) {
        const dedupId = `fcm_maint_${dedupKey}_${dueIso}_${alertInfo.milestone}_${targetUid}`;
        const wasSent = await enviarPushConDeduplicacion(
            dedupId,
            targetUid,
            alertInfo.title,
            alertInfo.body,
            {
                type: 'maintenance',
                assetId: assetId || '',
                dueDate: dueIso,
                daysLeft: String(diasRestantes),
                ...extraData
            }
        );

        if (wasSent) {
            sentCount++;
            if (alertInfo.sendEmail && targetUid === clientId) {
                try {
                    const clientDoc = await db.collection("users").doc(clientId).get();
                    const clientEmail = clientDoc.data()?.email;
                    if (clientEmail) {
                        await enviarEmailBrevo(
                            clientEmail,
                            `${alertInfo.title}`,
                            `<h3>Recordatorio Preventivo MantechPro</h3><p>Tu activo <b>${assetName}</b> tiene mantenimiento programado para la fecha <b>${dueIso}</b>.</p><p>${alertInfo.body}</p><p>Ingresa a MantechPro para gestionar o agendar a tu técnico certificado.</p>`
                        );
                    }
                } catch (e) {
                    logError("Error en email preventivo:", e.message);
                }
            }
        }
    }

    return sentCount;
}

async function enviarEmailBrevo(to, subject, html) {
    if (!BREVO_API_KEY || !to) return;
    try {
        const response = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
                'accept': 'application/json',
                'api-key': BREVO_API_KEY,
                'content-type': 'application/json'
            },
            body: JSON.stringify({
                sender: { name: SENDER_NAME, email: SENDER_EMAIL },
                to: [{ email: to }],
                subject: subject,
                htmlContent: html
            })
        });

        if (!response.ok) {
            const errText = await response.text();
            logError("❌ [BREVO API ERROR]:", errText);
        } else {
            info(`📧 [CORREO BREVO] Entregado a: ${to}`);
        }
    } catch (err) {
        logError("💥 Error en llamada a Brevo API:", err.message);
    }
}

// --- TRIGGERS INTELIGENTES DE TODA LA PLATAFORMA ---

// 1. Inicialización automática de usuario
export const onUserCreated = onDocumentCreated("users/{userId}", async (event) => {
    const userId = event.params.userId;
    const data = event.data?.data();
    if (!data) return;

    if (!data.subscription) {
        await db.collection("users").doc(userId).update({
            subscription: {
                planId: data.role === 'tech' ? 'plan-basic' : 'plan-free',
                status: 'active',
                startDate: admin.firestore.FieldValue.serverTimestamp(),
                nextBillingDate: format(addDays(new Date(), 30), 'yyyy-MM-dd')
            }
        });
        info(`✅ Suscripción inicial configurada para: ${userId}`);
    }
});

// 1b. Actualizaciones de usuario: Suscripción aprobada e Identidad Mantech ID verificada
export const onUserUpdated = onDocumentUpdated("users/{userId}", async (event) => {
    const userId = event.params.userId;
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    // A) Aprobación / cambio de plan activo
    const prevSub = before.subscription || {};
    const nextSub = after.subscription || {};
    const basePlanId = after.role === 'tech' ? 'plan-basic' : 'plan-free';
    const planJustActivated =
        nextSub.status === 'active' &&
        nextSub.planId &&
        nextSub.planId !== basePlanId &&
        (prevSub.status !== 'active' || prevSub.planId !== nextSub.planId);

    if (planJustActivated) {
        const planLabel = String(nextSub.planId).replace('plan-', '').toUpperCase();
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_1`, 
            userId,
            `🎉 Plan ${planLabel} Activado`,
            `Tu suscripción MantechPro ${planLabel} ha sido aprobada y todos tus beneficios ya están disponibles.`,
            { type: 'billing' }
        );
    }

    // B) Verificación Mantech ID completada
    if (!before.mantechId?.aiVerified && after.mantechId?.aiVerified === true) {
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_2`, 
            userId,
            `✅ Identidad Mantech ID Verificada`,
            `Tu identidad ha sido validada correctamente. Ya cuentas con sello verificado en MantechPro.`,
            { type: 'system' }
        );
    }
});

// 1c. Cambios de verificación de técnico (`technicians.isVerified`)
export const onTechnicianUpdated = onDocumentUpdated("technicians/{techId}", async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after || !after.userId) return;

    if (before.isVerified !== after.isVerified) {
        const isVerified = after.isVerified === true;
        await enviarPushConDeduplicacion(
            `fcm_tech_verify_${event.id}`,
            after.userId,
            isVerified ? "✅ Perfil Verificado" : "⚠️ Verificación Suspendida",
            isVerified
                ? "¡Felicidades! Tu cuenta ha sido validada por el Centro de Control. Ya puedes recibir contratos de alta ingeniería."
                : "Tu verificación ha sido removida por auditoría administrativa. Contacta a soporte.",
            { type: 'system', techId: event.params.techId }
        );
    }
});

// 2a. Nueva solicitud de servicio o Subasta Abierta
export const onRequestCreated = onDocumentCreated("requests/{requestId}", async (event) => {
    const req = event.data?.data();
    if (!req) return;
    const requestId = event.params.requestId;
    const assetName = req.assetName || 'equipo';
    const clientName = req.clientName || 'Un cliente';

    // A) Solicitud directa a un técnico específico
    if (req.techUserId && req.status === 'pending') {
        const dateHint = req.scheduledDate ? ` para el ${req.scheduledDate}${req.scheduledTime ? ` (${req.scheduledTime})` : ''}` : '';
        await enviarPushConDeduplicacion(
            `fcm_req_new_${event.id}_${req.techUserId}`,
            req.techUserId,
            `📩 Nueva Solicitud: ${assetName}`,
            `${clientName} solicita cotización para ${assetName}${dateHint}.`,
            { type: 'request', requestId, assetId: req.assetId || '' }
        );
        return;
    }

    // B) Subasta Abierta (`open_bidding`) -> filtrar por categoría directamente en Firestore
    if (req.status === 'open_bidding' || req.isPublic === true) {
        try {
            let assetType = '';
            if (req.assetId) {
                const assetSnap = await db.collection("assets").doc(req.assetId).get();
                assetType = assetSnap.data()?.type || '';
            }

            const typeToCategories = {
                car: ['mecanico', 'electricista'],
                moto: ['mecanico'],
                ac: ['tecnico_ac', 'refrigeracion'],
                plumbing: ['plomero'],
                electrical: ['electricista'],
                generator: ['plantas_electricas', 'electricista', 'mecanico'],
                computer: ['informatico'],
                solar_panels: ['especialista_solar', 'electricista'],
                elevator: ['ascensores'],
                fire_system: ['contra_incendio'],
                pool: ['piscinas'],
                garden: ['jardineria'],
                security_system: ['domotica', 'electricista', 'informatico']
            };
            const preferredCats = (typeToCategories[assetType] || []).slice(0, 10);

            const targetUids = new Set();
            if (preferredCats.length > 0) {
                const matchedSnap = await db.collection("technicians")
                    .where("category", "in", preferredCats)
                    .limit(100)
                    .get();
                matchedSnap.forEach(docSnap => {
                    const t = docSnap.data() || {};
                    if (t.userId && t.userId !== req.clientId) targetUids.add(t.userId);
                });
            }

            if (targetUids.size === 0) {
                const fallbackSnap = await db.collection("technicians").limit(100).get();
                fallbackSnap.forEach(docSnap => {
                    const t = docSnap.data() || {};
                    if (t.userId && t.userId !== req.clientId) targetUids.add(t.userId);
                });
            }

            const targets = Array.from(targetUids).slice(0, 50);
            for (const techUid of targets) {
                await enviarPushConDeduplicacion(
                    `fcm_bid_open_${requestId}_${techUid}`,
                    techUid,
                    `📢 Nueva Subasta Abierta: ${assetName}`,
                    `${clientName} publicó un requerimiento para ${assetName}. Envía tu propuesta ahora.`,
                    { type: 'bidding', requestId, assetId: req.assetId || '' }
                );
            }
        } catch (err) {
            logError("💥 Error notificando subasta abierta:", err.message);
        }
    }
});

// 2b. Ciclo de vida completo de solicitudes (`requests`: cotizada, aceptada, en camino, completada, cancelada, rechazada, disputa, ofertas, imprevistos, ajustes)
export const onJobCompleted = onDocumentUpdated("requests/{requestId}", async (event) => {
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    if (!before || !after) return;

    const requestId = event.params.requestId;
    const assetName = after.assetName || 'equipo';
    const assetId = after.assetId || '';

    // 1. Cotización enviada por técnico (`quoted`) -> avisar al cliente
    if (before.status !== 'quoted' && after.status === 'quoted' && after.clientId) {
        const priceTxt = after.price ? ` de B/. ${Number(after.price).toFixed(2)}` : '';
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_3`, 
            after.clientId,
            `💰 Nueva Cotización: ${assetName}`,
            `${after.techName || 'Un especialista'} envió una propuesta${priceTxt} para ${assetName}.`,
            { type: 'quote', requestId, assetId }
        );
    }

    // 2. Pago verificado / Agendado (`accepted`) -> avisar al técnico + email
    if (before.status !== 'accepted' && after.status === 'accepted' && after.techUserId) {
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_4`, 
            after.techUserId,
            "✅ Pago Verificado",
            `El pago para ${assetName} ha sido verificado. Puedes iniciar el servicio según la agenda.`,
            { type: 'request', requestId, assetId }
        );
        try {
            const techDoc = await db.collection("users").doc(after.techUserId).get();
            const techEmail = techDoc.data()?.email;
            if (techEmail) {
                await enviarEmailBrevo(
                    techEmail,
                    `✅ Orden Agendada: ${assetName}`,
                    `<h3>Servicio Confirmado</h3><p>El cliente ha verificado el pago para el servicio de <b>${assetName}</b>.</p><p><b>Monto acordado:</b> $${Number(after.price || 0).toFixed(2)}</p><p>Puedes gestionar el servicio directamente desde tu panel de MantechPro.</p>`
                );
            }
        } catch (e) { logError("Error enviando email al técnico:", e.message); }
    }

    // 3. Técnico en camino / servicio en ejecución (`executing`) -> avisar al cliente
    if (before.status !== 'executing' && after.status === 'executing' && after.clientId) {
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_5`, 
            after.clientId,
            `🚗 Técnico en Camino: ${assetName}`,
            `${after.techName || 'Tu especialista'} ya está en ruta / ejecutando el mantenimiento de ${assetName}.`,
            { type: 'request', requestId, assetId }
        );
    }

    // 4. Orden cancelada (`cancelled`) -> avisar a ambas partes
    if (before.status !== 'cancelled' && after.status === 'cancelled') {
        const bodyTxt = after.arbitrationResult === 'refunded'
            ? `Arbitraje resuelto: reembolso aprobado para el servicio de ${assetName}.`
            : `La orden de servicio para ${assetName} ha sido cancelada.`;
        if (after.techUserId) {
            await enviarPushConDeduplicacion(`fcm_evt_${event.id}_6`, after.techUserId, `❌ Orden Cancelada: ${assetName}`, bodyTxt, { type: 'request', requestId, assetId });
        }
        if (after.clientId && after.arbitrationResult === 'refunded') {
            await enviarPushConDeduplicacion(`fcm_evt_${event.id}_7`, after.clientId, `💳 Reembolso Aprobado: ${assetName}`, bodyTxt, { type: 'billing', requestId, assetId });
        }
    }

    // 5. Cotización rechazada (`rejected`) -> avisar al técnico
    if (before.status !== 'rejected' && after.status === 'rejected' && after.techUserId) {
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_8`, 
            after.techUserId,
            `🚫 Cotización Rechazada: ${assetName}`,
            `El cliente rechazó el presupuesto para ${assetName}${after.rejectionReason ? `. Motivo: ${after.rejectionReason}` : ''}.`,
            { type: 'request', requestId, assetId }
        );
    }

    // 6. Orden en disputa (`disputed`) -> avisar al técnico
    if (before.status !== 'disputed' && after.status === 'disputed' && after.techUserId) {
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_9`, 
            after.techUserId,
            `⚠️ Revisión Administrativa: ${assetName}`,
            `${after.issueDescription || 'Se reportó una incidencia en esta orden. El Centro de Control revisará el caso.'}`,
            { type: 'request', requestId, assetId }
        );
    }

    // 7. Nueva oferta en Subasta Abierta (`bids` creció) -> avisar al cliente
    const prevBidsLen = Array.isArray(before.bids) ? before.bids.length : 0;
    const nextBidsLen = Array.isArray(after.bids) ? after.bids.length : 0;
    if (nextBidsLen > prevBidsLen && after.clientId) {
        const latestBid = after.bids[nextBidsLen - 1] || {};
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_10`, 
            after.clientId,
            `🏷️ Nueva Oferta Recibida: ${assetName}`,
            `${latestBid.techName || 'Un técnico'} ofertó B/. ${Number(latestBid.price || 0).toFixed(2)} para ${assetName}.`,
            { type: 'quote', requestId, assetId }
        );
    }

    // 8. Respuesta del cliente a imprevisto o ajuste de precio -> avisar al técnico
    if (before.unforeseenProposal?.status !== after.unforeseenProposal?.status && after.unforeseenProposal?.status && after.techUserId) {
        const accepted = after.unforeseenProposal.status === 'accepted';
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_11`, 
            after.techUserId,
            accepted ? `✅ Imprevisto Aprobado: ${assetName}` : `❌ Imprevisto Rechazado: ${assetName}`,
            accepted
                ? `El cliente aprobó el costo adicional de B/. ${Number(after.unforeseenProposal.extraCost || 0).toFixed(2)}.`
                : `El cliente rechazó la propuesta de costo adicional para ${assetName}.`,
            { type: 'request', requestId, assetId }
        );
    }

    if (before.priceAdjustment?.status !== after.priceAdjustment?.status && after.priceAdjustment?.status && after.techUserId) {
        const accepted = after.priceAdjustment.status === 'accepted';
        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_12`, 
            after.techUserId,
            accepted ? `✅ Ajuste de Precio Aceptado` : `❌ Ajuste de Precio Rechazado`,
            accepted
                ? `El cliente aceptó el nuevo presupuesto de B/. ${Number(after.priceAdjustment.newPrice || 0).toFixed(2)} para ${assetName}.`
                : `El cliente rechazó el ajuste de precio propuesto para ${assetName}.`,
            { type: 'request', requestId, assetId }
        );
    }

    // 9. Calificación recibida y Garantía activada (`rating` o `warrantyClaim`)
    const justRated = (before.rating == null && after.rating != null) || (before.status !== 'rated' && after.status === 'rated');
    if (justRated && after.techUserId) {
        const ratingNum = Number(after.rating || 5);
        await enviarPushConDeduplicacion(
            `fcm_rated_${requestId}_${after.techUserId}`,
            after.techUserId,
            `⭐ Nueva Calificación (${ratingNum}/5)`,
            `El cliente firmó conformidad para ${assetName} y activó la garantía de 30 días. Los fondos de tu servicio se están acreditando a tu billetera.`,
            { type: 'system', requestId, assetId }
        );
    }

    const prevWarrantyActive = before.warrantyClaim?.active === true;
    const nextWarrantyActive = after.warrantyClaim?.active === true;
    if (!prevWarrantyActive && nextWarrantyActive) {
        const reason = after.warrantyClaim?.reason || 'Falla reportada';
        if (after.techUserId) {
            await enviarPushConDeduplicacion(
                `fcm_warranty_claim_${requestId}_${after.warrantyClaim?.claimedAt || event.id}_${after.techUserId}`,
                after.techUserId,
                "🛡️ ORDEN DE GARANTÍA: RETRABAJO SIN COSTO",
                `El cliente ${after.clientName || 'Cliente'} activó la Garantía Mantech Protection en "${assetName}". Falla reportada: "${reason}". Debes coordinar visita de revisión correctiva sin costo de mano de obra (SLA 24h).`,
                { type: 'system', requestId, assetId }
            );
        }
    }

    const prevWarrantyStatus = before.warrantyClaim?.status;
    const nextWarrantyStatus = after.warrantyClaim?.status;
    if (prevWarrantyStatus !== nextWarrantyStatus && (nextWarrantyStatus === 'in_rework' || nextWarrantyStatus === 'resolved') && after.clientId) {
        await enviarPushConDeduplicacion(
            `fcm_warranty_status_${requestId}_${nextWarrantyStatus}_${after.clientId}`,
            after.clientId,
            nextWarrantyStatus === 'in_rework' ? "🛠️ Técnico en Camino por Garantía" : "✅ Garantía Posservicio Concluida",
            nextWarrantyStatus === 'in_rework'
                ? `El especialista ${after.techName || 'Especialista'} confirmó la orden de retrabajo sin costo para ${assetName} y coordinará la atención.`
                : `El especialista ${after.techName || 'Especialista'} certificó la resolución del retrabajo por garantía en ${assetName}.`,
            { type: 'system', requestId, assetId }
        );
    }

    // 9a. Trabajo concluido por el técnico (`completed`) -> email + push cliente para firma + liberar cola FIFO
    if (before.status !== 'completed' && after.status === 'completed') {
        const { techId, clientId } = after;

        await enviarPushConDeduplicacion(`fcm_evt_${event.id}_13`, 
            clientId,
            `🛠️ Servicio Finalizado: ${assetName}`,
            `El técnico ${after.techName || 'Especialista MantechPro'} completó el mantenimiento de ${assetName}. Firma de conformidad para activar tu garantía de 30 días.`,
            { type: 'maintenance', requestId, assetId }
        );

        try {
            const clientDoc = await db.collection("users").doc(clientId).get();
            const clientEmail = clientDoc.data()?.email;
            if (clientEmail) {
                await enviarEmailBrevo(
                    clientEmail,
                    `🛠️ Servicio Finalizado: ${assetName}`,
                    `<h3>Mantenimiento Completado con Éxito</h3><p>El técnico <b>${after.techName || 'Especialista MantechPro'}</b> ha finalizado el trabajo para el equipo <b>${assetName}</b>.</p><p>Ingresa a MantechPro para firmar conformidad, activar tu garantía de 30 días y liberar el pago en custodia.</p>`
                );
            }
        } catch (e) { logError("Error enviando email al cliente:", e.message); }

        if (techId) {
            const waitlistSnap = await db.collection("requests")
                .where("techId", "==", techId)
                .where("status", "==", "on_hold")
                .orderBy("waitlistEntryAt", "asc")
                .limit(1)
                .get();

            if (!waitlistSnap.empty) {
                const nextReq = waitlistSnap.docs[0];
                const nextData = nextReq.data();

                await nextReq.ref.update({
                    status: 'pending',
                    notifiedAt: admin.firestore.FieldValue.serverTimestamp()
                });

                await enviarPushConDeduplicacion(`fcm_evt_${event.id}_14`, 
                    nextData.clientId,
                    "🚛 ¡CUPO LIBERADO!",
                    `El técnico ${after.techName} ya está disponible. Su solicitud para ${nextData.assetName} ha subido al primer lugar.`,
                    { type: 'request', requestId: nextReq.id, assetId: nextData.assetId || '' }
                );
            }
        }
    }

    // 9b. Liquidación atómica e idempotente de Escrow -> Billetera del técnico (solo tras firma del cliente o arbitraje admin; nunca acredita dos veces)
    const readyForSettlement =
        after.status === 'rated' ||
        (after.status === 'completed' && (Boolean(after.clientSignature) || after.arbitrationResult === 'released'));

    if (readyForSettlement && !after.walletCredited && after.techId) {
        const { techId, price, techUserId } = after;
        const reqRef = db.collection("requests").doc(requestId);
        const techRef = db.collection("technicians").doc(techId);

        try {
            const settledEarnings = await db.runTransaction(async (tx) => {
                const freshReqSnap = await tx.get(reqRef);
                if (!freshReqSnap.exists) return null;
                const freshReq = freshReqSnap.data() || {};
                if (freshReq.walletCredited === true) return null;

                const techSnap = await tx.get(techRef);
                const techPlan = techSnap.exists ? (techSnap.data()?.plan || 'basic') : 'basic';
                const commissionRate = techPlan === 'enterprise' ? 0.10 : (techPlan === 'pro' ? 0.15 : 0.20);
                const numericPrice = Number(freshReq.price ?? price) || 0;
                const commission = numericPrice * commissionRate;
                const earnings = Math.max(0, numericPrice - commission);

                tx.update(reqRef, {
                    walletCredited: true,
                    escrowStatus: 'released',
                    commission,
                    technicianEarnings: earnings,
                    settledAt: admin.firestore.FieldValue.serverTimestamp()
                });

                if (techSnap.exists) {
                    tx.update(techRef, {
                        "wallet.balance": admin.firestore.FieldValue.increment(earnings),
                        "wallet.transactions": admin.firestore.FieldValue.arrayUnion({
                            id: `tx-${requestId.slice(-6)}-${Date.now()}`,
                            amount: earnings,
                            type: 'credit',
                            description: `Servicio completado: ${assetName} (Comisión ${Math.round(commissionRate * 100)}%)`,
                            timestamp: new Date().toISOString(),
                            status: 'completed'
                        })
                    });
                }

                return earnings;
            });

            if (settledEarnings !== null && techUserId) {
                await enviarPushConDeduplicacion(`fcm_evt_${event.id}_15`, 
                    techUserId,
                    "💰 Fondos Liberados",
                    `Se han acreditado $${settledEarnings.toFixed(2)} a tu billetera por ${assetName}.`,
                    { type: 'billing', requestId, assetId }
                );
            }
        } catch (err) {
            logError("💥 Error en liquidación atómica:", err.message);
        }
    }
});

// 3. Notificación de Mensajes de Chat, Llamadas Entrantes y Despacho de Flota
export const onNewMessage = onDocumentCreated("messages/{messageId}", async (event) => {
    const msg = event.data?.data();
    if (!msg) return;
    const messageId = event.params.messageId;

    // A) Chat de Despacho de Flota (`fleet_dispatch`)
    if (msg.channel === 'fleet_dispatch') {
        if (!msg.senderId || msg.senderId === 'dispatch-bot') return;
        // Las alertas SOS desde DriverDashboard ya disparan push prioritario desde assets.emergencyAlert;
        // aquí cubrimos mensajes normales, ubicaciones, solicitudes de camión y SOS enviados directo en el chat
        if (msg.type === 'sos' && String(msg.text || '').includes('[ALERTA SOS - PRIORIDAD MÁXIMA]')) return;

        try {
            const senderDoc = await db.collection("users").doc(msg.senderId).get();
            const senderData = senderDoc.data() || {};
            const companyOwnerId = senderData.companyId || msg.senderId;

            const recipients = new Set();
            if (companyOwnerId && companyOwnerId !== msg.senderId) recipients.add(companyOwnerId);

            const membersSnap = await db.collection("users").where("companyId", "==", companyOwnerId).get();
            membersSnap.forEach(d => {
                if (d.id !== msg.senderId) recipients.add(d.id);
            });

            const title = msg.type === 'sos'
                ? `🚨 SOS Despacho: ${msg.senderName || 'Conductor'}`
                : msg.type === 'location'
                    ? `📍 Ubicación de Flota: ${msg.senderName || 'Conductor'}`
                    : `🚛 Despacho Flota — ${msg.senderName || 'Equipo'}`;

            for (const uid of recipients) {
                await enviarPushConDeduplicacion(
                    `fcm_fleet_msg_${messageId}_${uid}`,
                    uid,
                    title,
                    String(msg.text || 'Nuevo mensaje en Despacho de Flota').slice(0, 220),
                    { type: 'fleet_chat' }
                );
            }
        } catch (err) {
            logError("💥 Error en notificación fleet_dispatch:", err.message);
        }
        return;
    }

    // B) Chat directo de una Orden de Servicio (`requestId`) + Llamadas/Videollamadas
    const { requestId, sender, text, callRoom, isVoiceOnly } = msg;
    if (!requestId || sender === 'system') return;

    try {
        const reqDoc = await db.collection("requests").doc(requestId).get();
        if (!reqDoc.exists) return;
        const req = reqDoc.data();

        const targetUserId = sender === 'client' ? req.techUserId : req.clientId;
        const senderName = sender === 'client' ? req.clientName : req.techName;
        if (!targetUserId) return;

        if (callRoom) {
            const callTitle = isVoiceOnly
                ? `📞 Llamada entrante de ${senderName || 'MantechPro'}`
                : `📹 Videollamada entrante de ${senderName || 'MantechPro'}`;
            await enviarPushConDeduplicacion(
                `fcm_call_${messageId}_${targetUserId}`,
                targetUserId,
                callTitle,
                `Toca para abrir MantechPro y unirte a la llamada sobre ${req.assetName || 'tu orden'}.`,
                {
                    type: 'call',
                    requestId,
                    callRoom: String(callRoom),
                    isVoiceOnly: String(Boolean(isVoiceOnly)),
                    assetId: req.assetId || ''
                }
            );
            return;
        }

        await enviarPushConDeduplicacion(
            `fcm_chat_${messageId}_${targetUserId}`,
            targetUserId,
            `💬 Nuevo mensaje de ${senderName || 'MantechPro'}`,
            text || 'Tienes un nuevo mensaje.',
            { type: 'chat', requestId, assetId: req.assetId || '' }
        );
    } catch (err) {
        logError("💥 Error en notificación de chat:", err.message);
    }
});

// 4. Puente Universal: Cualquier documento nuevo en `notifications` dispara Push FCM automático
export const onNotificationCreated = onDocumentCreated("notifications/{notifId}", async (event) => {
    const snap = event.data;
    if (!snap) return;
    const data = snap.data();
    if (!data || data.pushSent === true || data.skipPush === true) return;
    if (!data.userId || !data.title) return;

    try {
        await sendFcmToUser(data.userId, data.title, data.body || '', {
            type: data.type || 'system',
            notifId: event.params.notifId,
            ...(data.metadata && typeof data.metadata === 'object' ? data.metadata : {})
        });
        await snap.ref.update({
            pushSent: true,
            pushSentAt: admin.firestore.FieldValue.serverTimestamp()
        });
    } catch (err) {
        logError("💥 Error en onNotificationCreated:", err.message);
    }
});

// 5. Monitor Integral de Activos (`assets`): Mantenimientos Programados + Alerta SOS + Inspección Pre-Viaje con Fallas
export const onAssetMaintenanceSaved = onDocumentWritten("assets/{assetId}", async (event) => {
    const assetId = event.params.assetId;
    const afterSnap = event.data?.after;
    const after = afterSnap && afterSnap.exists ? afterSnap.data() : null;

    // Si el equipo fue eliminado física o lógicamente, limpiar sus recordatorios para evitar alertas fantasma
    if (!after || after.status === 'deleted') {
        try {
            await db.collection("reminders").doc(`rem_${assetId}`).delete().catch(() => {});
            const linkedRems = await db.collection("reminders").where("assetId", "==", assetId).get();
            if (!linkedRems.empty) {
                await Promise.allSettled(linkedRems.docs.map(d => d.ref.delete()));
            }
        } catch (cleanErr) {
            warn(`⚠️ Error limpiando reminders de equipo eliminado ${assetId}:`, cleanErr.message);
        }
        return;
    }

    if (!after.clientId) return;

    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const assetName = after.name || 'Activo';

    // A) ALERTA SOS / BOTÓN DE PÁNICO EN UNIDAD
    const prevSosTs = before?.emergencyAlert?.timestamp || null;
    const nextSosTs = after.emergencyAlert?.timestamp || null;
    if (after.emergencyAlert?.active === true && nextSosTs && nextSosTs !== prevSosTs) {
        const reporter = after.emergencyAlert.reportedBy || 'Conductor';
        const reason = after.emergencyAlert.reason || 'Emergencia en ruta';
        const coords = after.emergencyAlert.coordinates || 'GPS activo';

        const recipients = await getMaintenanceRecipients(after.clientId, after, { includeDriver: false });
        recipients.push('admin@mantech.com');
        const uniqueRecipients = Array.from(new Set(recipients));

        for (const uid of uniqueRecipients) {
            await enviarPushConDeduplicacion(
                `fcm_sos_${assetId}_${nextSosTs}_${uid}`,
                uid,
                `🚨 ALERTA SOS: ${assetName}`,
                `${reporter} activó emergencia en ${assetName}${after.licensePlate ? ` (${after.licensePlate})` : ''}: "${reason}". Ubicación: ${coords}.`,
                { type: 'sos', assetId }
            );
        }
    }

    // B) INSPECCIÓN PRE-VIAJE CON FALLA DETECTADA
    const prevPreTripLen = Array.isArray(before?.preTripInspections) ? before.preTripInspections.length : 0;
    const nextPreTripLen = Array.isArray(after.preTripInspections) ? after.preTripInspections.length : 0;
    if (nextPreTripLen > prevPreTripLen) {
        const latestInsp = after.preTripInspections[nextPreTripLen - 1] || {};
        const failedItems = Array.isArray(latestInsp.items)
            ? latestInsp.items.filter(it => it?.status === 'fail').map(it => it.label)
            : [];

        if (latestInsp.result === 'warning' || failedItems.length > 0) {
            const failSummary = failedItems.length > 0 ? failedItems.join(', ') : 'Puntos de seguridad observados';
            const recipients = await getMaintenanceRecipients(after.clientId, after, { includeDriver: false });
            for (const uid of recipients) {
                await enviarPushConDeduplicacion(
                    `fcm_pretrip_${assetId}_${latestInsp.date || nextPreTripLen}_${uid}`,
                    uid,
                    `⚠️ Falla Pre-Viaje: ${assetName}`,
                    `Inspección detectó fallas en ${assetName}: ${failSummary}.${latestInsp.observations ? ` Nota: ${latestInsp.observations}` : ''}`,
                    { type: 'maintenance', assetId }
                );
            }
        }
    }

    // C) MANTENIMIENTO PROGRAMADO (`nextMaintenanceDate`)
    if (!after.nextMaintenanceDate) return;
    const prevDate = normalizeDateIso(before?.nextMaintenanceDate);
    const nextDate = normalizeDateIso(after.nextMaintenanceDate);
    if (!nextDate) return;
    if (before && prevDate === nextDate) return;

    try {
        const diasRestantes = diffCalendarDaysFromPanamaToday(nextDate);
        const dueDateObj = new Date(`${nextDate}T09:00:00Z`);
        const alertDateIso = !Number.isNaN(dueDateObj.getTime())
            ? new Date(dueDateObj.getTime() - 7 * 86400000).toISOString().split('T')[0]
            : nextDate;

        await db.collection("reminders").doc(`rem_${assetId}`).set({
            id: `rem_${assetId}`,
            assetId,
            clientId: after.clientId,
            title: `Mantenimiento Preventivo: ${assetName}`,
            description: `Servicio programado para ${assetName}${after.licensePlate ? ` (Placa: ${after.licensePlate})` : ''} — Alerta 7 días antes (${alertDateIso})`,
            dueDate: nextDate,
            alertDate: alertDateIso,
            status: (diasRestantes !== null && diasRestantes <= 7) ? 'urgent' : 'pending',
            type: 'general',
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (syncErr) {
        warn("⚠️ Error sincronizando reminder desde asset:", syncErr.message);
    }

    await processMaintenanceAlertForItem({
        assetId,
        assetName,
        clientId: after.clientId,
        dueDate: nextDate,
        asset: after,
        allowAnyWithinWindow: true
    });
});

// 6. Confirmación Push Inmediata al Agendar una Cita en `agenda`
export const onAgendaCreated = onDocumentCreated("agenda/{agendaId}", async (event) => {
    const data = event.data?.data();
    if (!data || !data.date) return;

    const agendaId = event.params.agendaId;
    const dateIso = normalizeDateIso(data.date) || data.date;
    const timeLabel = data.time ? ` a las ${data.time}` : '';
    const title = data.title || 'Mantenimiento Programado';
    const recipients = Array.from(new Set([data.clientId, data.techUserId].filter(Boolean)));

    for (const uid of recipients) {
        const isTech = uid === data.techUserId;
        await enviarPushConDeduplicacion(
            `fcm_agenda_new_${agendaId}_${uid}`,
            uid,
            isTech ? `📅 Nueva Cita Agendada` : `✅ Mantenimiento Agendado`,
            `${title} programado para el ${dateIso}${timeLabel}.`,
            {
                type: 'maintenance',
                agendaId,
                requestId: data.requestId || '',
                date: dateIso
            }
        );
    }
});

// 7. Nuevo Ticket de Soporte -> notificar al Administrador
export const onSupportTicketCreated = onDocumentCreated("support_tickets/{ticketId}", async (event) => {
    const ticket = event.data?.data();
    if (!ticket) return;
    const ticketId = event.params.ticketId;

    await enviarPushConDeduplicacion(
        `fcm_support_${ticketId}`,
        'admin@mantech.com',
        `🎫 Nuevo Ticket de Soporte`,
        `${ticket.userName || ticket.userEmail || 'Usuario'}: ${ticket.subject || String(ticket.message || 'Nueva consulta').slice(0, 120)}`,
        { type: 'support', ticketId }
    );
});

// 8. Nueva Solicitud de Retiro (Billetera Técnico) -> notificar al Administrador
export const onPayoutCreated = onDocumentCreated("payouts/{payoutId}", async (event) => {
    const payout = event.data?.data();
    if (!payout) return;
    const payoutId = event.params.payoutId;

    await enviarPushConDeduplicacion(
        `fcm_payout_${payoutId}`,
        'admin@mantech.com',
        `💸 Solicitud de Retiro de Fondos`,
        `${payout.techName || 'Especialista'} solicitó retiro de B/. ${Number(payout.amount || 0).toFixed(2)} vía ${payout.method || 'cuenta registrada'}.`,
        { type: 'billing', payoutId }
    );
});

// 9. MOTOR DE LIMPIEZA DE DEADLINES (CADA HORA - sin índice compuesto obligatorio)
export const cleanupExpiredQuotes = onSchedule("every 1 hours", async () => {
    const nowIso = new Date().toISOString();
    try {
        const quotedSnap = await db.collection("requests")
            .where("status", "==", "quoted")
            .get();

        for (const docSnap of quotedSnap.docs) {
            const data = docSnap.data();
            if (!data.paymentDeadlineAt || String(data.paymentDeadlineAt) > nowIso) continue;

            await docSnap.ref.update({
                status: 'expired_recoverable',
                expiredAt: admin.firestore.FieldValue.serverTimestamp()
            });

            await enviarPushConDeduplicacion(
                `fcm_quote_exp_${docSnap.id}_${data.clientId}`,
                data.clientId,
                "⚠️ Cita Expirada",
                `El tiempo de pago para el servicio de ${data.assetName} ha vencido. El cupo ha sido liberado.`,
                { type: 'request', requestId: docSnap.id, assetId: data.assetId || '' }
            );
            info(`🚫 Ticket ${docSnap.id} movido a expirado por falta de pago.`);
        }
    } catch (err) {
        logError("💥 Error en cleanupExpiredQuotes:", err.message);
    }
});

// --- ROBOT MAESTRO (CRON CADA HORA DE 8:00 AM A 8:00 PM PANAMÁ) ---
export const cronMantechProSmartBot = onSchedule({
    schedule: "0 8-20 * * *",
    timeZone: PANAMA_TZ,
    region: "us-central1"
}, async () => {
    const panamaNow = getPanamaNowParts();
    const nowMinutes = panamaNow.hour * 60 + panamaNow.minute;

    try {
        const [assetsSnap, remindersSnap, agendaSnap, usersSnap] = await Promise.all([
            db.collection("assets").get(),
            db.collection("reminders").get(),
            db.collection("agenda").get(),
            db.collection("users").get()
        ]);

        const assetsMap = new Map();
        const coveredAssetIds = new Set();
        let totalAlertsSent = 0;

        // A. Revisar TODOS los activos activos con nextMaintenanceDate
        for (const docSnap of assetsSnap.docs) {
            const asset = docSnap.data();
            assetsMap.set(docSnap.id, asset);
            if (!asset || asset.status === 'deleted' || !asset.nextMaintenanceDate || !asset.clientId) continue;

            coveredAssetIds.add(docSnap.id);
            totalAlertsSent += await processMaintenanceAlertForItem({
                assetId: docSnap.id,
                assetName: asset.name || 'Activo',
                clientId: asset.clientId,
                dueDate: asset.nextMaintenanceDate,
                asset,
                allowAnyWithinWindow: false
            });
        }

        // B. Revisar recordatorios (`reminders`) pendientes que no estén ya cubiertos por `assets`
        for (const docSnap of remindersSnap.docs) {
            const rem = docSnap.data();
            if (!rem || rem.status === 'completed' || !rem.dueDate || !rem.clientId) continue;

            // Si el recordatorio apunta a un equipo eliminado o inexistente, purgarlo y evitar alertas fantasma
            if (rem.assetId) {
                const linkedAsset = assetsMap.get(rem.assetId);
                if (!linkedAsset || linkedAsset.status === 'deleted') {
                    docSnap.ref.delete().catch(() => {});
                    info(`🧹 Reminder huérfano eliminado (${docSnap.id}) para activo inexistente ${rem.assetId}`);
                    continue;
                }
                if (coveredAssetIds.has(rem.assetId)) continue;
            }

            const diasRestantes = diffCalendarDaysFromPanamaToday(rem.dueDate, panamaNow.dateIso);
            if (diasRestantes !== null && diasRestantes <= 7 && rem.status !== 'urgent') {
                docSnap.ref.update({ status: 'urgent' }).catch(() => {});
            }

            const asset = rem.assetId ? (assetsMap.get(rem.assetId) || {}) : {};
            totalAlertsSent += await processMaintenanceAlertForItem({
                itemKey: rem.assetId || `rem_${docSnap.id}`,
                assetId: rem.assetId || '',
                assetName: asset.name || rem.title || 'Mantenimiento',
                clientId: rem.clientId,
                dueDate: rem.dueDate,
                asset,
                allowAnyWithinWindow: false,
                extraData: rem.assetId ? {} : { reminderId: docSnap.id }
            });
        }

        // C. Revisar citas confirmadas en `agenda` (cliente + técnico)
        for (const docSnap of agendaSnap.docs) {
            const ev = docSnap.data();
            if (!ev || ev.status === 'completed' || ev.status === 'cancelled' || !ev.date) continue;

            const dueIso = normalizeDateIso(ev.date);
            if (!dueIso) continue;

            const diasRestantes = diffCalendarDaysFromPanamaToday(dueIso, panamaNow.dateIso);
            if (diasRestantes === null) continue;

            const recipients = Array.from(new Set([ev.clientId, ev.techUserId].filter(Boolean)));
            const label = ev.title || 'Servicio de Mantenimiento';
            const timeStr = ev.time || '';

            if (diasRestantes === 1) {
                for (const uid of recipients) {
                    const sent = await enviarPushConDeduplicacion(
                        `fcm_agenda_d1_${docSnap.id}_${dueIso}_${uid}`,
                        uid,
                        `📅 Cita Mañana: ${label}`,
                        `Recordatorio: tienes un mantenimiento agendado mañana (${dueIso}${timeStr ? ` a las ${timeStr}` : ''}).`,
                        { type: 'maintenance', agendaId: docSnap.id, requestId: ev.requestId || '', date: dueIso }
                    );
                    if (sent) totalAlertsSent++;
                }
            } else if (diasRestantes === 0) {
                for (const uid of recipients) {
                    const sent = await enviarPushConDeduplicacion(
                        `fcm_agenda_d0_${docSnap.id}_${dueIso}_${uid}`,
                        uid,
                        `🛠️ Cita Hoy: ${label}`,
                        `Hoy (${dueIso}${timeStr ? ` a las ${timeStr}` : ''}) tienes programado: ${label}.`,
                        { type: 'maintenance', agendaId: docSnap.id, requestId: ev.requestId || '', date: dueIso }
                    );
                    if (sent) totalAlertsSent++;
                }

                const eventMinutes = parseTimeToMinutes(timeStr);
                if (eventMinutes !== null) {
                    const minutesUntil = eventMinutes - nowMinutes;
                    if (minutesUntil > 0 && minutesUntil <= 120) {
                        for (const uid of recipients) {
                            const sent = await enviarPushConDeduplicacion(
                                `fcm_agenda_soon_${docSnap.id}_${dueIso}_${uid}`,
                                uid,
                                `⏰ Cita Próxima (${timeStr})`,
                                `${label} comienza en menos de 2 horas (${timeStr}).`,
                                { type: 'maintenance', agendaId: docSnap.id, requestId: ev.requestId || '', date: dueIso }
                            );
                            if (sent) totalAlertsSent++;
                        }
                    }
                }
            }
        }

        // D. Control Automático de Suscripciones Mensuales (Avisos 3d/1d + 3 Días de Gracia + Degradación Real a Gratis)
        const GRACE_PERIOD_DAYS = 3;
        const DAY_MS = 24 * 60 * 60 * 1000;
        const nowMs = Date.now();
        let totalDowngraded = 0;

        for (const uDoc of usersSnap.docs) {
            const u = uDoc.data();
            if (!u || !u.subscription) continue;
            if (u.role === 'admin' || u.role === 'driver' || u.subscriptionExempt === true) continue;

            const isTech = u.role === 'tech';
            const freePlanId = isTech ? 'plan-basic' : 'plan-free';
            const freePlanShort = isTech ? 'basic' : 'free';
            const sub = u.subscription;

            if (!sub.planId || sub.planId === freePlanId) continue;

            const expiryMs = parseBillingEndMs(sub.nextBillingDate);
            if (!expiryMs) continue;

            const expiryIso = new Date(expiryMs).toISOString().split('T')[0];
            const graceEndsMs = expiryMs + GRACE_PERIOD_DAYS * DAY_MS;
            const graceEndsIso = new Date(graceEndsMs).toISOString();

            // 1. Avisos previos (3 días y 1 día antes del vencimiento)
            if (nowMs <= expiryMs) {
                const daysLeft = Math.max(0, Math.ceil((expiryMs - nowMs) / DAY_MS));
                if ((daysLeft === 3 || daysLeft === 1) && sub.status === 'active') {
                    const sent = await enviarPushConDeduplicacion(
                        `fcm_sub_warn_${uDoc.id}_${expiryIso}_d${daysLeft}`,
                        uDoc.id,
                        daysLeft === 1 ? "⚠️ Tu Plan Vence Mañana" : "⏳ Tu Suscripción Vence en 3 Días",
                        daysLeft === 1
                            ? "Tu suscripción MantechPro vence en menos de 24 horas. Renueva para evitar entrar en período de gracia."
                            : "Tu suscripción MantechPro vence en 3 días. Renueva a tiempo para mantener todos tus beneficios activos.",
                        { type: 'billing', expiryDate: expiryIso, daysLeft: String(daysLeft) }
                    );
                    if (sent) totalAlertsSent++;
                }
                continue;
            }

            // 2. Período de Gracia (hasta 3 días después de la fecha de vencimiento)
            if (nowMs <= graceEndsMs) {
                const remainingGrace = Math.max(1, Math.ceil((graceEndsMs - nowMs) / DAY_MS));

                if (sub.status !== 'grace_period' && sub.status !== 'pending_payment_verification') {
                    await uDoc.ref.update({
                        "subscription.status": 'grace_period',
                        "subscription.graceEndsAt": graceEndsIso
                    }).catch(e => warn(`⚠️ Error actualizando grace_period para ${uDoc.id}:`, e.message));
                }

                if (sub.status !== 'pending_payment_verification') {
                    const sent = await enviarPushConDeduplicacion(
                        `fcm_sub_grace_${uDoc.id}_${expiryIso}_g${remainingGrace}`,
                        uDoc.id,
                        `⚠️ Período de Gracia (${remainingGrace} ${remainingGrace === 1 ? 'día restante' : 'días restantes'})`,
                        `Tu suscripción venció. Tienes ${remainingGrace} ${remainingGrace === 1 ? 'día' : 'días'} de gracia antes de pasar automáticamente a ${isTech ? 'Técnico Standard (20% comisión)' : 'Plan Gratis (máx. 5 activos)'}.`,
                        { type: 'billing', expiryDate: expiryIso, graceDaysRemaining: String(remainingGrace) }
                    );
                    if (sent) totalAlertsSent++;
                }
                continue;
            }

            // 3. Fin del Período de Gracia -> Degradación REAL a Gratis / Standard
            // Si hay verificación de pago pendiente reciente, concedemos 48h extra para revisión administrativa
            if (sub.status === 'pending_payment_verification' && nowMs <= graceEndsMs + 2 * DAY_MS) {
                continue;
            }

            const nowIso = new Date(nowMs).toISOString();
            const userPatch = {
                plan: freePlanShort,
                subscription: {
                    planId: freePlanId,
                    status: 'expired',
                    startDate: sub.startDate || nowIso,
                    nextBillingDate: sub.nextBillingDate,
                    previousPlanId: sub.planId,
                    graceEndsAt: graceEndsIso,
                    downgradedAt: nowIso,
                    pendingPlanId: null
                }
            };
            if (!u.companyId && u.subRole) {
                userPatch.subRole = null;
            }

            try {
                await uDoc.ref.update(userPatch);
                totalDowngraded++;

                if (isTech) {
                    const techId = u.techId || `tech-${uDoc.id}`;
                    await db.collection("technicians").doc(techId).update({ plan: 'basic' }).catch(() => {});
                }

                const sent = await enviarPushConDeduplicacion(
                    `fcm_sub_downgrade_${uDoc.id}_${expiryIso}`,
                    uDoc.id,
                    isTech ? "🔻 Plan Cambiado a Técnico Standard" : "🔻 Plan Cambiado a Gratis",
                    isTech
                        ? "Finalizó tu período de gracia de 3 días. Tu perfil pasó a Plan Standard (comisión 20%). Renueva cuando gustes para recuperar tus beneficios Pro/Élite."
                        : "Finalizó tu período de gracia de 3 días. Tu cuenta pasó a Plan Gratis (hasta 5 activos). Tus equipos registrados siguen seguros; renueva para reactivar Flota y módulos avanzados.",
                    { type: 'billing', previousPlanId: sub.planId, downgradedAt: nowIso }
                );
                if (sent) totalAlertsSent++;
                info(`🔻 Suscripción expirada tras 3 días de gracia: ${uDoc.id} (${sub.planId} -> ${freePlanId})`);
            } catch (downgradeErr) {
                logError(`💥 Error degradando suscripción de ${uDoc.id}:`, downgradeErr.message);
            }
        }

        info(`✅ Patrullaje inteligente completado (${panamaNow.dateIso} ${String(panamaNow.hour).padStart(2, '0')}:00 PA). Alertas enviadas: ${totalAlertsSent}. Suscripciones degradadas: ${totalDowngraded}.`);
    } catch (err) {
        logError("💥 Error en cronMantechProSmartBot:", err.message);
    }
});

function parseBillingEndMs(rawDate) {
    if (!rawDate) return null;
    if (typeof rawDate?.toDate === 'function') {
        const d = rawDate.toDate();
        return Number.isNaN(d.getTime()) ? null : d.getTime();
    }
    if (typeof rawDate === 'string') {
        const trimmed = rawDate.trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            const parsed = new Date(`${trimmed}T23:59:59-05:00`).getTime();
            return Number.isNaN(parsed) ? null : parsed;
        }
        const parsed = new Date(trimmed).getTime();
        return Number.isNaN(parsed) ? null : parsed;
    }
    return null;
}

function addDays(date, days) {
    const result = new Date(date);
    result.setDate(result.getDate() + days);
    return result;
}
