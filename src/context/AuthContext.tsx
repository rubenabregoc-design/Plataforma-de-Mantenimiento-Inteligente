import React, { createContext, useState, useEffect, useContext } from 'react';
import {
  onAuthStateChanged,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  User as FirebaseUser
} from "firebase/auth";
import {
  doc,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  collection,
  addDoc
} from "firebase/firestore";
import { auth, db } from "../firebase";
import { UserSubscription } from '../types';
import { logActivity } from '../services/auditService';
import { toast } from 'react-hot-toast';
import { registerPushToken, unregisterPushToken } from '../services/pushNotifications';
import { getUserEncryptionPatch, decryptUserProfile } from '../utils/cryptoVault';

interface AuthContextType {
  user: FirebaseUser | null;
  userData: any | null;
  role: 'client' | 'tech' | 'admin' | 'driver' | null;
  isLoggedIn: boolean;
  isAuthResolving: boolean;
  subscription: UserSubscription;
  loggedInName: string;
  loggedInEmail: string;
  profileImage: string;
  selectedTechProfileId: string | null;
  daysUntilExpiration: number | null;
  graceDaysRemaining: number | null;
  logout: () => Promise<void>;
  updateUserSubscription: (newSub: UserSubscription) => Promise<void>;
}

const GRACE_PERIOD_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseBillingEndMs(rawDate: any): number | null {
  if (!rawDate) return null;
  if (typeof rawDate?.toDate === 'function') {
    const d = rawDate.toDate();
    return Number.isNaN(d.getTime()) ? null : d.getTime();
  }
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    // Si viene solo fecha YYYY-MM-DD, respetar todo el día en hora Panamá (UTC-5)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const parsed = new Date(`${trimmed}T23:59:59-05:00`).getTime();
      return Number.isNaN(parsed) ? null : parsed;
    }
    const parsed = new Date(trimmed).getTime();
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [userData, setUserData] = useState<any>(null);
  const [role, setRole] = useState<'client' | 'tech' | 'admin' | 'driver' | null>(null);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isAuthResolving, setIsAuthResolving] = useState(true);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [loggedInName, setLoggedInName] = useState('');
  const [loggedInEmail, setLoggedInEmail] = useState('');
  const [profileImage, setProfileImage] = useState('');
  const [selectedTechProfileId, setSelectedTechProfileId] = useState<string | null>(localStorage.getItem('mantech_logged_tech_id'));
  const [daysUntilExpiration, setDaysUntilExpiration] = useState<number | null>(null);
  const [graceDaysRemaining, setGraceDaysRemaining] = useState<number | null>(null);

  const [subscription, setSubscription] = useState<UserSubscription>({
    planId: 'plan-free',
    status: 'active',
    startDate: new Date().toISOString(),
    nextBillingDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
  });

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      toast.success("Enlace restablecido con la Central.", { id: 'network-status', duration: 2500 });
    };
    const handleOffline = () => {
      setIsOnline(false);
      toast.error("Señal perdida. Verifique su conexión DNS / Internet.", { id: 'network-status', duration: 6000 });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    let unsubscribeDoc: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        setUser(firebaseUser);
        setLoggedInEmail(firebaseUser.email || '');

        const userRef = doc(db, "users", firebaseUser.uid);

        // Listener en tiempo real para los datos del usuario con manejo de error de red
        unsubscribeDoc = onSnapshot(userRef, async (docSnap) => {
          if (docSnap.exists()) {
            const rawData = docSnap.data();
            const encPatch = getUserEncryptionPatch(rawData);
            if (encPatch) {
              updateDoc(userRef, encPatch).catch(() => {});
            }
            const data = decryptUserProfile(rawData);
            setUserData(data);

            // Lógica de Rol
            if (firebaseUser.email === 'admin@mantech.com') {
              setRole('admin');
            } else {
              setRole(data.role || 'client');
            }

            let resolvedName = data.name || firebaseUser.displayName || 'Usuario';
            // Si el nombre es genérico pero es técnico, sincronizar con technicians
            if (data.role === 'tech' && (!data.name || data.name.toLowerCase() === 'usuario')) {
              try {
                const tId = data.techId || `tech-${firebaseUser.uid}`;
                const techSnap = await getDoc(doc(db, "technicians", tId));
                if (techSnap.exists() && techSnap.data().name) {
                  resolvedName = techSnap.data().name;
                  updateDoc(userRef, { name: resolvedName });
                }
              } catch (e) {
                console.error("Error auto-resolving tech name:", e);
              }
            }

            setLoggedInName(resolvedName);
            setProfileImage(data.profileImage || '');

            if (data.role === 'tech') {
              const tId = data.techId || `tech-${firebaseUser.uid}`;
              setSelectedTechProfileId(tId);
              localStorage.setItem('mantech_logged_tech_id', tId);
            }

            if (data.subscription) {
              setSubscription(data.subscription);
            } else {
              // Si el usuario existe pero no tiene el campo subscription, lo inicializamos
              const defaultSub: UserSubscription = {
                planId: data.role === 'tech' ? 'plan-basic' : 'plan-free',
                status: 'active',
                startDate: new Date().toISOString(),
                nextBillingDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
              };
              updateDoc(userRef, { subscription: defaultSub });
              setSubscription(defaultSub);
            }
          } else {
            // Manejo de usuario nuevo sin documento
            if (firebaseUser.email === 'admin@mantech.com') {
              const adminData = {
                uid: firebaseUser.uid,
                email: firebaseUser.email,
                name: 'Administrador Central',
                role: 'admin',
                createdAt: serverTimestamp()
              };
              setDoc(userRef, adminData);
            } else {
              // Verificar si ya existe como técnico en 'technicians'
              let initialRole: 'client' | 'tech' = 'client';
              let initialName = firebaseUser.displayName || 'Usuario';
              let initialTechId: string | null = null;

              try {
                const techQuery = query(collection(db, "technicians"), where("userId", "==", firebaseUser.uid));
                const techDocs = await getDocs(techQuery);
                if (!techDocs.empty) {
                  const tData = techDocs.docs[0].data();
                  initialRole = 'tech';
                  initialName = tData.name || initialName;
                  initialTechId = techDocs.docs[0].id;
                }
              } catch (e) {
                console.error("Error checking technician profile:", e);
              }

              const defaultSub: UserSubscription = {
                planId: initialRole === 'tech' ? 'plan-basic' : 'plan-free',
                status: 'active',
                startDate: new Date().toISOString(),
                nextBillingDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
              };
              const newUserData = {
                uid: firebaseUser.uid,
                email: firebaseUser.email,
                name: initialName,
                role: initialRole,
                techId: initialTechId,
                subscription: defaultSub,
                createdAt: serverTimestamp()
              };
              setDoc(userRef, newUserData);
              setRole(initialRole);
              setLoggedInName(newUserData.name);
              setSubscription(defaultSub);
            }
          }
          setIsLoggedIn(true);
          setIsAuthResolving(false);
        }, (err) => {
          console.error("Firebase Snapshot Error:", err);
          if (err.code === 'permission-denied') {
            toast.error("Sesión expirada o permisos insuficientes.");
          } else {
            toast.error("Error de enlace con Firebase. Verifique su DNS.");
          }
        });

      } else {
        setIsLoggedIn(false);
        setUser(null);
        setUserData(null);
        setRole(null);
        setIsAuthResolving(false);
        if (unsubscribeDoc) unsubscribeDoc();
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeDoc) unsubscribeDoc();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Registrar token FCM multi-dispositivo (Android / iOS / Web) una vez resuelto el perfil en Firestore
  useEffect(() => {
    if (!isLoggedIn || !user?.uid) return;
    registerPushToken(user.uid).catch(console.error);
  }, [isLoggedIn, user?.uid]);

  // Expiration Guard: 3 días de gracia + degradación real a Plan Gratis / Standard tras impago
  useEffect(() => {
    if (!isLoggedIn || !userData || !user?.uid) return;

    const checkExpiration = async () => {
      // Cuentas exentas, administradores o conductores de flota no degradan aquí
      if (role === 'admin' || role === 'driver' || userData.subscriptionExempt === true) {
        setDaysUntilExpiration(null);
        setGraceDaysRemaining(null);
        return;
      }

      const isTech = role === 'tech';
      const freePlanId = isTech ? 'plan-basic' : 'plan-free';
      const freePlanShort = isTech ? 'basic' : 'free';
      const isPaidPlan = Boolean(subscription.planId && subscription.planId !== freePlanId);

      if (!isPaidPlan) {
        setDaysUntilExpiration(null);
        setGraceDaysRemaining(null);
        return;
      }

      const expiryMs = parseBillingEndMs(subscription.nextBillingDate);
      if (!expiryMs) {
        setDaysUntilExpiration(null);
        setGraceDaysRemaining(null);
        return;
      }

      const nowMs = Date.now();
      const expiryIso = new Date(expiryMs).toISOString().split('T')[0];
      const graceEndsMs = expiryMs + GRACE_PERIOD_DAYS * DAY_MS;
      const graceEndsIso = new Date(graceEndsMs).toISOString();

      // A) Aún dentro del período pagado
      if (nowMs <= expiryMs) {
        const diffDays = Math.max(0, Math.ceil((expiryMs - nowMs) / DAY_MS));
        setDaysUntilExpiration(diffDays);
        setGraceDaysRemaining(null);

        // Avisos preventivos 3 días y 1 día antes del vencimiento (deduplicados con el servidor)
        if ((diffDays === 3 || diffDays === 1) && subscription.status === 'active') {
          const dedupId = `fcm_sub_warn_${user.uid}_${expiryIso}_d${diffDays}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
          if (!localStorage.getItem(dedupId)) {
            try {
              await setDoc(doc(db, "notifications", dedupId), {
                userId: user.uid,
                title: diffDays === 1 ? "⚠️ Tu Plan Vence Mañana" : "⏳ Tu Suscripción Vence en 3 Días",
                body: diffDays === 1
                  ? "Tu suscripción MantechPro vence en menos de 24 horas. Renueva para evitar entrar en período de gracia."
                  : "Tu suscripción MantechPro vence en 3 días. Renueva a tiempo para mantener todos tus beneficios activos.",
                type: 'billing',
                metadata: { expiryDate: expiryIso, daysLeft: String(diffDays) },
                createdAt: serverTimestamp(),
                read: false
              });
              localStorage.setItem(dedupId, '1');
            } catch (e) { console.error("Push warning error:", e); }
          }
        }
        return;
      }

      // B) Venció, pero está dentro de los 3 días de gracia
      if (nowMs <= graceEndsMs) {
        const remainingGrace = Math.max(1, Math.ceil((graceEndsMs - nowMs) / DAY_MS));
        setDaysUntilExpiration(0);
        setGraceDaysRemaining(remainingGrace);

        // Marcar estado grace_period en Firestore si estaba 'active'
        if (subscription.status === 'active' || subscription.graceEndsAt !== graceEndsIso) {
          if (subscription.status !== 'pending_payment_verification') {
            const graceSub: UserSubscription = {
              ...subscription,
              status: 'grace_period',
              graceEndsAt: graceEndsIso
            };
            try {
              await updateDoc(doc(db, "users", user.uid), { subscription: graceSub });
              setSubscription(graceSub);
            } catch (e) { console.error("Error marcando período de gracia:", e); }
          }
        }

        const dedupId = `fcm_sub_grace_${user.uid}_${expiryIso}_g${remainingGrace}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
        if (!localStorage.getItem(dedupId) && subscription.status !== 'pending_payment_verification') {
          try {
            await setDoc(doc(db, "notifications", dedupId), {
              userId: user.uid,
              title: `⚠️ Período de Gracia (${remainingGrace} ${remainingGrace === 1 ? 'día restante' : 'días restantes'})`,
              body: `Tu suscripción venció. Tienes ${remainingGrace} ${remainingGrace === 1 ? 'día' : 'días'} de gracia antes de pasar automáticamente a ${isTech ? 'Técnico Standard (20% comisión)' : 'Plan Gratis (máx. 5 activos)'}.`,
              type: 'billing',
              metadata: { expiryDate: expiryIso, graceDaysRemaining: String(remainingGrace) },
              createdAt: serverTimestamp(),
              read: false
            });
            localStorage.setItem(dedupId, '1');
          } catch (e) { console.error("Push grace error:", e); }
        }
        return;
      }

      // C) Pasaron los 3 días de gracia -> Degradación REAL a Plan Gratis / Standard
      // Si el usuario ya envió comprobante de pago (pending_payment_verification), damos 48h extra para que el admin valide
      if (subscription.status === 'pending_payment_verification' && nowMs <= graceEndsMs + 2 * DAY_MS) {
        setDaysUntilExpiration(0);
        setGraceDaysRemaining(1);
        return;
      }

      setDaysUntilExpiration(null);
      setGraceDaysRemaining(0);

      const nowIso = new Date(nowMs).toISOString();
      const downgradedSub: UserSubscription = {
        planId: freePlanId,
        status: 'expired',
        startDate: subscription.startDate || nowIso,
        nextBillingDate: subscription.nextBillingDate,
        previousPlanId: subscription.planId,
        graceEndsAt: graceEndsIso,
        downgradedAt: nowIso,
        pendingPlanId: null
      };

      try {
        const userPatch: Record<string, any> = {
          plan: freePlanShort,
          subscription: downgradedSub
        };
        // Si era dueño en modo vista previa de coordinador, volver a vista dueño
        if (!userData.companyId && userData.subRole) {
          userPatch.subRole = null;
          try { localStorage.removeItem('mantech_active_subrole'); } catch (_) {}
        }

        await updateDoc(doc(db, "users", user.uid), userPatch);
        setSubscription(downgradedSub);

        if (isTech) {
          const techId = userData.techId || `tech-${user.uid}`;
          await updateDoc(doc(db, "technicians", techId), { plan: 'basic' }).catch(() => {});
        }

        const dedupId = `fcm_sub_downgrade_${user.uid}_${expiryIso}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 140);
        if (!localStorage.getItem(dedupId)) {
          await setDoc(doc(db, "notifications", dedupId), {
            userId: user.uid,
            title: isTech ? "🔻 Plan Cambiado a Técnico Standard" : "🔻 Plan Cambiado a Gratis",
            body: isTech
              ? "Finalizó tu período de gracia de 3 días. Tu perfil pasó a Plan Standard (comisión 20%). Renueva cuando gustes para recuperar tus beneficios Pro/Élite."
              : "Finalizó tu período de gracia de 3 días. Tu cuenta pasó a Plan Gratis (hasta 5 activos). Tus equipos registrados siguen seguros; renueva para reactivar Flota y módulos avanzados.",
            type: 'billing',
            metadata: { previousPlanId: subscription.planId, downgradedAt: nowIso },
            createdAt: serverTimestamp(),
            read: false
          });
          localStorage.setItem(dedupId, '1');
        }

        toast.error(
          isTech
            ? "Tu suscripción venció tras 3 días de gracia. Tu cuenta volvió a Técnico Standard."
            : "Tu suscripción venció tras 3 días de gracia. Tu cuenta volvió a Plan Gratis.",
          { id: 'sub-downgrade-toast', duration: 7000 }
        );
      } catch (e) {
        console.error("Error ejecutando degradación de suscripción:", e);
      }
    };

    checkExpiration();
  }, [userData, isLoggedIn, subscription.nextBillingDate, subscription.status, role, subscription.planId, user]);

  const logout = async () => {
    await unregisterPushToken(user?.uid).catch(() => {});
    await signOut(auth);
  };

  const updateUserSubscription = async (newSub: UserSubscription) => {
    if (!user) return;
    await updateDoc(doc(db, "users", user.uid), { subscription: newSub });
    setSubscription(newSub);
  };

  return (
    <AuthContext.Provider value={{
      user,
      userData,
      role,
      isLoggedIn,
      isAuthResolving,
      subscription,
      loggedInName,
      loggedInEmail,
      profileImage,
      selectedTechProfileId,
      daysUntilExpiration,
      graceDaysRemaining,
      logout,
      updateUserSubscription
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
