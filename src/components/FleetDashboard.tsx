import * as XLSX from 'xlsx';
import { toast } from 'react-hot-toast';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Asset, MaintenanceReminder } from '../types';
import {
  LayoutGrid, List, MapPin, AlertCircle, CheckCircle2, TrendingUp, Search, Filter, Mic, Radio, Volume2,
  ChevronRight, Car, Wind, Cpu, Zap, Building2, Code, Phone, ShieldCheck, Download, Star, FileText, Globe, RefreshCw, ChevronLeft, Navigation, Pause, Clock, Flag, Droplets, Fuel, Trash2, Maximize, Activity, AlertTriangle, Pencil, Plus, Info, Settings, User as UserIcon,
  X, SlidersHorizontal, ArrowUpDown, Truck, ChevronDown, ChevronUp, Eye, EyeOff
} from 'lucide-react';
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Geolocation } from '@capacitor/geolocation';
import { storage, db } from '../firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { collection, addDoc, setDoc, doc, serverTimestamp, query, where, onSnapshot, limit, orderBy, deleteDoc } from 'firebase/firestore';
import { useUI } from '../context/UIContext';
import { downloadWorkbookAsExcel } from '../utils/pdfExport';

interface FleetDashboardProps {
  assets: Asset[];
  reminders: MaintenanceReminder[];
  onManageAsset?: (asset: Asset) => void;
  onBulkUpdate?: (assetIds: string[], update: Partial<Asset>) => void;
  onBulkDelete?: (assetIds: string[]) => void;
  onBulkRegister?: (assets: any[]) => void;
  onStartGps?: (assetId: string) => void;
  onTogglePause?: () => void;
  onAddCheckpoint?: (asset: Asset) => void;
  onContactSupport?: () => void;
  onOpenEmergencySOS?: () => void;
  trackingAssetId?: string | null;
  tripStatus?: 'idle' | 'active' | 'paused';
  mode?: 'lite' | 'full';
  planId?: string;
}

const DEFAULT_MAPBOX_TOKEN = typeof atob === 'function' ? atob('cGsuZXlKMUlqb2ljbUZpY21WbmJ6STBJaXdpWVNJNkltTnRkbVEyYW5oaVp6Qmxlbk15ZUhFd05HUXllV2hqTVRnaWZRLmoxRXd1bFNhNHh6ampnZThGcDRyQmc=') : '';
const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN || DEFAULT_MAPBOX_TOKEN;
const MAPBOX_STYLE_ID = import.meta.env.VITE_MAPBOX_STYLE_ID || 'mapbox/dark-v11';
const MAPBOX_DARK_URL = `https://api.mapbox.com/styles/v1/${MAPBOX_STYLE_ID}/tiles/512/{z}/{x}/{y}?access_token=${MAPBOX_TOKEN}`;
const MAPBOX_ATTRIBUTION = '&copy; <a href="https://www.mapbox.com/">Mapbox</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const getAssetRol = (asset: Asset) => {
  const currentKm = asset.mileage || 0;
  const lastServiceKm = currentKm - (currentKm % 5000);
  const kmSinceService = currentKm - lastServiceKm;
  const baseRol = Math.max(0, 100 - (kmSinceService / 5000) * 100);
  return Math.max(0, Math.min(100, Math.round(baseRol)));
};

export default function FleetDashboard({ assets, reminders, onManageAsset, onBulkUpdate, onBulkDelete, onBulkRegister, onStartGps, onTogglePause, onAddCheckpoint, onContactSupport, onOpenEmergencySOS, trackingAssetId, tripStatus = 'idle', mode = 'lite', planId }: FleetDashboardProps) {
  const { openModal } = useUI();
  const canUseFuelAudit = mode === 'full' || planId === 'plan-pro' || planId === 'plan-enterprise';
  const canBulkUpload = mode === 'full' || planId === 'plan-pro' || planId === 'plan-enterprise';
  // Iniciar en vista 'grid' aligera la carga inicial (evita montar Leaflet + Mapbox hasta que el usuario abre el Mapa)
  const [viewMode, setViewMode] = useState<'grid' | 'table' | 'history' | 'map'>('grid');
  const [activeSubTab, setActiveSubTab] = useState<'fleet' | 'fuel' | 'api' | 'support' | 'radio'>('fleet');
  const [selectedPointIndex, setSelectedPointIndex] = useState<number | null>(null);
  const [fitViewTrigger, setFitViewTrigger] = useState(0);
  const [flyTrigger, setFlyTrigger] = useState(0);
  const [userLocFlyTrigger, setUserLocFlyTrigger] = useState(0);
  const [isLocatingUser, setIsLocatingUser] = useState(false);
  const resultsSectionRef = useRef<HTMLDivElement>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [locationFilter, setLocationFilter] = useState('Todas');
  const [historyAssetId, setHistoryAssetId] = useState<string | null>(null);
  const [transmittingId, setTransmittingId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [isRadioActive, setIsRadioActive] = useState(false);
  const [receivingFrom, setReceivingFrom] = useState<string | null>(null);
  const [isScannerActive, setIsScannerActive] = useState(false);
  const pttStream = useRef<MediaStream | null>(null);
  const [onlineStatus, setOnlineStatus] = useState(navigator.onLine);

  const scrollToResults = useCallback(() => {
    window.setTimeout(() => {
      resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }, []);

  // --- MONITOR DE SEÑAL REAL ---
  useEffect(() => {
    const handleOnline = () => setOnlineStatus(true);
    const handleOffline = () => setOnlineStatus(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Limpiar micrófono al desmontar (nunca se abre al cargar; solo bajo demanda al usar Walkie-Talkie)
  useEffect(() => {
    return () => {
      pttStream.current?.getTracks().forEach(t => t.stop());
      pttStream.current = null;
    };
  }, []);

  // --- CONFIGURACIÓN LIVE PTT (SOLO CUANDO EL USUARIO ACTIVA EL ESCÁNER) ---
  useEffect(() => {
    if (!isScannerActive) return;

    const qSignal = query(collection(db, "radio_signals"), orderBy("timestamp", "desc"), limit(1));
    const unsub = onSnapshot(
      qSignal,
      (snap) => {
        if (snap.empty) return;
        const data = snap.docs[0].data();
        const now = Date.now();
        const msgTime = data.timestamp?.toMillis ? data.timestamp.toMillis() : now;

        const myAssetIds = assets.map(a => a.id);
        const myOwnerIds = Array.from(new Set(assets.map(a => a.ownerId).filter(Boolean)));
        const isForMyFleet = !data.assetId || data.assetId === 'all' || myAssetIds.includes(data.assetId) || (data.channelId && myOwnerIds.includes(data.channelId));

        if (now - msgTime < 10000 && data.senderId !== 'admin-control' && isForMyFleet) {
          if (data.status === 'talking') {
            setReceivingFrom(data.senderName);
          } else if (data.status === 'broadcast' && data.audioData) {
            setReceivingFrom(null);
            const audio = new Audio(data.audioData);
            audio.volume = 1.0;
            audio.onended = async () => {
              try { await deleteDoc(snap.docs[0].ref); } catch (e) {}
            };
            audio.play().catch(e => {
              console.warn("Modo Escáner: Audio bloqueado por política de silencio del navegador.", e);
              setTimeout(() => deleteDoc(snap.docs[0].ref).catch(() => {}), 10000);
            });
          }
        } else {
          setReceivingFrom(null);
        }
      },
      (err) => console.warn("Fleet radio_signals error:", err)
    );

    return () => {
      unsub();
    };
  }, [isScannerActive]);

  // --- GENERADOR DE AUDIO INDUSTRIAL (CERO DEPENDENCIAS) ---
  const playRadioSignal = (type: 'start' | 'end') => {
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const oscillator = audioCtx.createOscillator();
      const gainNode = audioCtx.createGain();

      oscillator.connect(gainNode);
      gainNode.connect(audioCtx.destination);

      if (type === 'start') {
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, audioCtx.currentTime); // Tono alto
        gainNode.gain.setValueAtTime(0, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0.1, audioCtx.currentTime + 0.05);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.15);
      } else {
        oscillator.type = 'square';
        oscillator.frequency.setValueAtTime(440, audioCtx.currentTime); // Tono bajo (Roger Beep)
        gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime);
        gainNode.gain.linearRampToValueAtTime(0, audioCtx.currentTime + 0.2);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.2);
      }
    } catch (e) { console.warn("Audio Context blocked by browser policy."); }
  };

  const startRecording = async (assetId: string) => {
    try {
      setTransmittingId(assetId);
      setIsRadioActive(true);
      playRadioSignal('start');

      if (!pttStream.current) {
        pttStream.current = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
      }

      if (pttStream.current && !mediaRecorderRef.current) {
        mediaRecorderRef.current = new MediaRecorder(pttStream.current);
        audioChunksRef.current = [];

        mediaRecorderRef.current.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        mediaRecorderRef.current.onstop = async () => {
          const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });

          // CONVERSIÓN A STREAM VOLÁTIL (BASE64) - SIN ALMACENAR ARCHIVOS EN STORAGE
          const reader = new FileReader();
          reader.readAsDataURL(audioBlob);
          reader.onloadend = async () => {
            const base64Audio = reader.result as string;

            try {
              const targetAsset = assets.find(a => a.id === assetId);
              const volatileDocRef = doc(db, "radio_signals", "live_ptt_signal");
              // TRANSMISIÓN EFÍMERA AL SISTEMA CLOUD (CERO ALMACENAMIENTO)
              await setDoc(volatileDocRef, {
                senderId: 'admin-control',
                senderName: 'CONTROL CENTRAL',
                status: 'broadcast',
                audioData: base64Audio,
                assetId: assetId,
                channelId: targetAsset?.ownerId || (assetId !== 'all' ? assetId : 'all'),
                timestamp: serverTimestamp()
              });
              setTimeout(() => {
                deleteDoc(volatileDocRef).catch(() => {});
              }, 4000);
              console.log("🛰️ Sat-Link: Ráfaga de voz transmitida (Stream Volátil - Cero Registro).");
            } catch (err) {
              console.error("Radio Signal Fail:", err);
              toast.error("Fallo en ráfaga satelital.");
            }
          };
        };

        mediaRecorderRef.current.start();
      }

      const targetAsset = assets.find(a => a.id === assetId);
      await setDoc(doc(db, "radio_signals", "live_ptt_signal"), {
        senderId: 'admin-control',
        senderName: 'CONTROL CENTRAL',
        status: 'talking',
        assetId: assetId,
        channelId: targetAsset?.ownerId || (assetId !== 'all' ? assetId : 'all'),
        timestamp: serverTimestamp()
      });
    } catch (e) { console.error("PTT Start Error:", e); }
  };

  const stopRecording = async (assetId: string) => {
    if (transmittingId === assetId) {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === "recording") {
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current = null;
      }

      setTransmittingId(null);
      setIsRadioActive(false);
      playRadioSignal('end');
    }
  };

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 10;

  const [showTraffic, setShowTraffic] = useState(false);
  const [plannedRoute, setPlannedRoute] = useState<[number, number][]>([]);
  const [etaInfo, setEtaInfo] = useState<{ duration: string, distance: string, fuelCost: string } | null>(null);
  const [userCoords, setUserCoords] = useState<[number, number] | null>(null);
  const [routeSteps, setRouteSteps] = useState<{ instruction: string, distance: string }[]>([]);

  // Manual Speed Entry state
  const [editingKmId, setEditingKmId] = useState<string | null>(null);
  const [tempKm, setTempKm] = useState('');

  // Fuel Pricing State
  const [fuelPrices, setFuelPrices] = useState({
    diesel: 3.85,
    gas91: 3.45,
    gas95: 3.75
  });
  const [showPriceSettings, setShowPriceSettings] = useState(false);

  // Professional Telematics Filters & Sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'optimal' | 'critical'>('all');
  const [sortBy, setSortBy] = useState<'name' | 'mileage' | 'rol' | 'plate'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [mapSelectedAssetId, setMapSelectedAssetId] = useState<string | null>(null);
  const [mapDrawerOpen, setMapDrawerOpen] = useState(true);

  const isNight = new Date().getHours() >= 18 || new Date().getHours() < 6;

  // Índice O(1) de activos con recordatorio urgente o mantenimiento vencido/próximo (<= 7 días)
  const urgentAssetIds = useMemo(() => {
    const set = new Set<string>();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    for (const r of reminders) {
      if (r.status === 'urgent' && r.assetId) set.add(r.assetId);
    }
    for (const a of assets) {
      if (a.nextMaintenanceDate) {
        const dueMs = new Date(`${String(a.nextMaintenanceDate).slice(0, 10)}T23:59:59`).getTime();
        if (!Number.isNaN(dueMs) && (dueMs - now) <= sevenDaysMs) {
          set.add(a.id);
        }
      }
    }
    return set;
  }, [assets, reminders]);

  // Live filtered assets with multi-field search and sorting (memoized para evitar recálculos en cada click)
  const filteredAssets = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return assets
      .filter(a => {
        if (locationFilter !== 'Todas') {
          const matchesLocation = a.location === locationFilter || (!a.location && locationFilter === 'Sede Principal');
          if (!matchesLocation) return false;
        }

        if (q) {
          const matchesSearch =
            (a.name || '').toLowerCase().includes(q) ||
            (a.licensePlate || '').toLowerCase().includes(q) ||
            (a.driverName || '').toLowerCase().includes(q) ||
            (a.details || '').toLowerCase().includes(q) ||
            (a.location || '').toLowerCase().includes(q);
          if (!matchesSearch) return false;
        }

        if (statusFilter !== 'all') {
          const isUrgent = urgentAssetIds.has(a.id);
          const rol = getAssetRol(a);
          const isActive = trackingAssetId === a.id || Boolean(a.currentRoute);

          if (statusFilter === 'active' && !isActive) return false;
          if (statusFilter === 'critical' && !(rol < 30 || isUrgent)) return false;
          if (statusFilter === 'optimal' && (rol < 30 || isUrgent)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        let comp = 0;
        if (sortBy === 'name') comp = (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' });
        else if (sortBy === 'mileage') comp = (a.mileage || 0) - (b.mileage || 0);
        else if (sortBy === 'rol') comp = getAssetRol(a) - getAssetRol(b);
        else if (sortBy === 'plate') {
          const plateA = (a.licensePlate || a.serialNumber || 'ZZZ').trim();
          const plateB = (b.licensePlate || b.serialNumber || 'ZZZ').trim();
          comp = plateA.localeCompare(plateB, undefined, { numeric: true, sensitivity: 'base' });
        }
        return sortDir === 'asc' ? comp : -comp;
      });
  }, [assets, locationFilter, searchTerm, statusFilter, urgentAssetIds, trackingAssetId, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAssets.length / pageSize));
  const paginatedAssets = useMemo(
    () => filteredAssets.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filteredAssets, currentPage, pageSize]
  );

  const {
    totalAssets,
    urgentCount,
    criticalUnitsCount,
    upcomingServicesCount,
    activeGpsCount,
    optimalUnitsCount,
    healthScore,
    avgFleetRol,
    totalGallonsReal,
    totalInvestmentReal
  } = useMemo(() => {
    const total = assets.length;
    const urgent = reminders.filter(r => r.status === 'urgent').length;
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    let critical = 0;
    let upcoming = 0;
    let activeGps = 0;
    let rolSum = 0;
    let gallons = 0;
    let investment = 0;

    for (const a of assets) {
      const rol = getAssetRol(a);
      rolSum += rol;
      const isUrgent = urgentAssetIds.has(a.id);
      if (rol < 30 || isUrgent) critical++;

      let isUpcoming = isUrgent || rol < 40;
      if (!isUpcoming && a.nextMaintenanceDate) {
        const dueMs = new Date(`${String(a.nextMaintenanceDate).slice(0, 10)}T23:59:59`).getTime();
        if (!Number.isNaN(dueMs) && (dueMs - now) <= fourteenDaysMs) isUpcoming = true;
      }
      if (isUpcoming) upcoming++;

      if (trackingAssetId === a.id || Boolean(a.currentRoute)) activeGps++;

      const assetGallons = (a.fuelLogs || []).reduce((s, log) => s + (log.gallons || 0), 0);
      gallons += assetGallons > 0 ? assetGallons : ((a.mileage || 0) / 12);

      const assetPrice = (a.fuelLogs || []).reduce((s, log) => s + (log.price || 0), 0);
      const price = a.fuelType === 'gas91' ? fuelPrices.gas91 : a.fuelType === 'gas95' ? fuelPrices.gas95 : fuelPrices.diesel;
      investment += assetPrice > 0 ? assetPrice : (((a.mileage || 0) / 12) * price);
    }

    return {
      totalAssets: total,
      urgentCount: urgent,
      criticalUnitsCount: critical,
      upcomingServicesCount: upcoming,
      activeGpsCount: activeGps,
      optimalUnitsCount: Math.max(0, total - critical),
      healthScore: total > 0 ? Math.round(((total - urgent) / total) * 100) : 100,
      avgFleetRol: total > 0 ? Math.round(rolSum / total) : 100,
      totalGallonsReal: gallons,
      totalInvestmentReal: investment
    };
  }, [assets, reminders, urgentAssetIds, trackingAssetId, fuelPrices]);

  const fleetEfficiency = healthScore;

  // Auditoría Profesional Excel y CSV
  const handleExportFleet = (format: 'xlsx' | 'csv' = 'xlsx') => {
    if (filteredAssets.length === 0) {
      toast.error("No hay unidades para exportar con los filtros actuales.");
      return;
    }

    const exportRows = filteredAssets.map((a, idx) => {
      const rol = getAssetRol(a);
      const nextKm = (a.mileage || 0) + 5000;
      const isUrgent = reminders.some(r => r.assetId === a.id && r.status === 'urgent');
      return {
        'No.': idx + 1,
        'Unidad': a.name,
        'Placa': a.licensePlate || 'N/A',
        'Modelo / Detalles': a.details || 'N/A',
        'Conductor Asignado': a.driverName || 'Sin Conductor',
        'Sede Operativa': a.location || 'Sede Principal',
        'Odómetro Actual (Km)': a.mileage || 0,
        'Sensor Virtual ROL (%)': rol,
        'Próximo Servicio (Km)': nextKm,
        'Estado de Salud': isUrgent || rol < 30 ? 'CRÍTICO' : 'ÓPTIMO',
        'Tipo Combustible': a.fuelType === 'gas91' ? 'Gasolina 91' : a.fuelType === 'gas95' ? 'Gasolina 95' : 'Diesel',
        'GPS Latitud': a.latitude || 'N/A',
        'GPS Longitud': a.longitude || 'N/A',
        'Último Mantenimiento': a.lastMaintenanceDate || 'N/A',
        'Próximo Mantenimiento': a.nextMaintenanceDate || 'N/A'
      };
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Auditoria_Flota");
    const dateStr = new Date().toISOString().split('T')[0];

    if (format === 'csv') {
      const csvStr = XLSX.utils.sheet_to_csv(ws);
      const blob = new Blob([csvStr], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.setAttribute("download", `Auditoria_Flota_Mantech_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success("Auditoría de flota exportada a CSV.");
    } else {
      downloadWorkbookAsExcel(wb, `Auditoria_Flota_Mantech_${dateStr}.xlsx`);
      toast.success("Auditoría de flota exportada a Excel (.xlsx).");
    }
  };

  const handleExportFuelReport = () => {
    const fuelRows = assets.map((a, idx) => {
      const gallons = (a.mileage || 0) / 12;
      const price = a.fuelType === 'gas91' ? fuelPrices.gas91 : a.fuelType === 'gas95' ? fuelPrices.gas95 : fuelPrices.diesel;
      const cost = gallons * price;
      return {
        'No.': idx + 1,
        'Unidad': a.name,
        'Placa': a.licensePlate || 'N/A',
        'Conductor': a.driverName || 'No Asignado',
        'Tipo de Combustible': a.fuelType === 'gas91' ? 'Gasolina 91' : a.fuelType === 'gas95' ? 'Gasolina 95' : 'Diesel',
        'Kilometraje Acumulado': a.mileage || 0,
        'Consumo Est. (Gal)': Number(gallons.toFixed(1)),
        'Precio/Galón ($)': price,
        'Inversión Total ($)': Number(cost.toFixed(2)),
        'Rendimiento Base': '12 Km/Gal'
      };
    });

    const ws = XLSX.utils.json_to_sheet(fuelRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Costos_Combustible");
    const dateStr = new Date().toISOString().split('T')[0];
    downloadWorkbookAsExcel(wb, `Auditoria_Combustible_${dateStr}.xlsx`);
    toast.success("Reporte de combustible exportado a Excel.");
  };

  // --- LOCAL MODAL STATES (Para eliminar Toasts con fondo blanco) ---
  const [manualStopData, setManualStopData] = useState<{lat: number, lng: number} | null>(null);
  const [panicAsset, setPanicAsset] = useState<Asset | null>(null);

  const handleLocateMeOnMap = async () => {
    if (isLocatingUser) return;
    setIsLocatingUser(true);
    toast.loading("Obteniendo tu ubicación GPS...", { id: 'fleet-my-loc' });
    try {
      let lat: number | null = null;
      let lng: number | null = null;

      try {
        const pos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 10000
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } catch {
        if (typeof navigator !== 'undefined' && navigator.geolocation) {
          const browserPos = await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 10000,
              maximumAge: 10000
            });
          });
          lat = browserPos.coords.latitude;
          lng = browserPos.coords.longitude;
        }
      }

      if (lat !== null && lng !== null) {
        setUserCoords([lat, lng]);
        setMapSelectedAssetId(null);
        setUserLocFlyTrigger(t => t + 1);
        toast.success(`📍 Mi Ubicación activa (${lat.toFixed(4)}, ${lng.toFixed(4)})`, { id: 'fleet-my-loc', duration: 3000 });
      } else {
        toast.error("No se pudo obtener tu GPS. Verifica los permisos del navegador.", { id: 'fleet-my-loc' });
      }
    } catch {
      toast.error("Permiso de ubicación denegado o GPS desactivado.", { id: 'fleet-my-loc' });
    } finally {
      setIsLocatingUser(false);
    }
  };

  const handleGpsSync = () => {
    const gpsCount = assets.filter(a => a.latitude && a.longitude).length;
    setViewMode('map');
    setFitViewTrigger(t => t + 1);
    toast.success(
      gpsCount > 0
        ? `🛰️ Radar actualizado: ${gpsCount} unidad(es) con GPS activo.`
        : "🛰️ Enlace GPS listo. Registra coordenadas en tus unidades para verlas en el mapa.",
      { id: 'gps-sync-toast', duration: 3000 }
    );
  };

  const handleManualKmSave = (id: string) => {
    const val = Number(tempKm);
    if (!isNaN(val)) {
      onBulkUpdate?.([id], { mileage: val });
      setEditingKmId(null);
      toast.success("Km actualizado");
    }
  };

  const handleExportRoute = (asset: Asset) => {
    if (!asset.routeHistory || asset.routeHistory.length === 0) {
      toast.error("No hay datos de ruta para exportar.");
      return;
    }

    const data = asset.routeHistory.map((p, i) => ({
      'Punto': i + 1,
      'Latitud': p.lat,
      'Longitud': p.lng,
      'Fecha/Hora': new Date(p.timestamp).toLocaleString(),
      'Lugar': p.locationName || 'Rastreo Automático',
      'Estado': 'Verificado por GPS'
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Bitácora GPS");
    const dateStr = new Date().toISOString().split('T')[0];
    downloadWorkbookAsExcel(wb, `Ruta_${asset.name}_${dateStr}.xlsx`);
    toast.success("Reporte de ruta descargado.");
  };

  const handleAddCheckpoint = (asset: Asset) => {
    if (onAddCheckpoint) {
      onAddCheckpoint(asset);
    }
  };

  const PANAMA_FREQUENT_DESTINATIONS = [
    { name: 'Bodega Central Mantech', lat: 8.9833, lng: -79.5167 },
    { name: 'Puerto Balboa', lat: 8.9567, lng: -79.5667 },
    { name: 'Aeropuerto Tocumen (Carga)', lat: 9.0714, lng: -79.3834 },
    { name: 'Panamá Pacífico', lat: 8.9416, lng: -79.5997 },
    { name: 'Zona Libre de Colón', lat: 9.3547, lng: -79.8821 },
    { name: 'Centro Logístico Milla 8', lat: 9.0621, lng: -79.5213 }
  ];

  const handleLoadDemoRoute = (asset: Asset) => {
    const baseLat = asset.latitude || 8.9833;
    const baseLng = asset.longitude || -79.5167;
    const now = Date.now();

    const demoPoints = [
      {
        lat: baseLat,
        lng: baseLng,
        timestamp: new Date(now - 7200000).toISOString(),
        locationName: 'SALIDA DE BODEGA CENTRAL',
        type: 'checkpoint' as const
      },
      {
        lat: baseLat + 0.012,
        lng: baseLng + 0.018,
        timestamp: new Date(now - 3600000).toISOString(),
        locationName: 'ENTREGA CLIENTE (VÍA ESPAÑA)',
        type: 'checkpoint' as const
      },
      {
        lat: baseLat + 0.024,
        lng: baseLng + 0.035,
        timestamp: new Date(now).toISOString(),
        locationName: 'CENTRO LOGÍSTICO (COSTA DEL ESTE)',
        type: 'checkpoint' as const
      }
    ];

    onBulkUpdate?.([asset.id], { routeHistory: demoPoints });
    toast.success("Ruta de prueba de 3 paradas generada exitosamente.", { icon: '🚛' });
  };

  const handleAddFrequentDestination = (asset: Asset, dest: { name: string, lat: number, lng: number }) => {
    const newPoint = {
      lat: dest.lat,
      lng: dest.lng,
      timestamp: new Date().toISOString(),
      locationName: dest.name.toUpperCase(),
      type: 'checkpoint' as const
    };
    onBulkUpdate?.([asset.id], {
      routeHistory: [...(asset.routeHistory || []), newPoint]
    });
    toast.success(`Parada "${dest.name}" agregada a la ruta.`, { icon: '📍' });
  };

  const handleClearPlannedRoute = () => {
    setPlannedRoute([]);
    setRouteSteps([]);
    setEtaInfo(null);
    setUserCoords(null);
    setSelectedPointIndex(null);
  };

  useEffect(() => {
    handleClearPlannedRoute();
  }, [historyAssetId, viewMode]);

  const handleShowRouteToPoint = async (point: {lat: number, lng: number, timestamp: string}) => {
    // Si ya hay una ruta activa trazada hacia este punto, permitir alternar/quitarla
    if (plannedRoute.length > 0 && selectedPointIndex === -2) {
      handleClearPlannedRoute();
      toast.success("Guía de ruta desactivada.");
      return;
    }

    const loadingToast = toast.loading("Estableciendo enlace de navegación...");
    try {
      // 1. Obtener tu ubicación real con Timeout extendido y respaldo
      let uLat, uLng;
      try {
        const userPos = await Geolocation.getCurrentPosition({
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 5000
        });
        uLat = userPos.coords.latitude;
        uLng = userPos.coords.longitude;
      } catch (geoErr) {
        // Respaldo: Si falla tu GPS, usar la ubicación del camión como inicio de ruta
        const asset = assets.find(a => a.id === historyAssetId);
        if (asset?.latitude) {
          uLat = asset.latitude;
          uLng = asset.longitude;
          toast("Usando ubicación del camión como punto de partida.", { icon: '🚛' });
        } else {
          throw new Error("No se pudo obtener ninguna ubicación de inicio.");
        }
      }

      if (!uLat || !uLng) throw new Error("Coordenadas de inicio inválidas.");
      setUserCoords([uLat, uLng]);

      const asset = assets.find(a => a.id === historyAssetId);
      const allHistory = asset?.routeHistory || [];
      const checkpoints = allHistory
        .filter(p => p.type === 'checkpoint' && p.lat !== 0)
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

      // 2. Construir secuencia LIMPIA (Evitar Error 400 por puntos duplicados)
      let rawPoints = [{ lat: uLat, lng: uLng }];
      checkpoints.forEach(cp => {
        if (new Date(cp.timestamp).getTime() <= new Date(point.timestamp).getTime()) {
          rawPoints.push({ lat: cp.lat, lng: cp.lng });
        }
      });

      // Asegurar que el destino final esté presente
      rawPoints.push({ lat: point.lat, lng: point.lng });

      // FILTRO MAESTRO: Eliminar puntos duplicados consecutivos (Causa del Error 400)
      const uniquePoints: {lat: number, lng: number}[] = [];
      rawPoints.forEach(p => {
        if (uniquePoints.length === 0) {
          uniquePoints.push(p);
        } else {
          const last = uniquePoints[uniquePoints.length - 1];
          // Solo añadir si el punto es diferente al anterior (margen de 1 metro)
          const dist = L.latLng(p.lat, p.lng).distanceTo(L.latLng(last.lat, last.lng));
          if (dist > 1) {
            uniquePoints.push(p);
          }
        }
      });

      if (uniquePoints.length < 2) throw new Error("Trayecto demasiado corto");

      const waypoints = uniquePoints.map(p => `${p.lng},${p.lat}`).join(';');
      const url = `https://router.project-osrm.org/route/v1/driving/${waypoints}?overview=full&geometries=geojson&steps=true&language=es`;

      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`OSRM Error: ${res.status}`);
      }
      const data = await res.json();

      if (data.routes && data.routes[0]) {
        const route = data.routes[0];
        const coords = route.geometry.coordinates.map((c: any) => [c[1], c[0]] as [number, number]);

        setPlannedRoute(coords);
        const minutes = Math.round(route.duration / 60);
        const km = (route.distance / 1000).toFixed(1);
        const fuel = (parseFloat(km) / 12) * 3.85;

        const steps: any[] = [];
        route.legs.forEach((leg: any) => {
          leg.steps.forEach((step: any) => {
            if (step.maneuver.instruction) {
              steps.push({
                instruction: step.maneuver.instruction,
                distance: (step.distance / 1000).toFixed(1) + ' km'
              });
            }
          });
        });
        setRouteSteps(steps);
        setEtaInfo({ duration: `${minutes} min`, distance: `${km} km`, fuelCost: fuel.toFixed(2) });

        toast.success(`Guía Mantech activada: ${km} km`, { id: loadingToast });
        setSelectedPointIndex(-2);
        setFitViewTrigger(t => t + 1);
      }
    } catch (e: any) {
      console.error("Mantech Route Error:", e);
      toast.error("Error al trazar ruta. Usando conexión directa de respaldo.", { id: loadingToast });

      // Fallback Visual: Línea directa desde el camión al destino
      const asset = assets.find(a => a.id === historyAssetId);
      if (asset?.latitude && point.lat !== 0) {
        setPlannedRoute([[asset.latitude, asset.longitude || 0], [point.lat, point.lng]]);
        setSelectedPointIndex(-2);
        setFitViewTrigger(t => t + 1);
        const distM = L.latLng(asset.latitude, asset.longitude || 0).distanceTo(L.latLng(point.lat, point.lng));
        const kmVal = (distM / 1000).toFixed(1);
        setEtaInfo({ duration: "Conexión Directa", distance: `${kmVal} km`, fuelCost: ((parseFloat(kmVal) / 12) * 3.85).toFixed(2) });
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Fleet Navigation Tabs */}
      <div className="flex justify-between items-center flex-wrap gap-4">
        <div className="flex overflow-x-auto max-w-full no-scrollbar bg-[#1a1b20] p-1.5 rounded-2xl w-full sm:w-fit border border-[#474556]/30 shadow-inner gap-1">
          <button
            onClick={() => setActiveSubTab('fleet')}
            className={`shrink-0 whitespace-nowrap px-3.5 sm:px-6 py-2 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all ${activeSubTab === 'fleet' ? 'bg-[#5d3cfe] text-white shadow-sm' : 'text-[#c8c4d9] hover:text-white'}`}
          >
            Monitor de Flota
          </button>
          <button
            onClick={() => canUseFuelAudit ? setActiveSubTab('fuel') : toast.error("⚠️ Plan Profesional o Enterprise requerido para Auditoría de Combustible IA.")}
            className={`shrink-0 whitespace-nowrap px-3.5 sm:px-6 py-2 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${activeSubTab === 'fuel' ? 'bg-[#5d3cfe] text-white shadow-sm' : 'text-[#c8c4d9] hover:text-white'}`}
          >
            Control Combustible {!canUseFuelAudit && <Zap className="w-3 h-3 fill-amber-500 text-amber-500" />}
          </button>
          <button
            onClick={() => setActiveSubTab('radio')}
            className={`shrink-0 whitespace-nowrap px-3.5 sm:px-6 py-2 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${activeSubTab === 'radio' ? 'bg-[#5d3cfe] text-white shadow-sm' : 'text-[#c8c4d9] hover:text-white'}`}
          >
            Walkie-Talkie
          </button>
          <button
            onClick={() => mode === 'full' ? setActiveSubTab('api') : toast.error("⚠️ Plan Corporativo Requerido para acceso a API.")}
            className={`shrink-0 whitespace-nowrap px-3.5 sm:px-6 py-2 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${activeSubTab === 'api' ? 'bg-[#5d3cfe] text-white shadow-sm' : 'text-[#c8c4d9] hover:text-white'}`}
          >
            API Integración {mode !== 'full' && <Zap className="w-3 h-3 fill-amber-500 text-amber-500" />}
          </button>
          <button
            onClick={() => mode === 'full' ? setActiveSubTab('support') : toast.error("⚠️ Plan Corporativo Requerido para Gerente Dedicado.")}
            className={`shrink-0 whitespace-nowrap px-3.5 sm:px-6 py-2 rounded-xl text-[9px] sm:text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-2 ${activeSubTab === 'support' ? 'bg-[#5d3cfe] text-white shadow-sm' : 'text-[#c8c4d9] hover:text-white'}`}
          >
            Gerente Dedicado {mode !== 'full' && <Star className="w-3 h-3 fill-amber-500 text-amber-500" />}
          </button>
        </div>

        {mode === 'full' && (
          <button
            onClick={handleGpsSync}
            className="px-6 py-2.5 bg-[#52ffac] text-[#0d0e12] rounded-xl text-[10px] font-black uppercase flex items-center gap-2 hover:bg-[#45e69b] transition-all shadow-[0_0_20px_rgba(82,255,172,0.3)] active:scale-95"
          >
            <RefreshCw className="w-3.5 h-3.5 animate-spin-slow" /> Sincronizar GPS Satelital
          </button>
        )}
      </div>

      {activeSubTab === 'fleet' && (
        <>
          {/* Fleet Summary Header - Enterprise Telematics Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Total Fleet */}
            <div className="bg-gradient-to-br from-[#1c1d24] to-[#121317] rounded-[1.5rem] p-5 text-white border border-white/10 shadow-xl relative overflow-hidden group">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-[#c8c4d9]/70 leading-snug min-w-0">Flota Registrada</span>
                <div className="p-2 bg-[#5d3cfe]/20 text-[#5d3cfe] rounded-xl border border-[#5d3cfe]/30 shrink-0">
                  <Truck className="w-4 h-4" />
                </div>
              </div>
              <p className="text-3xl sm:text-4xl font-black tracking-tight mt-2">{totalAssets}</p>
              <div className="mt-3 flex items-center justify-between text-[10px] font-bold border-t border-white/5 pt-3">
                <div className="flex items-center gap-1.5 text-[#52ffac]">
                  <span className="w-2 h-2 rounded-full bg-[#52ffac] animate-pulse" />
                  <span>{activeGpsCount} en ruta activa</span>
                </div>
                <span className="text-white/40">{totalAssets - activeGpsCount} en base</span>
              </div>
            </div>

            {/* Card 2: Critical Maintenance */}
            <div
              onClick={() => {
                const nextFilter = statusFilter === 'critical' ? 'all' : 'critical';
                setStatusFilter(nextFilter);
                setCurrentPage(1);
                if (nextFilter === 'critical') {
                  if (viewMode === 'map' || viewMode === 'history') setViewMode('grid');
                  scrollToResults();
                }
              }}
              className={`cursor-pointer rounded-[1.5rem] p-5 border shadow-xl transition-all relative overflow-hidden group ${
                statusFilter === 'critical'
                  ? 'bg-rose-500/15 border-rose-500 ring-2 ring-rose-500/30'
                  : 'bg-gradient-to-br from-[#1c1d24] to-[#121317] border-white/10 hover:border-rose-500/40'
              }`}
            >
              <div className="flex justify-between items-start gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-rose-400 leading-snug min-w-0">Atención Crítica</span>
                <div className="p-2 bg-rose-500/20 text-rose-500 rounded-xl border border-rose-500/30 shrink-0">
                  <AlertCircle className="w-4 h-4" />
                </div>
              </div>
              <p className="text-3xl sm:text-4xl font-black tracking-tight text-rose-500 mt-2">{criticalUnitsCount}</p>
              <div className="mt-3 flex items-center justify-between gap-2 text-[10px] font-bold border-t border-white/5 pt-3">
                <span className="text-rose-400/80 leading-snug">ROL &lt; 30% o mtto pendiente</span>
                <span className="text-[9px] uppercase px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-black shrink-0">
                  {statusFilter === 'critical' ? 'Filtrando ✕' : 'Ver'}
                </span>
              </div>
            </div>

            {/* Card 3: ROL Health Score */}
            <div className="bg-gradient-to-br from-[#1c1d24] to-[#121317] rounded-[1.5rem] p-5 text-white border border-white/10 shadow-xl relative overflow-hidden">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-[#c8c4d9]/70 leading-snug min-w-0">Salud de Flota (ROL)</span>
                <div className={`p-2 rounded-xl border shrink-0 ${avgFleetRol >= 80 ? 'bg-[#52ffac]/20 text-[#52ffac] border-[#52ffac]/30' : avgFleetRol >= 50 ? 'bg-amber-500/20 text-amber-500 border-amber-500/30' : 'bg-rose-500/20 text-rose-500 border-rose-500/30'}`}>
                  <Activity className="w-4 h-4" />
                </div>
              </div>
              <div className="flex items-baseline gap-2 mt-2">
                <p className={`text-3xl sm:text-4xl font-black tracking-tight ${avgFleetRol >= 80 ? 'text-[#52ffac]' : avgFleetRol >= 50 ? 'text-amber-500' : 'text-rose-500'}`}>
                  {avgFleetRol}%
                </p>
                <span className="text-xs font-bold text-white/40 uppercase">Promedio</span>
              </div>
              <div className="mt-3 space-y-1.5 border-t border-white/5 pt-3">
                <div className="w-full bg-[#0d0e12] h-2 rounded-full overflow-hidden border border-white/5">
                  <div
                    className={`h-full transition-all duration-1000 ${avgFleetRol >= 80 ? 'bg-[#52ffac]' : avgFleetRol >= 50 ? 'bg-amber-500' : 'bg-rose-500'}`}
                    style={{ width: `${avgFleetRol}%` }}
                  />
                </div>
                <div className="flex justify-between text-[9px] font-mono text-white/40">
                  <span>Desgaste Operativo</span>
                  <span>{optimalUnitsCount} en estado óptimo</span>
                </div>
              </div>
            </div>

            {/* Card 4: Projected Services & Audit Export */}
            <div className="bg-gradient-to-br from-[#1c1d24] to-[#121317] rounded-[1.5rem] p-5 text-white border border-white/10 shadow-xl relative overflow-hidden flex flex-col justify-between">
              <div>
                <div className="flex justify-between items-start gap-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[#c7bfff] leading-snug min-w-0">Auditoría Logística</span>
                  <div className="p-2 bg-[#5d3cfe]/20 text-[#5d3cfe] rounded-xl border border-[#5d3cfe]/30 shrink-0">
                    <Download className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-3xl sm:text-4xl font-black tracking-tight text-[#c7bfff] mt-2">
                  {upcomingServicesCount}
                </p>
                <p className="text-[10px] font-bold text-white/50 uppercase mt-0.5">Servicios próximos a vencer</p>
              </div>

              <div className="mt-3 pt-3 border-t border-white/5 flex items-center gap-2">
                <button
                  onClick={() => handleExportFleet('xlsx')}
                  className="flex-1 py-2 px-3 bg-white/10 hover:bg-white/20 text-white rounded-xl text-[9px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-95 border border-white/10"
                  title="Descargar Auditoría en Excel"
                >
                  <FileText className="w-3 h-3 text-[#52ffac]" /> Excel (.xlsx)
                </button>
                <button
                  onClick={() => handleExportFleet('csv')}
                  className="py-2 px-3 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white rounded-xl text-[9px] font-black uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-95 border border-white/5"
                  title="Descargar Datos en CSV"
                >
                  CSV
                </button>
              </div>
            </div>
          </div>

          {/* Fleet Controls Bar: Search, Filters, Sorter, Batch Actions, View Mode */}
          <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 p-4 shadow-xl space-y-4">
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              {/* Search bar with clear button */}
              <div className="flex-1 relative min-w-[260px]">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#c8c4d9]" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Buscar por placa, unidad, marca, sede o conductor..."
                  className="w-full pl-10 pr-9 py-2.5 bg-[#121317] border border-[#474556]/40 rounded-xl text-xs font-bold outline-none focus:ring-2 focus:ring-[#5d3cfe] text-white placeholder:text-white/30"
                />
                {searchTerm && (
                  <button
                    onClick={() => { setSearchTerm(''); setCurrentPage(1); }}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-white/40 hover:text-white transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Status Filter Chips */}
              <div className="flex flex-wrap items-center gap-1.5 py-0.5">
                <button
                  onClick={() => { setStatusFilter('all'); setCurrentPage(1); }}
                  className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all shrink-0 border ${
                    statusFilter === 'all'
                      ? 'bg-white text-black border-white shadow-md'
                      : 'bg-[#121317] text-[#c8c4d9] border-[#474556]/40 hover:border-white/30'
                  }`}
                >
                  Todos ({totalAssets})
                </button>
                <button
                  onClick={() => { setStatusFilter('active'); setCurrentPage(1); }}
                  className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all shrink-0 flex items-center gap-1.5 border ${
                    statusFilter === 'active'
                      ? 'bg-[#52ffac] text-black border-[#52ffac] shadow-md shadow-[#52ffac]/20'
                      : 'bg-[#121317] text-[#c8c4d9] border-[#474556]/40 hover:border-[#52ffac]/40'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#52ffac]" />
                  En Ruta ({activeGpsCount})
                </button>
                <button
                  onClick={() => { setStatusFilter('optimal'); setCurrentPage(1); }}
                  className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all shrink-0 border ${
                    statusFilter === 'optimal'
                      ? 'bg-emerald-500 text-black border-emerald-500 shadow-md'
                      : 'bg-[#121317] text-[#c8c4d9] border-[#474556]/40 hover:border-emerald-500/40'
                  }`}
                >
                  Óptimos ({optimalUnitsCount})
                </button>
                <button
                  onClick={() => {
                    setStatusFilter('critical');
                    setCurrentPage(1);
                    if (viewMode === 'map' || viewMode === 'history') setViewMode('grid');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all shrink-0 border ${
                    statusFilter === 'critical'
                      ? 'bg-rose-500 text-white border-rose-500 shadow-md shadow-rose-500/20'
                      : 'bg-[#121317] text-rose-400 border-rose-500/30 hover:border-rose-500/60'
                  }`}
                >
                  Críticos ({criticalUnitsCount})
                </button>
              </div>

              {/* Sorter and View Modes */}
              <div className="flex items-center gap-2 self-end lg:self-auto">
                <div className="flex items-center bg-[#121317] border border-[#474556]/40 rounded-xl px-2.5 py-1 gap-1.5 shadow-sm" title="Ordenar lista de unidades">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[#5d3cfe] shrink-0" />
                  <span className="text-[8px] font-black text-white/50 uppercase tracking-wider">Orden:</span>
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      const newSort = e.target.value as any;
                      setSortBy(newSort);
                      setCurrentPage(1);
                      const labels: any = { name: 'Nombre', mileage: 'Kilometraje', rol: 'Sensor ROL', plate: 'Placa' };
                      toast(`Ordenado por ${labels[newSort] || newSort}`, { icon: '↕️', duration: 1500 });
                    }}
                    className="bg-transparent text-white text-[9px] font-black uppercase outline-none py-1 pr-1 cursor-pointer hover:text-[#52ffac] transition-colors"
                  >
                    <option value="name" className="bg-[#121317] text-white">Nombre</option>
                    <option value="mileage" className="bg-[#121317] text-white">Kilometraje</option>
                    <option value="rol" className="bg-[#121317] text-white">Sensor ROL</option>
                    <option value="plate" className="bg-[#121317] text-white">Placa</option>
                  </select>
                  <button
                    onClick={() => {
                      const nextDir = sortDir === 'asc' ? 'desc' : 'asc';
                      setSortDir(nextDir);
                      setCurrentPage(1);
                      toast(`Dirección: ${nextDir === 'asc' ? 'Ascendente (A-Z)' : 'Descendente (Z-A)'}`, { icon: '↕️', duration: 1500 });
                    }}
                    className="p-1 hover:bg-white/10 rounded-lg transition-colors flex items-center justify-center"
                    title={`Dirección: ${sortDir === 'asc' ? 'Ascendente (A-Z, Menor a Mayor)' : 'Descendente (Z-A, Mayor a Menor)'}`}
                  >
                    <span className={`text-[8px] font-black uppercase px-1.5 py-0.5 rounded ${sortDir === 'asc' ? 'bg-[#52ffac]/20 text-[#52ffac]' : 'bg-[#5d3cfe]/20 text-[#5d3cfe]'}`}>
                      {sortDir === 'asc' ? 'A-Z' : 'Z-A'}
                    </span>
                  </button>
                </div>

                {/* View Mode Toggle */}
                <div className="bg-[#121317] p-1 rounded-xl flex border border-[#474556]/40 gap-0.5">
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`px-2.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-[9px] font-black uppercase ${viewMode === 'grid' ? 'bg-[#5d3cfe] text-white shadow' : 'text-[#c8c4d9] hover:text-white'}`}
                    title="Vista Cuadrícula"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Tarjetas</span>
                  </button>
                  <button
                    onClick={() => setViewMode('table')}
                    className={`px-2.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-[9px] font-black uppercase ${viewMode === 'table' ? 'bg-[#5d3cfe] text-white shadow' : 'text-[#c8c4d9] hover:text-white'}`}
                    title="Vista Lista Tabla"
                  >
                    <List className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Lista</span>
                  </button>
                  <button
                    onClick={() => { setViewMode('map'); setFitViewTrigger(t => t + 1); }}
                    className={`px-2.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 text-[9px] font-black uppercase ${viewMode === 'map' ? 'bg-[#5d3cfe] text-white shadow' : 'text-[#c8c4d9] hover:text-white'}`}
                    title="Mapa en Vivo"
                  >
                    <Globe className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Mapa</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Secondary Toolbar: Batch Actions, Excel Carga, Location Filter */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#474556]/20">
              <div className="flex flex-wrap items-center gap-2">
                {filteredAssets.length > 0 && (
                  <button
                    onClick={() => {
                      const allIds = filteredAssets.map(a => a.id);
                      if (selectedIds.length === allIds.length && allIds.length > 0) {
                        setSelectedIds([]);
                      } else {
                        setSelectedIds(allIds);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-wider border transition-all flex items-center gap-1.5 ${
                      selectedIds.length > 0
                        ? 'bg-[#5d3cfe]/20 border-[#5d3cfe] text-white shadow-sm'
                        : 'bg-[#121317] border-[#474556]/40 text-[#c8c4d9] hover:border-white/30'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#52ffac]" />
                    {selectedIds.length > 0 ? `Deseleccionar (${selectedIds.length})` : `Seleccionar Lote (${filteredAssets.length})`}
                  </button>
                )}

                {selectedIds.length > 0 && (
                  <div className="flex items-center gap-2 animate-fade-in">
                    <button
                      onClick={() => {
                        openModal('confirmation', {
                          confTitle: "Mantenimiento Masivo",
                          confMessage: `¿Deseas confirmar el mantenimiento masivo para ${selectedIds.length} equipos? Se actualizará la fecha de último servicio a hoy.`,
                          confType: 'success',
                          onConfConfirm: () => {
                            onBulkUpdate?.(selectedIds, { lastMaintenanceDate: new Date().toISOString().split('T')[0] });
                            setSelectedIds([]);
                          }
                        });
                      }}
                      className="px-3.5 py-1.5 bg-[#52ffac] text-black text-[9px] font-black rounded-xl uppercase shadow-md shadow-[#52ffac]/20 active:scale-95 transition-all"
                    >
                      Mttos ({selectedIds.length})
                    </button>
                    <button
                      onClick={() => {
                        openModal('confirmation', {
                          confTitle: "ELIMINACIÓN CRÍTICA",
                          confMessage: `⚠️ ADVERTENCIA: ¿Seguro que deseas ELIMINAR ${selectedIds.length} unidades permanentemente del sistema? Esta acción no se puede deshacer.`,
                          confType: 'danger',
                          onConfConfirm: () => {
                            onBulkDelete?.(selectedIds);
                            setSelectedIds([]);
                          }
                        });
                      }}
                      className="px-3.5 py-1.5 bg-rose-600 text-white text-[9px] font-black rounded-xl uppercase shadow-md shadow-rose-600/20 flex items-center gap-1.5 hover:bg-rose-700 transition-all active:scale-95"
                    >
                      <Trash2 className="w-3 h-3" /> Eliminar ({selectedIds.length})
                    </button>
                  </div>
                )}
              </div>

              {/* Location Chips + Excel Bulk Upload */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-1 overflow-x-auto no-scrollbar py-0.5">
                  {['Todas', 'Panamá Centro', 'Colón', 'Chiriquí', 'Chorrera'].map(loc => (
                    <button
                      key={loc}
                      onClick={() => { setLocationFilter(loc); setCurrentPage(1); }}
                      className={`px-3 py-1 rounded-full border text-[8px] font-black uppercase transition-all shrink-0 ${
                        locationFilter === loc
                          ? 'bg-white text-black border-white shadow-sm'
                          : 'bg-[#121317] text-[#c8c4d9] border-[#474556]/30 hover:border-white/30'
                      }`}
                    >
                      <Globe className="w-2.5 h-2.5 mr-1 inline opacity-60" /> {loc}
                    </button>
                  ))}
                </div>

                {canBulkUpload && (
                  <div className="flex items-center gap-1.5 border-l border-[#474556]/30 pl-2">
                    <button
                      onClick={() => {
                        const templateData = [
                          { 'MARCA_UNIDAD': 'FREIGHTLINER', 'MODELO_DETALLES': 'M2 106', 'PLACA': 'CP-0000', 'KILOMETRAJE_ACTUAL': 5000, 'SEDE': 'PANAMA CENTRO' }
                        ];
                        const ws = XLSX.utils.json_to_sheet(templateData);
                        const wb = XLSX.utils.book_new();
                        XLSX.utils.book_append_sheet(wb, ws, "Plantilla");
                        downloadWorkbookAsExcel(wb, "PLANTILLA_CARGA_MASIVA.xlsx");
                        toast.success("Plantilla descargada.");
                      }}
                      className="px-3 py-1.5 bg-white/5 border border-white/10 text-white rounded-xl text-[8px] font-black uppercase hover:bg-white/10 transition-all flex items-center gap-1.5"
                      title="Descargar Plantilla Excel"
                    >
                      <Download className="w-3 h-3" /> Plantilla
                    </button>

                    <button
                      onClick={() => document.getElementById('bulk-upload-input')?.click()}
                      className="px-3 py-1.5 bg-[#5d3cfe] text-white rounded-xl text-[9px] font-black uppercase flex items-center gap-1.5 hover:brightness-110 transition-all shadow-md shadow-[#5d3cfe]/20"
                    >
                      <Plus className="w-3 h-3" /> Carga Masiva
                    </button>
                    <input
                      type="file"
                      id="bulk-upload-input"
                      className="hidden"
                      accept=".xlsx, .xls, .csv"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = (evt) => {
                          try {
                            const bstr = evt.target?.result;
                            const wb = XLSX.read(bstr, { type: 'binary' });
                            const wsname = wb.SheetNames[0];
                            const ws = wb.Sheets[wsname];
                            const data = XLSX.utils.sheet_to_json(ws);

                            const processed = data.map((item: any) => ({
                              name: String(item.MARCA_UNIDAD || 'UNIDAD NUEVA').toUpperCase(),
                              type: 'car',
                              details: String(item.MODELO_DETALLES || 'MODELO BASE').toUpperCase(),
                              licensePlate: String(item.PLACA || '---').toUpperCase(),
                              mileage: Number(item.KILOMETRAJE_ACTUAL || 0),
                              location: String(item.SEDE || 'Sede Principal'),
                              lastMaintenanceDate: new Date().toISOString().split('T')[0],
                              nextMaintenanceDate: new Date(Date.now() + 90*24*60*60*1000).toISOString().split('T')[0],
                              routeHistory: []
                            }));

                            if (processed.length > 0) {
                              onBulkRegister?.(processed);
                              e.target.value = '';
                            }
                          } catch (err) {
                            toast.error("Error al procesar el archivo Excel.");
                          }
                        };
                        reader.readAsBinaryString(file);
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Active Filter Feedback Strip + Scroll Target */}
          <div ref={resultsSectionRef} className="scroll-mt-6 space-y-4">
          {(statusFilter !== 'all' || searchTerm.trim() !== '' || locationFilter !== 'Todas') && (
            <div className={`px-4 py-3 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
              statusFilter === 'critical'
                ? 'bg-rose-500/10 border-rose-500/40 text-rose-200'
                : 'bg-[#5d3cfe]/10 border-[#5d3cfe]/30 text-[#c7bfff]'
            }`}>
              <div className="flex items-center gap-2.5 text-xs font-bold">
                <Filter className="w-4 h-4 shrink-0" />
                <span>
                  {statusFilter === 'critical'
                    ? `Atención Crítica: mostrando ${filteredAssets.length} ${filteredAssets.length === 1 ? 'unidad' : 'unidades'} (ROL < 30% o mantenimiento pendiente)`
                    : statusFilter === 'active'
                      ? `En Ruta: mostrando ${filteredAssets.length} ${filteredAssets.length === 1 ? 'unidad' : 'unidades'}`
                      : statusFilter === 'optimal'
                        ? `Estado Óptimo: mostrando ${filteredAssets.length} ${filteredAssets.length === 1 ? 'unidad' : 'unidades'}`
                        : `Filtro activo: mostrando ${filteredAssets.length} de ${totalAssets} unidades`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {viewMode === 'map' && (
                  <button
                    onClick={() => setViewMode('grid')}
                    className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded-xl text-[9px] font-black uppercase tracking-wider transition-all"
                  >
                    Ver Tarjetas
                  </button>
                )}
                <button
                  onClick={() => {
                    setStatusFilter('all');
                    setSearchTerm('');
                    setLocationFilter('Todas');
                    setCurrentPage(1);
                  }}
                  className="px-3 py-1.5 bg-white text-black hover:bg-white/90 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all flex items-center gap-1"
                >
                  <X className="w-3 h-3" /> Quitar filtro
                </button>
              </div>
            </div>
          )}

          {/* View Mode Logic: Enterprise Telematics Live Map */}
          {viewMode === 'map' && (
            <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 overflow-hidden shadow-2xl h-[500px] sm:h-[600px] md:h-[640px] relative">
               <MapContainer
                  center={[8.9833, -79.5167]}
                  zoom={12}
                  style={{ height: '100%', width: '100%', background: '#0d0e12' }}
                  zoomControl={false}
                  attributionControl={false}
               >
                  <MapResizer />
                  <TileLayer
                    url={MAPBOX_DARK_URL}
                    attribution={MAPBOX_ATTRIBUTION}
                    tileSize={512}
                    zoomOffset={-1}
                    maxZoom={20}
                  />
                  {showTraffic && (
                    <TileLayer url="https://mt1.google.com/vt?lyrs=h@159000000,traffic|seconds_into_week:-1&style=3&x={x}&y={y}&z={z}" opacity={0.8} zIndex={1000} />
                  )}

                  {filteredAssets.map(asset => {
                    if (!asset.latitude || !asset.longitude) return null;
                    const rol = getAssetRol(asset);

                    return (
                      <Marker
                        key={asset.id}
                        position={[asset.latitude, asset.longitude]}
                        icon={getTruckIcon(asset.name, asset.licensePlate || '---')}
                      >
                         <Popup className="telematics-custom-popup">
                            <div className="p-3 min-w-[220px] max-w-[280px] bg-[#121317] text-white rounded-xl space-y-2.5">
                               <div className="flex justify-between items-start border-b border-white/10 pb-2">
                                  <div>
                                     <h4 className="text-xs font-black uppercase text-white tracking-tight">{asset.name}</h4>
                                     <p className="text-[9px] text-[#c8c4d9]/60 uppercase">{asset.details || 'Vehículo de Flota'}</p>
                                  </div>
                                  <span className="font-mono text-[9px] font-black text-[#52ffac] bg-black px-2 py-0.5 rounded border border-[#52ffac]/30">
                                     {asset.licensePlate || '---'}
                                  </span>
                                </div>

                                <div className="space-y-1 text-[9px]">
                                   <div className="flex justify-between text-white/70">
                                      <span>Conductor:</span>
                                      <span className="font-bold text-white uppercase">{asset.driverName || 'Sin Conductor'}</span>
                                   </div>
                                   <div className="flex justify-between text-white/70">
                                      <span>Sede:</span>
                                      <span className="font-bold text-white uppercase">{asset.location || 'Sede Principal'}</span>
                                   </div>
                                   <div className="flex justify-between text-white/70">
                                      <span>Odómetro:</span>
                                      <span className="font-mono font-bold text-white">{asset.mileage?.toLocaleString() || 0} Km</span>
                                   </div>
                                </div>

                                {/* ROL Wear Progress Bar */}
                                <div className="pt-1.5 border-t border-white/5 space-y-1">
                                   <div className="flex justify-between text-[8px] font-mono">
                                      <span className="text-white/50">Sensor Virtual (ROL)</span>
                                      <span className={`font-black ${rol < 30 ? 'text-rose-400' : 'text-[#52ffac]'}`}>{rol}%</span>
                                   </div>
                                   <div className="w-full bg-[#0d0e12] h-1.5 rounded-full overflow-hidden border border-white/10">
                                      <div
                                         className={`h-full ${rol < 30 ? 'bg-rose-500' : rol < 60 ? 'bg-amber-500' : 'bg-[#52ffac]'}`}
                                         style={{ width: `${rol}%` }}
                                      />
                                   </div>
                                </div>

                                {/* Popup Action Buttons */}
                                <div className="pt-2 border-t border-white/10 flex gap-1.5">
                                   <button
                                      onClick={() => {
                                         setHistoryAssetId(asset.id);
                                         setViewMode('history');
                                         setFitViewTrigger(t => t + 1);
                                      }}
                                      className="flex-1 py-1.5 bg-[#5d3cfe] hover:bg-[#4d2ee6] text-white rounded-lg text-[8px] font-black uppercase tracking-wider text-center transition-all"
                                   >
                                      Historial Ruta
                                   </button>
                                   <button
                                      onClick={() => openModal('engineeringReport', { asset })}
                                      className="py-1.5 px-2 bg-white/10 hover:bg-white/20 text-white rounded-lg text-[8px] font-black uppercase transition-all"
                                      title="Diagnóstico NASA MDM"
                                   >
                                      MDM
                                   </button>
                                </div>
                            </div>
                         </Popup>
                      </Marker>
                    );
                  })}

                  {/* Marcador de Mi Ubicación Actual en Mapa en Vivo */}
                  {userCoords && (
                    <Marker position={userCoords} icon={getUserIcon()} zIndexOffset={4500}>
                      <Popup>
                        <div className="text-xs font-black uppercase text-[#0d0e12]">Tu Ubicación Actual</div>
                        <div className="text-[10px] font-mono text-[#5d3cfe] font-bold">
                          {userCoords[0].toFixed(5)}, {userCoords[1].toFixed(5)}
                        </div>
                      </Popup>
                    </Marker>
                  )}

                  {/* Volar a Mi Ubicación cuando el usuario presiona "Mi Ubicación" */}
                  {userCoords && userLocFlyTrigger > 0 && (
                    <FlyToAsset lat={userCoords[0]} lng={userCoords[1]} trigger={userLocFlyTrigger} />
                  )}

                  {/* Fly camera to selected asset only when selection/trigger changes */}
                  {(() => {
                    const sel = filteredAssets.find(a => a.id === mapSelectedAssetId);
                    return sel && sel.latitude && sel.longitude ? (
                      <FlyToAsset lat={sel.latitude} lng={sel.longitude} trigger={flyTrigger} />
                    ) : null;
                  })()}

                  {/* Auto-Zoom a la sede seleccionada solo al cambiar locationFilter */}
                  {(() => {
                    const locations: Record<string, [number, number]> = {
                      'Panamá Centro': [8.9833, -79.5167],
                      'Colón': [9.35, -79.9],
                      'Chiriquí': [8.4333, -82.4333],
                      'Chorrera': [8.8803, -79.7833]
                    };
                    const center = locations[locationFilter];
                    return center ? <RecenterMap lat={center[0]} lng={center[1]} triggerKey={locationFilter} /> : null;
                  })()}

                  {/* Ajustar Vista en Mapa en Vivo (incluye unidades + tu ubicación si está activa) */}
                  <FitPointsController
                    points={[
                      ...filteredAssets
                        .filter(a => typeof a.latitude === 'number' && typeof a.longitude === 'number' && a.latitude !== 0)
                        .map(a => [a.latitude as number, a.longitude as number] as [number, number]),
                      ...(userCoords ? [userCoords] : [])
                    ]}
                    trigger={fitViewTrigger}
                  />

                  <CustomZoomControl
                    showTraffic={showTraffic}
                    onToggleTraffic={() => setShowTraffic(!showTraffic)}
                    onPanic={() => {
                      if (onOpenEmergencySOS) {
                        onOpenEmergencySOS();
                      } else {
                        const firstAsset = filteredAssets[0] || assets[0];
                        if (firstAsset) setPanicAsset(firstAsset);
                        else toast.error("Sin unidades registradas para activar SOS.");
                      }
                    }}
                  />
               </MapContainer>

               {/* Top-Left HUD Badge */}
               <div className="absolute top-4 left-4 z-[400] flex flex-col gap-2 pointer-events-none">
                  <div className="bg-[#121317]/95 px-4 py-2 rounded-xl border border-white/15 shadow-xl flex items-center gap-3 pointer-events-auto">
                     <div className="w-2.5 h-2.5 bg-[#52ffac] rounded-full shadow-[0_0_8px_#52ffac]" />
                     <div>
                        <span className="text-[10px] font-black text-white uppercase tracking-wider block leading-none">Sat-Link Telemetría</span>
                        <span className="text-[8px] font-mono text-[#52ffac] mt-0.5 block">
                          {filteredAssets.filter(a => a.latitude).length} unidades en radar{userCoords ? ' · Mi GPS activo' : ''}
                        </span>
                     </div>
                  </div>
               </div>

               {/* Botones Mi Ubicación + Ajustar Vista en Mapa en Vivo */}
               <div className="absolute bottom-5 left-5 z-[400] flex flex-wrap items-center gap-2">
                 <button
                   onClick={handleLocateMeOnMap}
                   disabled={isLocatingUser}
                   className="px-4 py-2.5 bg-[#52ffac] text-black rounded-xl shadow-xl hover:brightness-110 active:scale-95 transition-all flex items-center gap-2 font-black text-[10px] uppercase border-2 border-[#0d0e12] disabled:opacity-60"
                   title="Mostrar mi ubicación GPS actual en el mapa"
                 >
                   <Navigation className="w-4 h-4" /> {isLocatingUser ? 'Ubicando...' : 'Mi Ubicación'}
                 </button>
                 <button
                   onClick={() => {
                     setMapSelectedAssetId(null);
                     setFitViewTrigger(t => t + 1);
                   }}
                   className="px-4 py-2.5 bg-white text-black rounded-xl shadow-xl hover:bg-white/90 active:scale-95 transition-all flex items-center gap-2 font-black text-[10px] uppercase border-2 border-[#0d0e12]"
                   title="Encuadrar todas las unidades en el mapa"
                 >
                   <Maximize className="w-4 h-4" /> Ajustar Vista
                 </button>
               </div>

               {/* Collapsible Telematics Drawer on Right */}
               {mapDrawerOpen ? (
                  <div className="hidden sm:flex absolute top-4 right-4 bottom-4 w-72 md:w-80 bg-[#121317]/95 border border-white/15 rounded-2xl shadow-2xl z-[400] flex-col overflow-hidden">
                     <div className="p-3.5 bg-black/50 border-b border-white/10 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                           <Truck className="w-4 h-4 text-[#52ffac]" />
                           <span className="text-[10px] font-black uppercase text-white tracking-wider">Unidades ({filteredAssets.length})</span>
                        </div>
                        <button
                           onClick={() => setMapDrawerOpen(false)}
                           className="p-1 hover:bg-white/10 rounded text-white/50 hover:text-white transition-colors"
                           title="Ocultar Panel de Flota"
                        >
                           <X className="w-3.5 h-3.5" />
                        </button>
                     </div>

                     <div className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-1.5">
                        {filteredAssets.length === 0 ? (
                           <div className="p-6 text-center text-white/40 text-[10px]">
                              No hay unidades con los filtros seleccionados.
                           </div>
                        ) : (
                           filteredAssets.map(asset => {
                              const rol = getAssetRol(asset);
                              const isSelected = mapSelectedAssetId === asset.id;
                              const isTracking = trackingAssetId === asset.id;

                              return (
                                 <div
                                    key={asset.id}
                                    onClick={() => {
                                       setMapSelectedAssetId(asset.id);
                                       setFlyTrigger(t => t + 1);
                                       if (!asset.latitude) {
                                          toast("Esta unidad no tiene coordenadas GPS registradas.", { icon: '📍', id: 'no-gps-toast' });
                                       }
                                    }}
                                    className={`p-2.5 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                                       isSelected
                                          ? 'bg-[#5d3cfe]/20 border-[#5d3cfe] shadow-lg shadow-[#5d3cfe]/20'
                                          : 'bg-[#18191f]/90 border-white/5 hover:border-white/20 hover:bg-white/[0.04]'
                                    }`}
                                 >
                                    <div className="flex justify-between items-center">
                                       <span className="text-xs font-black text-white uppercase tracking-tight">{asset.name}</span>
                                       <span className="font-mono text-[9px] font-bold text-[#52ffac] bg-black/60 px-1.5 py-0.5 rounded border border-white/10">
                                          {asset.licensePlate || '---'}
                                       </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[9px] text-white/60">
                                       <span className="truncate max-w-[140px]">{asset.driverName || 'Sin Conductor'}</span>
                                       <span className={`font-mono font-bold ${rol < 30 ? 'text-rose-400' : 'text-[#52ffac]'}`}>ROL: {rol}%</span>
                                    </div>
                                    <div className="flex items-center justify-between text-[8px] text-white/40 pt-1 border-t border-white/5">
                                       <span>{asset.mileage?.toLocaleString() || 0} Km</span>
                                       <span className="flex items-center gap-1 text-[#c7bfff]">
                                          {isTracking && <span className="w-1.5 h-1.5 rounded-full bg-[#52ffac] animate-pulse" />}
                                          {asset.location || 'Sede Principal'}
                                       </span>
                                    </div>
                                 </div>
                              );
                           })
                        )}
                     </div>
                  </div>
               ) : (
                  <button
                     onClick={() => setMapDrawerOpen(true)}
                     className="hidden sm:flex absolute top-4 right-4 z-[400] px-3.5 py-2 bg-[#121317]/90 backdrop-blur-md border border-white/15 hover:border-white/30 rounded-xl text-white text-[9px] font-black uppercase tracking-wider items-center gap-2 shadow-2xl transition-all"
                  >
                     <Eye className="w-3.5 h-3.5 text-[#52ffac]" /> Ver Lista ({filteredAssets.length})
                  </button>
               )}
            </div>
          )}

          {/* View Mode Logic: Enterprise Table View */}
          {viewMode === 'table' && (
             <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 overflow-hidden shadow-2xl animate-fade-in flex flex-col">
                <div className="overflow-x-auto custom-scrollbar">
                   <table className="w-full text-left border-collapse min-w-[900px]">
                      <thead>
                         <tr className="bg-[#14151a] border-b border-[#474556]/30 text-[9px] font-black text-[#c8c4d9] uppercase tracking-wider">
                            <th className="p-4 w-12 text-center">
                               <input
                                  type="checkbox"
                                  checked={selectedIds.length > 0 && selectedIds.length === filteredAssets.length}
                                  onChange={(e) => setSelectedIds(e.target.checked ? filteredAssets.map(a => a.id) : [])}
                                  className="rounded border-[#474556]/50 bg-[#0d0e12] text-[#5d3cfe] focus:ring-0 cursor-pointer"
                               />
                            </th>
                            <th
                               onClick={() => {
                                  if (sortBy === 'name') setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                                  else { setSortBy('name'); setSortDir('asc'); }
                               }}
                               className="p-4 cursor-pointer hover:text-white transition-colors"
                            >
                               <div className="flex items-center gap-1.5">
                                  <span>Unidad / Modelo</span>
                                  {sortBy === 'name' && <ArrowUpDown className="w-3 h-3 text-[#5d3cfe]" />}
                               </div>
                            </th>
                            <th className="p-4 text-center">Conductor</th>
                            <th
                               onClick={() => {
                                  if (sortBy === 'plate') setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                                  else { setSortBy('plate'); setSortDir('asc'); }
                               }}
                               className="p-4 text-center cursor-pointer hover:text-white transition-colors"
                            >
                               <div className="flex items-center justify-center gap-1.5">
                                  <span>Placa</span>
                                  {sortBy === 'plate' && <ArrowUpDown className="w-3 h-3 text-[#5d3cfe]" />}
                               </div>
                            </th>
                            <th
                               onClick={() => {
                                  if (sortBy === 'mileage') setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                                  else { setSortBy('mileage'); setSortDir('asc'); }
                               }}
                               className="p-4 text-center cursor-pointer hover:text-white transition-colors"
                            >
                               <div className="flex items-center justify-center gap-1.5">
                                  <span>Odómetro (Km)</span>
                                  {sortBy === 'mileage' && <ArrowUpDown className="w-3 h-3 text-[#5d3cfe]" />}
                               </div>
                            </th>
                            <th
                               onClick={() => {
                                  if (sortBy === 'rol') setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
                                  else { setSortBy('rol'); setSortDir('asc'); }
                               }}
                               className="p-4 text-center cursor-pointer hover:text-white transition-colors"
                            >
                               <div className="flex items-center justify-center gap-1.5">
                                  <span>Sensor ROL (%)</span>
                                  {sortBy === 'rol' && <ArrowUpDown className="w-3 h-3 text-[#5d3cfe]" />}
                               </div>
                            </th>
                            <th className="p-4 text-center">Próximo Mtto</th>
                            <th className="p-4 text-center">Estado</th>
                            <th className="p-4 text-right pr-6">Acciones</th>
                         </tr>
                      </thead>
                      <tbody className="text-[11px] font-bold text-white divide-y divide-white/5">
                         {paginatedAssets.length === 0 ? (
                            <tr>
                               <td colSpan={9} className="p-12 text-center">
                                  <div className="flex flex-col items-center justify-center gap-3">
                                     <div className="p-4 rounded-2xl bg-white/5 text-white/40">
                                        <Search className="w-8 h-8" />
                                     </div>
                                     <p className="text-sm font-black uppercase text-white/80">No se encontraron unidades</p>
                                     <p className="text-xs text-white/40 max-w-sm">No existen vehículos que coincidan con los criterios de búsqueda o filtros seleccionados.</p>
                                     <button
                                        onClick={() => {
                                           setSearchTerm('');
                                           setStatusFilter('all');
                                           setLocationFilter('Todas');
                                           setCurrentPage(1);
                                        }}
                                        className="mt-2 px-4 py-2 bg-[#5d3cfe] hover:bg-[#4c2fd6] text-white rounded-xl text-[9px] font-black uppercase transition-all shadow-md shadow-[#5d3cfe]/20"
                                     >
                                        Restablecer Filtros
                                     </button>
                                  </div>
                               </td>
                            </tr>
                         ) : (
                            paginatedAssets.map((asset) => {
                               const nextKm = (asset.mileage || 0) + 5000;
                               const isUrgent = urgentAssetIds.has(asset.id);
                               const rol = getAssetRol(asset);
                               const isCritical = isUrgent || rol < 30;
                               const isTracking = trackingAssetId === asset.id;

                               return (
                                  <tr key={asset.id} className="hover:bg-white/[0.03] transition-colors group">
                                     <td className="p-4 text-center">
                                        <input
                                           type="checkbox"
                                           checked={selectedIds.includes(asset.id)}
                                           onChange={(e) => {
                                              if (e.target.checked) setSelectedIds([...selectedIds, asset.id]);
                                              else setSelectedIds(selectedIds.filter(id => id !== asset.id));
                                           }}
                                           className="rounded border-[#474556]/50 bg-[#0d0e12] text-[#5d3cfe] focus:ring-0 cursor-pointer"
                                        />
                                     </td>
                                     <td className="p-4">
                                        <div className="flex items-center gap-3">
                                           <div className={`p-2.5 rounded-xl border ${isCritical ? 'bg-rose-500/10 border-rose-500/30 text-rose-400' : 'bg-[#121317] border-white/10 text-[#c7bfff]'}`}>
                                              <Car className="w-4 h-4" />
                                           </div>
                                           <div>
                                              <p className="font-black uppercase tracking-tight text-white">{asset.name}</p>
                                              <p className="text-[9px] text-[#c8c4d9]/50 uppercase">{asset.details || 'Vehículo de Flota'}</p>
                                           </div>
                                        </div>
                                     </td>
                                     <td className="p-4 text-center">
                                        <div className="flex flex-col items-center">
                                           <span className="text-[10px] font-black text-white uppercase tracking-tight">{asset.driverName || 'Sin Conductor'}</span>
                                           <p className="text-[7px] text-[#52ffac] font-bold uppercase tracking-widest">{asset.location || 'Sede Principal'}</p>
                                        </div>
                                     </td>
                                     <td className="p-4 text-center font-mono font-bold tracking-wider text-[#52ffac]">
                                        <span className="bg-black/40 px-2 py-0.5 rounded border border-[#52ffac]/20">
                                           {asset.licensePlate || '---'}
                                        </span>
                                     </td>
                                     <td className="p-4 text-center font-black relative group/km">
                                        {editingKmId === asset.id ? (
                                           <input
                                              autoFocus
                                              type="number"
                                              className="w-24 bg-[#0d0e12] border-2 border-[#5d3cfe] rounded-lg px-2 py-1 text-center text-white font-mono text-xs outline-none"
                                              value={tempKm}
                                              onChange={(e) => setTempKm(e.target.value)}
                                              onBlur={() => handleManualKmSave(asset.id)}
                                              onKeyDown={(e) => e.key === 'Enter' && handleManualKmSave(asset.id)}
                                           />
                                        ) : (
                                           <div
                                              onClick={() => { setEditingKmId(asset.id); setTempKm(asset.mileage?.toString() || '0'); }}
                                              className="cursor-pointer hover:text-[#5d3cfe] transition-colors flex items-center justify-center gap-1.5"
                                              title="Clic para editar odómetro"
                                           >
                                              <span>{asset.mileage?.toLocaleString() || 0} Km</span>
                                              <Pencil className="w-3 h-3 opacity-0 group-hover/km:opacity-80 text-[#5d3cfe]" />
                                           </div>
                                        )}
                                     </td>
                                     <td className="p-4 text-center">
                                        <div className="flex flex-col items-center gap-1.5">
                                           <div className="flex items-center gap-1.5">
                                              <span className={`text-xs font-mono font-black ${rol < 30 ? 'text-rose-500' : rol < 60 ? 'text-amber-500' : 'text-[#52ffac]'}`}>
                                                 {rol}%
                                              </span>
                                              <Activity className={`w-3 h-3 ${rol < 30 ? 'text-rose-500 animate-pulse' : 'text-[#474556]'}`} />
                                           </div>
                                           <div className="w-16 bg-[#0d0e12] h-1.5 rounded-full overflow-hidden border border-white/10">
                                              <div
                                                 className={`h-full transition-all duration-700 ${rol < 30 ? 'bg-rose-500' : rol < 60 ? 'bg-amber-500' : 'bg-[#52ffac]'}`}
                                                 style={{ width: `${rol}%` }}
                                              />
                                           </div>
                                        </div>
                                     </td>
                                     <td className="p-4 text-center font-mono font-black text-[#c7bfff]">{nextKm.toLocaleString()} Km</td>
                                     <td className="p-4 text-center">
                                        <span className={`px-2.5 py-0.5 rounded-full text-[8px] font-black uppercase border ${
                                           isCritical
                                              ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                                              : 'bg-[#52ffac]/10 text-[#52ffac] border-[#52ffac]/30'
                                        }`}>
                                           {isCritical ? 'CRÍTICO' : 'ÓPTIMO'}
                                        </span>
                                     </td>
                                     <td className="p-4 text-right pr-6">
                                        <div className="flex gap-1.5 justify-end items-center">
                                           <button
                                              onClick={() => openModal('engineeringReport', { asset })}
                                              className="p-2 bg-white/5 text-[#5d3cfe] border border-[#5d3cfe]/20 hover:bg-[#5d3cfe] hover:text-white rounded-xl transition-all"
                                              title="Reporte NASA MDM-V4"
                                           >
                                              <Cpu className="w-3.5 h-3.5" />
                                           </button>
                                           <button
                                              onClick={() => { setHistoryAssetId(asset.id); setViewMode('history'); }}
                                              className="p-2 bg-[#121317] text-[#c7bfff] hover:bg-[#5d3cfe] hover:text-white rounded-xl transition-all border border-white/5"
                                              title="Timeline e Historial de Ruta"
                                           >
                                              <FileText className="w-3.5 h-3.5" />
                                           </button>
                                           <button
                                              onMouseDown={() => startRecording(asset.id)}
                                              onMouseUp={() => stopRecording(asset.id)}
                                              onMouseLeave={() => stopRecording(asset.id)}
                                              className={`p-2 rounded-xl transition-all relative ${transmittingId === asset.id ? 'bg-[#5d3cfe] text-white scale-110 shadow-lg shadow-[#5d3cfe]/30' : 'bg-indigo-500/10 text-indigo-400 hover:bg-indigo-500/20 border border-indigo-500/20'}`}
                                              title="Walkie-Talkie Push-to-Talk"
                                           >
                                              {transmittingId === asset.id ? <Volume2 className="w-3.5 h-3.5 animate-bounce" /> : <Radio className="w-3.5 h-3.5" />}
                                              {transmittingId === asset.id && (
                                                 <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
                                              )}
                                           </button>
                                           <button
                                              onClick={() => onStartGps?.(asset.id)}
                                              className={`p-2 rounded-xl transition-all border ${isTracking ? 'bg-rose-500 border-rose-500 text-white animate-pulse' : 'bg-[#121317] border-white/5 text-[#52ffac] hover:bg-[#52ffac] hover:text-black'}`}
                                              title={isTracking ? 'Detener GPS' : 'Iniciar GPS en Vivo'}
                                           >
                                              <MapPin className="w-3.5 h-3.5" />
                                           </button>
                                           <button
                                              onClick={() => onManageAsset?.(asset)}
                                              className="p-2 bg-white/5 hover:bg-white/10 text-white/70 hover:text-white rounded-xl transition-all border border-white/5"
                                              title="Gestionar Unidad"
                                           >
                                              <ChevronRight className="w-3.5 h-3.5" />
                                           </button>
                                        </div>
                                     </td>
                                  </tr>
                               );
                            })
                         )}
                      </tbody>
                   </table>
                </div>

                {/* Table Pagination Bar */}
                <div className="bg-[#14151a] p-4 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-[#474556]/30">
                   <p className="text-[10px] font-black text-white/50 uppercase tracking-widest">
                      Mostrando {paginatedAssets.length} de {filteredAssets.length} unidades (Pág. {currentPage} de {totalPages})
                   </p>
                   <div className="flex items-center gap-2">
                      <button
                         disabled={currentPage === 1}
                         onClick={() => { setCurrentPage(p => p - 1); }}
                         className="p-2 bg-[#121317] border border-[#474556]/40 rounded-xl text-white/70 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                         title="Página Anterior"
                      >
                         <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-[10px] font-mono font-black text-white px-3 py-1.5 bg-[#121317] rounded-xl border border-[#474556]/30">
                         {currentPage} / {totalPages}
                      </span>
                      <button
                         disabled={currentPage === totalPages}
                         onClick={() => { setCurrentPage(p => p + 1); }}
                         className="p-2 bg-[#121317] border border-[#474556]/40 rounded-xl text-white/70 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                         title="Página Siguiente"
                      >
                         <ChevronRight className="w-4 h-4" />
                      </button>
                   </div>
                </div>
             </div>
          )}

          {/* View Mode Logic: Enterprise Grid View */}
          {viewMode === 'grid' && (
            <div className="space-y-6 animate-fade-in">
              {paginatedAssets.length === 0 ? (
                <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 p-12 text-center">
                   <div className="flex flex-col items-center justify-center gap-3">
                      <div className="p-4 rounded-2xl bg-white/5 text-white/40">
                         <Search className="w-8 h-8" />
                      </div>
                      <p className="text-sm font-black uppercase text-white/80">No se encontraron unidades</p>
                      <p className="text-xs text-white/40 max-w-sm">No existen vehículos que coincidan con los criterios de búsqueda o filtros seleccionados.</p>
                      <button
                         onClick={() => {
                            setSearchTerm('');
                            setStatusFilter('all');
                            setLocationFilter('Todas');
                            setCurrentPage(1);
                         }}
                         className="mt-2 px-4 py-2 bg-[#5d3cfe] hover:bg-[#4c2fd6] text-white rounded-xl text-[9px] font-black uppercase transition-all shadow-md shadow-[#5d3cfe]/20"
                      >
                         Restablecer Filtros
                      </button>
                   </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {paginatedAssets.map((asset) => {
                    const isUrgent = urgentAssetIds.has(asset.id);
                    const rol = getAssetRol(asset);
                    const isCritical = isUrgent || rol < 30;
                    const isTracking = trackingAssetId === asset.id;
                    const criticalReason = rol < 30
                      ? `Sensor ROL crítico (${rol}%)`
                      : asset.nextMaintenanceDate
                        ? `Mantenimiento pendiente (${String(asset.nextMaintenanceDate).slice(0, 10)})`
                        : 'Mantenimiento urgente pendiente';

                    return (
                      <div
                        key={asset.id}
                        className={`bg-[#1f1f24] rounded-2xl border transition-all p-5 hover:shadow-2xl group relative overflow-hidden flex flex-col justify-between ${
                          isCritical
                            ? 'border-rose-500/50 bg-rose-500/5'
                            : 'border-[#474556]/30 hover:border-white/20'
                        }`}
                      >
                        <div>
                           {/* Card Top: Avatar and Status Badge */}
                           <div className="flex justify-between items-start mb-4">
                             <div className={`p-2.5 rounded-xl border ${isCritical ? 'bg-rose-500/20 text-rose-500 border-rose-500/30' : 'bg-[#5d3cfe]/20 text-[#c7bfff] border-[#5d3cfe]/30'}`}>
                               <Car className="w-5 h-5" />
                             </div>
                             <div className="flex flex-col items-end gap-1">
                               <span className={`text-[8px] font-black uppercase px-2.5 py-0.5 rounded-full border ${
                                 isCritical
                                   ? 'bg-rose-500/10 text-rose-500 border-rose-500/30'
                                   : 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/30'
                               }`}>
                                 {isCritical ? 'URGENTE' : 'ÓPTIMO'}
                               </span>
                               {asset.currentRoute && isTracking && (
                                  <div className="px-2 py-0.5 bg-[#52ffac] text-[#0d0e12] rounded-md text-[7px] font-black uppercase flex items-center gap-1 animate-pulse shadow-md">
                                     <Navigation className="w-2 h-2 fill-current" /> {asset.currentRoute}
                                  </div>
                               )}
                             </div>
                           </div>

                           <div className="flex justify-between items-start">
                             <div>
                               <h4 className="font-black text-white text-base tracking-tight uppercase">{asset.name}</h4>
                               <p className="text-[10px] text-[#c8c4d9]/60 uppercase mt-0.5">{asset.details || 'Vehículo de Flota'}</p>
                             </div>
                             <span className="font-mono text-[9px] font-bold text-[#52ffac] bg-black/50 px-2 py-0.5 rounded border border-[#52ffac]/20">
                               {asset.licensePlate || '---'}
                             </span>
                           </div>

                           <div className="flex items-center gap-1.5 px-2.5 py-1 bg-black/30 rounded-lg border border-white/5 my-3 w-fit">
                             <UserIcon className="w-3 h-3 text-[#5d3cfe]" />
                             <span className="text-[9px] font-black text-[#c8c4d9] uppercase">{asset.driverName || 'Sin Conductor'}</span>
                             <span className="text-white/20">·</span>
                             <span className="text-[8px] text-[#52ffac] font-bold uppercase">{asset.location || 'Sede Principal'}</span>
                           </div>

                           {isCritical && (
                             <div className="mb-3 px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center gap-2 text-[9px] font-black uppercase text-rose-300">
                               <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                               <span className="truncate">{criticalReason}</span>
                             </div>
                           )}

                           {/* Sensor Virtual ROL Progress Bar */}
                           <div className="mb-4 p-3 bg-black/40 rounded-xl border border-white/5 space-y-2">
                              <div className="flex justify-between items-center">
                                 <span className="text-[8px] font-black text-[#c8c4d9]/50 uppercase tracking-wider flex items-center gap-1">
                                    <Cpu className="w-3 h-3 text-[#5d3cfe]" /> Sensor Virtual (ROL)
                                 </span>
                                 <span className={`text-[10px] font-mono font-black ${rol < 30 ? 'text-rose-500' : rol < 60 ? 'text-amber-500' : 'text-[#52ffac]'}`}>
                                    {rol}%
                                 </span>
                              </div>
                              <div className="w-full bg-[#1a1b20] h-1.5 rounded-full overflow-hidden border border-white/5">
                                 <div
                                    className={`h-full transition-all duration-700 ${rol < 30 ? 'bg-rose-500' : rol < 60 ? 'bg-amber-500' : 'bg-[#52ffac]'}`}
                                    style={{ width: `${rol}%` }}
                                 />
                              </div>
                           </div>

                           {/* Mileage stats */}
                           <div className="grid grid-cols-2 gap-3 border-t border-[#474556]/20 pt-3">
                              <div>
                                 <p className="text-[8px] font-black text-[#c8c4d9]/40 uppercase tracking-widest">Odómetro</p>
                                 <p className="text-xs font-mono font-black text-white">{asset.mileage?.toLocaleString() || 0} Km</p>
                              </div>
                              <div>
                                 <p className="text-[8px] font-black text-[#c8c4d9]/40 uppercase tracking-widest">Próximo Mtto</p>
                                 <p className="text-xs font-mono font-black text-[#5d3cfe]">{( (asset.mileage || 0) + 5000 ).toLocaleString()} Km</p>
                              </div>
                           </div>
                        </div>

                        {/* Card Action Buttons */}
                        <div className="flex gap-1.5 mt-4 pt-3 border-t border-[#474556]/20">
                           <button
                             onClick={() => onStartGps?.(asset.id)}
                             className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-wider transition-all border ${
                               isTracking
                                 ? 'bg-rose-500 border-rose-500 text-white animate-pulse'
                                 : 'bg-[#121317] border-[#474556]/40 text-[#52ffac] hover:bg-[#52ffac] hover:text-black'
                             }`}
                           >
                             <MapPin className="w-3.5 h-3.5" />
                             {isTracking ? 'Finalizar' : 'Iniciar'}
                           </button>
                           <button
                             onClick={() => openModal('engineeringReport', { asset })}
                             className="p-2.5 bg-white/5 border border-[#5d3cfe]/20 text-[#5d3cfe] hover:bg-[#5d3cfe] hover:text-white rounded-xl transition-all"
                             title="Reporte NASA MDM-V4"
                           >
                              <Cpu className="w-3.5 h-3.5" />
                           </button>
                           <button
                             onClick={() => { setHistoryAssetId(asset.id); setViewMode('history'); }}
                             className="p-2.5 bg-[#121317] border border-[#474556]/40 text-[#c7bfff] hover:bg-[#5d3cfe] hover:text-white rounded-xl transition-all"
                             title="Historial de Ruta"
                           >
                              <FileText className="w-3.5 h-3.5" />
                           </button>
                           <button
                             onMouseDown={() => startRecording(asset.id)}
                             onMouseUp={() => stopRecording(asset.id)}
                             onMouseLeave={() => stopRecording(asset.id)}
                             className={`p-2.5 rounded-xl transition-all relative border ${
                               transmittingId === asset.id
                                 ? 'bg-[#5d3cfe] border-[#5d3cfe] text-white scale-105 shadow-lg shadow-[#5d3cfe]/30'
                                 : 'bg-indigo-500/10 border-indigo-500/20 text-indigo-400 hover:bg-indigo-600 hover:text-white'
                             }`}
                             title="Radio PTT"
                           >
                              {transmittingId === asset.id ? <Volume2 className="w-3.5 h-3.5 animate-bounce" /> : <Mic className="w-3.5 h-3.5" />}
                              {transmittingId === asset.id && (
                                <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
                              )}
                           </button>
                           <button
                             onClick={() => onManageAsset?.(asset)}
                             className="p-2.5 bg-[#121317] border border-[#474556]/40 text-white hover:bg-white/10 rounded-xl transition-all"
                             title="Administrar Unidad"
                           >
                              <ChevronRight className="w-3.5 h-3.5" />
                           </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Grid Pagination Bar */}
              <div className="bg-[#1f1f24] p-4 rounded-2xl flex items-center justify-between border border-[#474556]/30 shadow-xl">
                 <p className="text-[10px] font-black text-white/50 uppercase tracking-widest hidden sm:block">
                    Mostrando {paginatedAssets.length} de {filteredAssets.length} unidades
                 </p>
                 <div className="flex gap-2 w-full sm:w-auto justify-between sm:justify-end">
                    <button
                      disabled={currentPage === 1}
                      onClick={() => { setCurrentPage(p => p - 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                      className="p-2.5 bg-[#121317] border border-[#474556]/40 rounded-xl text-[#c8c4d9] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                      title="Página Anterior"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <div className="flex items-center px-4 bg-[#121317] border border-[#474556]/40 rounded-xl text-[10px] font-mono font-black text-white">
                      PÁGINA {currentPage} / {totalPages}
                    </div>
                    <button
                      disabled={currentPage === totalPages}
                      onClick={() => { setCurrentPage(p => p + 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                      className="p-2.5 bg-[#121317] border border-[#474556]/40 rounded-xl text-[#c8c4d9] hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                      title="Página Siguiente"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                 </div>
              </div>
            </div>
          )}

          {viewMode === 'history' && historyAssetId && (
            <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 overflow-hidden shadow-xl animate-fade-in flex flex-col lg:flex-row h-[600px]">
               <div className="flex-1 bg-[#0d0e12] relative min-h-[400px]">
                  {(() => {
                    const asset = assets.find(a => a.id === historyAssetId);
                    const history = asset?.routeHistory || [];
                    const validPoints = [...history].filter(p => p.lat !== 0).sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

                    const activePoint = selectedPointIndex !== null && selectedPointIndex >= 0
                      ? history[history.length - 1 - selectedPointIndex]
                      : validPoints.at(-1);

                    const initialCenter: [number, number] = [
                      activePoint?.lat || asset?.latitude || 8.9833,
                      activePoint?.lng || asset?.longitude || -79.5167
                    ];
                    const polylinePoints = validPoints.map(p => [p.lat, p.lng] as [number, number]);
                    const allHistoryFitPoints: [number, number][] = [
                      ...polylinePoints,
                      ...plannedRoute,
                      ...(asset?.latitude && asset?.longitude ? [[asset.latitude, asset.longitude] as [number, number]] : []),
                      ...(userCoords ? [userCoords] : [])
                    ];

                    return (
                      <div className="w-full h-full relative z-0 overflow-hidden rounded-l-[1.5rem]">
                        <MapContainer
                          center={initialCenter}
                          zoom={15}
                          scrollWheelZoom={true}
                          style={{ height: '100%', width: '100%', background: '#0d0e12' }}
                          zoomControl={false}
                          attributionControl={false}
                        >
                          <MapResizer />
                          <TileLayer
                            url={MAPBOX_DARK_URL}
                            attribution={MAPBOX_ATTRIBUTION}
                            tileSize={512}
                            zoomOffset={-1}
                            maxZoom={20}
                          />

                          {showTraffic && (
                            <TileLayer
                              url="https://mt1.google.com/vt?lyrs=h@159000000,traffic|seconds_into_week:-1&style=3&x={x}&y={y}&z={z}"
                              opacity={0.8}
                              zIndex={1000}
                            />
                          )}

                          {/* TRAZADO DE RUTA UNIFICADO (Visible desde el inicio) */}
                          <Polyline
                            positions={polylinePoints}
                            color="#52ffac"
                            weight={6}
                            opacity={1}
                            lineJoin="round"
                            dashArray="1, 10"
                          />
                          <Polyline
                            positions={polylinePoints}
                            color="#52ffac"
                            weight={2}
                            opacity={0.8}
                            lineJoin="round"
                          />

                          {/* RUTA PROYECTADA POR CALLES (NEÓN AZUL ULTRA-VISIBLE) */}
                          {plannedRoute.length > 0 && (
                            <>
                              <Polyline
                                positions={plannedRoute}
                                color="#00d2ff"
                                weight={12}
                                opacity={0.3}
                                lineJoin="round"
                              />
                              <Polyline
                                positions={plannedRoute}
                                color="#00d2ff"
                                weight={4}
                                opacity={1}
                                lineJoin="round"
                                dashArray="10, 5"
                              />
                            </>
                          )}

                          {/* Marcadores de Paradas (Banderitas) */}
                          {validPoints.map((p, i) => {
                            const isSelected = selectedPointIndex === (validPoints.length - 1 - i);
                            return p.type === 'checkpoint' && (
                              <Marker
                                key={`cp-${i}`}
                                position={[p.lat, p.lng]}
                                icon={getFlagIcon(p.locationName || 'Parada', isSelected)}
                                zIndexOffset={isSelected ? 2000 : 500}
                              >
                                <Popup>
                                  <div className="text-xs font-black uppercase text-[#0d0e12]">{p.locationName}</div>
                                  <div className="text-[10px] opacity-60 text-[#0d0e12]">{new Date(p.timestamp).toLocaleTimeString()}</div>
                                </Popup>
                              </Marker>
                            );
                          })}

                          {/* Marcador de Posición Actual (Camión) */}
                          {asset && asset.latitude && asset.longitude && (
                            <Marker
                              position={[asset.latitude, asset.longitude]}
                              icon={getTruckIcon(asset.name || 'Unidad', asset.licensePlate || '---')}
                              zIndexOffset={5000}
                            >
                              <Popup>
                                <div className="text-xs font-black uppercase text-[#0d0e12]">Unidad en Movimiento</div>
                                <div className="text-[10px] text-[#5d3cfe] font-bold">GPS Satelital Activo</div>
                              </Popup>
                            </Marker>
                          )}

                          {/* Marcador de tu Ubicación (Casa/Oficina) */}
                          {userCoords && (
                             <Marker position={userCoords} icon={getUserIcon()} zIndexOffset={4000}>
                                <Popup>
                                   <div className="text-xs font-black uppercase text-[#0d0e12]">Tu Ubicación Actual</div>
                                   <div className="text-[10px] opacity-60 text-[#0d0e12]">
                                     {userCoords[0].toFixed(5)}, {userCoords[1].toFixed(5)}
                                   </div>
                                </Popup>
                             </Marker>
                          )}
                          {userCoords && userLocFlyTrigger > 0 && (
                            <FlyToAsset lat={userCoords[0]} lng={userCoords[1]} trigger={userLocFlyTrigger} />
                          )}

                          <MapClickHandler onMapClick={async (lat, lng) => {
                            setManualStopData({ lat, lng });
                          }} />

                          {/* Solo recentrar cuando el usuario toca una parada específica del Timeline */}
                          {selectedPointIndex !== null && selectedPointIndex >= 0 && activePoint?.lat && activePoint?.lng && (
                            <RecenterMap lat={activePoint.lat} lng={activePoint.lng} triggerKey={selectedPointIndex} />
                          )}
                          {/* Controlador real de Ajustar Vista y Ruta Trazada */}
                          <FitPointsController
                            points={selectedPointIndex === -2 && plannedRoute.length > 0 ? plannedRoute : allHistoryFitPoints}
                            trigger={fitViewTrigger}
                          />
                          <CustomZoomControl
                            showTraffic={showTraffic}
                            onToggleTraffic={() => setShowTraffic(!showTraffic)}
                            onPanic={() => {
                              if (asset) setPanicAsset(asset);
                            }}
                          />
                        </MapContainer>

                        <MapActionButtons
                           onLocateMe={handleLocateMeOnMap}
                           isLocatingUser={isLocatingUser}
                           onAdjust={() => {
                             setSelectedPointIndex(null);
                             setFitViewTrigger(t => t + 1);
                           }}
                           hasPlannedRoute={plannedRoute.length > 0}
                           onClearPlannedRoute={() => {
                              handleClearPlannedRoute();
                              toast.success("Guía de ruta eliminada.");
                           }}
                           onClear={() => {
                              openModal('confirmation', {
                                confTitle: "Purgar Historial y Rutas",
                                confMessage: "¿Deseas eliminar todo el historial y limpiar los trazados de esta ruta? Esta acción es irreversible y afectará el análisis de ROI de la flota.",
                                confType: 'danger',
                                onConfConfirm: () => {
                                   onBulkUpdate?.([historyAssetId!], { routeHistory: [] });
                                   handleClearPlannedRoute();
                                   toast.success("Historial purgado y trazados limpiados.");
                                }
                              });
                           }}
                           hasPoints={validPoints.length > 0}
                        />

                        {isNight && (
                          <div className="absolute top-4 right-4 bg-[#5d3cfe]/40 backdrop-blur-md px-3 py-1.5 rounded-full border border-[#5d3cfe]/50 flex items-center gap-2 z-[400] shadow-2xl">
                             <div className="w-2 h-2 bg-[#5d3cfe] rounded-full animate-pulse shadow-[0_0_10px_#5d3cfe]"></div>
                             <span className="text-[8px] font-black text-white uppercase tracking-widest italic">Vigilancia Real Activa</span>
                          </div>
                        )}

                        {/* RADAR DE PROXIMIDAD INTELIGENTE (ALERTA DE ARRIBO) - TUCKED AT BOTTOM */}
                        {(() => {
                           const asset = assets.find(a => a.id === historyAssetId);
                           const history = asset?.routeHistory || [];
                           const lastCheck = history.filter(p => p.type === 'checkpoint').at(-1);
                           if (asset?.latitude && lastCheck) {
                              const dist = L.latLng(asset.latitude, asset.longitude || 0).distanceTo(L.latLng(lastCheck.lat, lastCheck.lng));
                              if (dist < 500) {
                                 return (
                                   <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-emerald-500 text-black px-4 py-1.5 rounded-full font-black text-[9px] uppercase shadow-2xl z-[1000] animate-pulse border border-black/20 flex items-center gap-2">
                                      <div className="w-1.5 h-1.5 bg-black rounded-full animate-ping"></div>
                                      Arribo Próximo: {lastCheck.locationName}
                                   </div>
                                 );
                              }
                           }
                           return null;
                        })()}

                        {activePoint?.type === 'checkpoint' && (
                          <div className="absolute top-12 left-1/2 -translate-x-1/2 bg-amber-500 text-[#0d0e12] px-4 py-1 rounded-full font-black text-[8px] uppercase shadow-lg z-[400] flex items-center gap-2 border border-black/10">
                             <Flag className="w-3 h-3 fill-current" /> {activePoint.locationName}
                          </div>
                        )}

                        {etaInfo && plannedRoute.length > 0 && (
                          <div className="absolute top-4 right-4 bg-[#121317]/95 backdrop-blur-xl text-white p-3.5 rounded-2xl shadow-2xl z-[500] animate-enter border border-[#00d2ff]/40 flex flex-col gap-2.5 min-w-[190px] max-w-[230px]">
                             <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                <div className="flex items-center gap-1.5">
                                   <div className="w-2 h-2 rounded-full bg-[#00d2ff] animate-ping" />
                                   <span className="text-[10px] font-black uppercase text-white tracking-wider">Vía en curso</span>
                                </div>
                                <button
                                   onClick={handleClearPlannedRoute}
                                   className="p-1 text-white/50 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
                                   title="Cerrar y Limpiar Guía"
                                >
                                   <X className="w-3.5 h-3.5" />
                                </button>
                             </div>

                             <div className="space-y-1.5 text-[9px]">
                                <div className="flex items-center justify-between text-white/70">
                                   <span className="flex items-center gap-1"><Clock className="w-3 h-3 text-[#00d2ff]" /> Tiempo:</span>
                                   <span className="font-bold text-white">{etaInfo.duration}</span>
                                </div>
                                <div className="flex items-center justify-between text-white/70">
                                   <span className="flex items-center gap-1"><Navigation className="w-3 h-3 text-[#00d2ff]" /> Distancia:</span>
                                   <span className="font-bold text-white">{etaInfo.distance}</span>
                                </div>
                                <div className="flex items-center justify-between text-white/70">
                                   <span className="flex items-center gap-1"><Fuel className="w-3 h-3 text-rose-400" /> Combustible:</span>
                                   <span className="font-bold text-rose-400 font-mono">${etaInfo.fuelCost}</span>
                                </div>
                             </div>

                             <button
                                onClick={handleClearPlannedRoute}
                                className="w-full py-1.5 bg-rose-600/20 hover:bg-rose-600 border border-rose-500/30 text-rose-300 hover:text-white rounded-xl text-[8px] font-black uppercase transition-all"
                             >
                                Limpiar Guía
                             </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* INDICADORES DE ESQUINA (LIMPIOS) */}
                  <div className="absolute top-4 left-4 flex flex-col gap-2 z-[400] pointer-events-none">
                    <div className="bg-black/80 backdrop-blur-md px-3 py-1.5 rounded-full border border-white/10 shadow-2xl flex items-center gap-2 w-fit">
                       <div className="w-1.5 h-1.5 bg-[#52ffac] rounded-full animate-ping"></div>
                       <p className="text-[7px] font-black text-white/80 uppercase tracking-[0.2em]">Sat-Link v4</p>
                    </div>
                  </div>

                  {/* BANNER GUÍA: CÓMO TRAZAR RUTA EN EL MAPA (Visible solo cuando no hay ruta trazada) */}
                  {plannedRoute.length === 0 && (
                    <div className="hidden sm:flex absolute top-4 left-1/2 -translate-x-1/2 z-[400] bg-[#121317]/90 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/15 shadow-2xl items-center gap-2.5 text-white pointer-events-auto">
                      <span className="w-2 h-2 rounded-full bg-[#52ffac] animate-ping shrink-0" />
                      <MapPin className="w-3.5 h-3.5 text-[#52ffac] shrink-0" />
                      <span className="text-[9px] font-bold tracking-wide whitespace-nowrap">
                        Haz clic en cualquier punto del mapa para fijar una parada
                      </span>
                    </div>
                  )}
               </div>

               <div className="w-full lg:w-[450px] bg-[#1a1b20] border-l border-[#474556]/30 flex flex-col shadow-2xl overflow-hidden">
                  <header className="px-4 py-3.5 border-b border-[#474556]/30 bg-[#1c1d24] space-y-3 shrink-0">
                     {/* Fila 1: Volver + Título completo + Conductor / Total */}
                     <div className="flex items-start gap-2.5 min-w-0">
                        <button
                          onClick={() => { handleClearPlannedRoute(); setViewMode('grid'); }}
                          className="p-2 bg-white/5 hover:bg-white/10 rounded-xl text-[#c8c4d9] hover:text-white transition-all shrink-0 mt-0.5"
                          title="Volver a la Flota"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                           <h4 className="text-sm font-black text-white uppercase tracking-tight leading-tight">
                             Timeline Logístico
                           </h4>
                           <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1">
                              <p className="text-[10px] text-[#52ffac] font-black uppercase tracking-wider leading-tight">
                                Conductor: {assets.find(a => a.id === historyAssetId)?.driverName || 'No Asignado'}
                              </p>
                              <span className="text-white/20">•</span>
                              <p className="text-[10px] text-[#00d2ff] font-black uppercase tracking-wider flex items-center gap-1 leading-tight">
                                 <Navigation className="w-3 h-3 shrink-0" /> Total: {
                                   (() => {
                                      const history = assets.find(a => a.id === historyAssetId)?.routeHistory || [];
                                      const checkpoints = history.filter(p => p.type === 'checkpoint');
                                      const totalMeters = checkpoints.reduce((acc, p, i, arr) => {
                                         if (i === 0) return 0;
                                         return acc + L.latLng(p.lat, p.lng).distanceTo(L.latLng(arr[i-1].lat, arr[i-1].lng));
                                      }, 0);
                                      return (totalMeters / 1000).toFixed(1);
                                   })()
                                 } KM
                              </p>
                           </div>
                        </div>
                     </div>

                     {/* Fila 2: Barra completa de 3 acciones sin cortes */}
                     <div className="grid grid-cols-3 gap-2">
                        <button
                          onClick={() => {
                            toast("Haz clic en el mapa de la izquierda para situar la parada.", { icon: '📍', duration: 4000, id: 'add-stop-hint' });
                          }}
                          className="py-2 px-2.5 bg-[#52ffac]/15 hover:bg-[#52ffac] text-[#52ffac] hover:text-black border border-[#52ffac]/30 rounded-xl transition-all flex items-center justify-center gap-1.5 active:scale-95"
                          title="Añadir Parada en el Mapa"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" />
                          <span className="text-[9px] font-black uppercase truncate">Parada</span>
                        </button>
                        <button
                          onClick={() => {
                             const history = assets.find(a => a.id === historyAssetId)?.routeHistory;
                             if (history && history.length > 0) {
                                const validPoints = history.filter(p => p.lat !== 0);
                                if (validPoints.length > 0) {
                                   const origin = `${validPoints[0].lat},${validPoints[0].lng}`;
                                   const destination = `${validPoints[validPoints.length-1].lat},${validPoints[validPoints.length-1].lng}`;
                                   const waypoints = validPoints.slice(1, -1).map(p => `${p.lat},${p.lng}`).join('|');
                                   const url = `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${destination}&waypoints=${waypoints}&travelmode=driving`;
                                   window.open(url, '_blank');
                                }
                             } else {
                                toast.error("Sin datos para trazar recorrido.");
                             }
                          }}
                          className="py-2 px-2.5 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500 hover:text-black border border-emerald-500/25 rounded-xl transition-all flex items-center justify-center gap-1.5 active:scale-95"
                          title="Ver Recorrido en Google Maps"
                        >
                           <Globe className="w-3.5 h-3.5 shrink-0" />
                           <span className="text-[9px] font-black uppercase truncate">Recorrido</span>
                        </button>
                        <button
                          onClick={() => { const asset = assets.find(a => a.id === historyAssetId); if (asset) handleExportRoute(asset); }}
                          className="py-2 px-2.5 bg-[#5d3cfe]/15 text-[#c7bfff] hover:bg-[#5d3cfe] hover:text-white border border-[#5d3cfe]/30 rounded-xl transition-all flex items-center justify-center gap-1.5 active:scale-95"
                          title="Exportar Bitácora a Excel"
                        >
                           <FileText className="w-3.5 h-3.5 shrink-0" />
                           <span className="text-[9px] font-black uppercase truncate">Excel</span>
                        </button>
                     </div>
                  </header>

                  <div className="flex-1 overflow-y-auto custom-scrollbar p-8 space-y-6">
                     {/* PANEL DE INSTRUCCIONES ESTILO GOOGLE MAPS (SOLO SI HAY RUTA) */}
                     {plannedRoute.length > 0 && routeSteps.length > 0 ? (
                       <div className="space-y-4 animate-enter">
                         <div className="flex items-center justify-between mb-6">
                            <h5 className="text-[#00d2ff] font-black uppercase text-xs tracking-widest flex items-center gap-2">
                               <Navigation className="w-4 h-4 fill-current" /> Instrucciones de Manejo
                            </h5>
                            <button
                              onClick={handleClearPlannedRoute}
                              className="text-[9px] font-black text-white/40 hover:text-white uppercase"
                            >
                               Volver al Timeline
                            </button>
                         </div>
                         {routeSteps.map((step, sIdx) => (
                           <div key={sIdx} className="flex gap-4 p-4 bg-white/5 rounded-2xl border border-white/10 group hover:bg-[#00d2ff]/10 transition-all">
                              <div className="w-8 h-8 rounded-full bg-[#0d0e12] border border-white/10 flex items-center justify-center text-[10px] font-black text-[#00d2ff]">
                                 {sIdx + 1}
                              </div>
                              <div className="flex-1">
                                 <p className="text-[11px] font-bold text-white leading-relaxed">{step.instruction}</p>
                                 <p className="text-[9px] font-black text-[#00d2ff] uppercase mt-1">En {step.distance}</p>
                              </div>
                           </div>
                         ))}
                       </div>
                     ) : (
                       assets.find(a => a.id === historyAssetId)?.routeHistory?.slice().reverse().map((point, idx, arr) => {
                         const isCheckpoint = point.type === 'checkpoint';
                         const isSelected = selectedPointIndex === idx;

                         // Identificadores de secuencia (El array está reversado: 0 es el último evento, arr.length-1 es el primero)
                         const isLastStop = idx === 0;
                         const isOrigin = idx === arr.length - 1;
                         const isBodega = point.locationName === 'SALIDA DE BODEGA';

                         let stayDuration = '';
                         let distanceLabel = '';
                         const prevPoint = arr[idx + 1]; // El punto anterior en el tiempo (siguiente en el array reversado)

                         if (isCheckpoint && idx < arr.length - 1 && prevPoint) {
                           const arrivalTime = new Date(point.timestamp).getTime();
                           const prevTime = new Date(prevPoint.timestamp).getTime();

                           const diff = Math.floor(Math.abs(arrivalTime - prevTime) / (1000 * 60));
                           if (diff > 0) {
                             const h = Math.floor(diff / 60);
                             const m = diff % 60;
                             stayDuration = h > 0 ? `${h}h ${m}m` : `${m} min`;
                           }

                           const dMeters = L.latLng(point.lat, point.lng).distanceTo(L.latLng(prevPoint.lat, prevPoint.lng));
                           if (dMeters > 5) {
                             distanceLabel = (dMeters / 1000).toFixed(1) + ' KM';
                           }
                         }

                         return (
                          <div
                            key={idx}
                            onClick={() => setSelectedPointIndex(idx)}
                            className="flex items-start gap-6 group relative cursor-pointer"
                          >
                             <div className="flex flex-col items-center">
                                <div className={`w-3.5 h-3.5 rounded-full z-10 transition-all ${isSelected ? 'bg-[#52ffac] scale-150 shadow-[0_0_15px_#52ffac]' : isBodega ? 'bg-white border-2 border-black scale-125' : isCheckpoint ? 'bg-amber-500 scale-125' : 'bg-[#474556]'}`}></div>
                                <div className="w-px h-20 bg-gradient-to-b from-[#474556]/50 to-transparent mt-1"></div>
                             </div>
                             <div className={`flex-1 p-5 rounded-[1.5rem] border transition-all ${isSelected ? 'border-[#52ffac] bg-[#52ffac]/5 shadow-xl' : isBodega ? 'bg-white/10 border-white/20' : isCheckpoint ? 'bg-amber-500/10 border-amber-500/30' : 'bg-[#121317] border-[#2a2b2f] group-hover:border-[#5d3cfe]/50 shadow-inner'}`}>
                                <div className="flex justify-between items-start">
                                   <div className="space-y-1">
                                      <div className="flex items-center gap-2 mb-1">
                                         {isOrigin && <span className="px-2 py-0.5 bg-white text-black text-[7px] font-black rounded uppercase">📍 Origen</span>}
                                         {isLastStop && !isOrigin && <span className="px-2 py-0.5 bg-[#52ffac] text-black text-[7px] font-black rounded uppercase animate-pulse">🏁 Última Parada</span>}
                                      </div>

                                      {isCheckpoint ? (
                                        <div className="flex flex-col gap-1">
                                          <p className={`text-xs font-black uppercase flex items-center gap-2 ${isBodega ? 'text-white' : 'text-amber-500'}`}>
                                            {isBodega ? <Building2 className="w-3 h-3" /> : <Flag className="w-3 h-3" />} {point.locationName}
                                          </p>
                                          <div className="flex flex-wrap gap-2 mt-1">
                                            {stayDuration && !isBodega && (<div className="flex items-center gap-1.5 px-2 py-0.5 bg-amber-500 text-[#0d0e12] rounded text-[7px] font-black w-fit uppercase"><Clock className="w-2 h-2" /> Estancia: {stayDuration}</div>)}
                                            {distanceLabel && (<div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#00d2ff] text-[#0d0e12] rounded text-[7px] font-black w-fit uppercase"><Navigation className="w-2 h-2 fill-current" /> Tramo: {distanceLabel}</div>)}
                                          </div>
                                        </div>
                                      ) : (
                                        <p className="text-[10px] font-black text-white">{point.lat.toFixed(4)}, {point.lng.toFixed(4)}</p>
                                      )}
                                      <p className="text-[8px] text-[#474556] font-bold uppercase tracking-widest">{new Date(point.timestamp).toLocaleTimeString()}</p>
                                   </div>
                                   <div
                                      onClick={(e) => {
                                         e.stopPropagation();
                                         handleShowRouteToPoint(point);
                                      }}
                                      className={`p-3 bg-[#00d2ff]/10 rounded-xl transition-all border border-[#00d2ff]/30 text-[#00d2ff] hover:bg-[#00d2ff] hover:text-black shadow-lg ${isSelected ? 'bg-[#00d2ff] text-black shadow-[0_0_20px_#00d2ff]' : ''}`}
                                      title="Trazar ruta por calles"
                                   >
                                      <Navigation className="w-4 h-4 fill-current" />
                                   </div>
                                </div>
                             </div>
                          </div>
                         );
                       })
                     )}
                     {(() => {
                        const currentAsset = assets.find(a => a.id === historyAssetId);
                        const hasNoHistory = !currentAsset?.routeHistory || currentAsset.routeHistory.length === 0;
                        if (!hasNoHistory) return null;

                        return (
                          <div className="py-6 px-2 text-center space-y-5 animate-enter">
                            <div className="w-16 h-16 rounded-3xl bg-gradient-to-tr from-[#5d3cfe]/20 to-[#52ffac]/20 border border-white/10 mx-auto flex items-center justify-center text-[#52ffac] shadow-xl">
                              <MapPin className="w-8 h-8 animate-bounce" />
                            </div>

                            <div className="space-y-1">
                              <h5 className="text-sm font-black text-white uppercase tracking-tight">Comienza a Trazar tu Ruta</h5>
                              <p className="text-[11px] text-[#c8c4d9]/70 max-w-xs mx-auto leading-relaxed">
                                Esta unidad no tiene paradas registradas hoy. Elige cómo deseas comenzar:
                              </p>
                            </div>

                            {/* Guía interactiva de 3 pasos */}
                            <div className="bg-[#121317] border border-white/10 rounded-2xl p-4 text-left space-y-2.5 shadow-inner">
                              <div className="flex items-start gap-2.5">
                                <span className="w-5 h-5 rounded-full bg-[#5d3cfe] text-white text-[9px] font-black flex items-center justify-center shrink-0 mt-0.5">1</span>
                                <p className="text-[10px] text-white/80 leading-snug"><strong className="text-white">Haz clic en el mapa</strong> de la izquierda en cualquier punto para fijar una parada o cliente.</p>
                              </div>
                              <div className="flex items-start gap-2.5">
                                <span className="w-5 h-5 rounded-full bg-[#52ffac] text-black text-[9px] font-black flex items-center justify-center shrink-0 mt-0.5">2</span>
                                <p className="text-[10px] text-white/80 leading-snug"><strong className="text-white">Asigna el nombre</strong> (ej: Bodega Central, Cliente VIP, Taller).</p>
                              </div>
                              <div className="flex items-start gap-2.5">
                                <span className="w-5 h-5 rounded-full bg-[#00d2ff] text-black text-[9px] font-black flex items-center justify-center shrink-0 mt-0.5">3</span>
                                <p className="text-[10px] text-white/80 leading-snug"><strong className="text-white">Presiona Navegar</strong> para ver la ruta por calles, kilometraje y costo de combustible.</p>
                              </div>
                            </div>

                            {/* Botones de Acción Inmediata */}
                            <div className="space-y-2.5 pt-1">
                              <button
                                onClick={() => {
                                  toast("Haz clic en cualquier punto del mapa para ubicar la parada.", { icon: '📍', duration: 4000 });
                                }}
                                className="w-full py-3 px-4 bg-[#52ffac] hover:bg-[#43e699] text-black rounded-xl font-black text-[10px] uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-[#52ffac]/20 transition-all active:scale-95"
                              >
                                <MapPin className="w-4 h-4" /> Marcar Parada en el Mapa
                              </button>

                              {currentAsset && (
                                <button
                                  onClick={() => handleLoadDemoRoute(currentAsset)}
                                  className="w-full py-2.5 px-4 bg-[#5d3cfe]/20 hover:bg-[#5d3cfe]/30 border border-[#5d3cfe]/40 text-white rounded-xl font-black text-[9px] uppercase tracking-wider flex items-center justify-center gap-2 transition-all active:scale-95"
                                >
                                  <Zap className="w-3.5 h-3.5 text-[#52ffac]" /> Cargar Ruta Sugerida (3 Paradas)
                                </button>
                              )}
                            </div>

                            {/* Destinos Clave de Panamá */}
                            {currentAsset && (
                              <div className="pt-3 border-t border-white/5 space-y-2 text-left">
                                <p className="text-[9px] font-black text-white/40 uppercase tracking-widest">O agregar destino frecuente con 1 clic:</p>
                                <div className="grid grid-cols-2 gap-1.5">
                                  {PANAMA_FREQUENT_DESTINATIONS.slice(0, 4).map(dest => (
                                    <button
                                      key={dest.name}
                                      onClick={() => handleAddFrequentDestination(currentAsset, dest)}
                                      className="py-1.5 px-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[8px] font-bold text-white/80 hover:text-white truncate text-left transition-all flex items-center gap-1.5"
                                      title={dest.name}
                                    >
                                      <Plus className="w-3 h-3 text-[#52ffac] shrink-0" />
                                      <span className="truncate">{dest.name}</span>
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                  </div>
               </div>
            </div>
          )}
          </div>
        </>
      )}

      {activeSubTab === 'fuel' && (
        <div className="space-y-12 animate-fade-in relative">
           {/* MODAL AJUSTES DE PRECIOS */}
           {showPriceSettings && (
             <div className="fixed inset-0 z-[600] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
               <div className="w-full max-w-md bg-[#121317] border border-[#2a2b2f] rounded-[2.5rem] p-10 space-y-8 shadow-2xl animate-fade-in-up">
                 <div className="text-center">
                    <h3 className="text-xl font-black text-white uppercase italic tracking-tighter">Ajustes de Combustible</h3>
                    <p className="text-[9px] text-[#474556] font-black uppercase tracking-[0.3em] mt-2">Precios Referencia Panamá</p>
                 </div>

                 <div className="space-y-6">
                    <div className="space-y-2">
                       <label className="text-[10px] font-black text-white/40 uppercase tracking-widest ml-1">Diesel (Galón)</label>
                       <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#52ffac] font-black">$</span>
                          <input
                            type="number" step="0.01"
                            className="w-full bg-black border border-white/10 rounded-2xl py-4 pl-10 pr-6 text-white font-black text-xl outline-none focus:border-[#52ffac]"
                            value={fuelPrices.diesel}
                            onChange={(e) => setFuelPrices({...fuelPrices, diesel: parseFloat(e.target.value)})}
                          />
                       </div>
                    </div>
                    <div className="space-y-2">
                       <label className="text-[10px] font-black text-white/40 uppercase tracking-widest ml-1">Gasolina 91 (Galón)</label>
                       <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5d3cfe] font-black">$</span>
                          <input
                            type="number" step="0.01"
                            className="w-full bg-black border border-white/10 rounded-2xl py-4 pl-10 pr-6 text-white font-black text-xl outline-none focus:border-[#5d3cfe]"
                            value={fuelPrices.gas91}
                            onChange={(e) => setFuelPrices({...fuelPrices, gas91: parseFloat(e.target.value)})}
                          />
                       </div>
                    </div>
                    <div className="space-y-2">
                       <label className="text-[10px] font-black text-white/40 uppercase tracking-widest ml-1">Gasolina 95 (Galón)</label>
                       <div className="relative">
                          <span className="absolute left-4 top-1/2 -translate-y-1/2 text-rose-500 font-black">$</span>
                          <input
                            type="number" step="0.01"
                            className="w-full bg-black border border-white/10 rounded-2xl py-4 pl-10 pr-6 text-white font-black text-xl outline-none focus:border-rose-500"
                            value={fuelPrices.gas95}
                            onChange={(e) => setFuelPrices({...fuelPrices, gas95: parseFloat(e.target.value)})}
                          />
                       </div>
                    </div>
                 </div>

                 <button
                   onClick={() => setShowPriceSettings(false)}
                   className="w-full py-5 bg-[#52ffac] text-black rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] shadow-xl shadow-[#52ffac]/10 active:scale-95 transition-all"
                 >
                   Guardar Tarifas
                 </button>
               </div>
             </div>
           )}

           <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="bg-[#121317] border border-[#2a2b2f] p-8 rounded-[2.5rem] shadow-2xl relative overflow-hidden group flex flex-col items-center justify-center text-center min-h-[220px]">
                 <span className="text-[9px] font-black text-[#474556] uppercase tracking-[0.2em] block mb-4">Auditoría de Consumo (Mes)</span>
                 <div className="flex items-baseline gap-1 mb-4">
                    <h2 className="text-4xl md:text-5xl font-black text-white tracking-tighter leading-none">
                       {totalGallonsReal.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </h2>
                    <span className="text-sm font-black text-white/30 uppercase">Gal.</span>
                 </div>
                 <div className="inline-flex items-center gap-2 px-3 py-1 bg-[#52ffac]/5 border border-[#52ffac]/10 rounded-full">
                    <div className="w-1 h-1 rounded-full bg-[#52ffac] animate-pulse"></div>
                    <span className="text-[7px] font-black text-[#52ffac] uppercase tracking-widest">GPS Verificado</span>
                 </div>
                 <div className="absolute -bottom-6 -right-6 opacity-[0.03] group-hover:opacity-10 transition-opacity"><Droplets className="w-32 h-32" /></div>
              </div>

              <div className="bg-[#121317] border border-[#2a2b2f] p-8 rounded-[2.5rem] shadow-2xl relative overflow-hidden group flex flex-col items-center justify-center text-center min-h-[220px]">
                 <span className="text-[9px] font-black text-[#474556] uppercase tracking-[0.2em] block mb-4">Inversión Logística Real</span>
                 <div className="flex items-start gap-1 mb-4">
                    <span className="text-xl font-black text-[#52ffac] opacity-30 mt-1">$</span>
                    <h2 className="text-4xl md:text-5xl font-black text-[#52ffac] tracking-tighter leading-none">
                       {totalInvestmentReal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </h2>
                 </div>
                 <div className="text-white/20 text-[7px] font-black uppercase tracking-widest border-t border-white/5 pt-2 flex items-center gap-2">
                    Cálculo Multi-Combustible Dinámico
                    <button onClick={() => setShowPriceSettings(true)} className="p-1 hover:text-[#52ffac] transition-colors"><Settings className="w-3 h-3" /></button>
                 </div>
                 <div className="absolute -bottom-6 -right-6 opacity-[0.03] group-hover:opacity-10 transition-opacity"><Fuel className="w-32 h-32" /></div>
              </div>

              <div className="bg-[#121317] border border-[#2a2b2f] p-8 rounded-[2.5rem] shadow-2xl relative overflow-hidden group flex flex-col items-center justify-center text-center min-h-[220px]">
                 <span className="text-[9px] font-black text-[#474556] uppercase tracking-[0.2em] block mb-4">Eficiencia de Flota</span>
                 <h2 className={`text-5xl md:text-6xl font-black tracking-tighter leading-none mb-4 ${fleetEfficiency > 80 ? 'text-[#5d3cfe]' : 'text-rose-500'}`}>
                    {fleetEfficiency}%
                 </h2>
                 <div className="flex flex-col items-center gap-2">
                    <div className="flex -space-x-1">
                       {[1,2,3,4].map(i => (
                         <div key={i} className={`w-4 h-4 rounded-full border border-[#121317] flex items-center justify-center text-[6px] font-black shadow-lg ${i <= (fleetEfficiency / 25) ? 'bg-[#52ffac] text-black' : 'bg-zinc-800 text-zinc-500'}`}>
                           {i <= (fleetEfficiency / 25) ? '✓' : '!'}
                         </div>
                       ))}
                    </div>
                    <span className="text-[7px] font-black text-white/30 uppercase tracking-widest">
                       {fleetEfficiency > 80 ? 'Operación Óptima' : 'Revisión Necesaria'}
                    </span>
                 </div>
                 <div className="absolute -bottom-6 -right-6 opacity-[0.03] group-hover:opacity-10 transition-opacity"><TrendingUp className="w-32 h-32" /></div>
              </div>
           </div>

           <div className="bg-[#121317] border border-[#2a2b2f] p-4 sm:p-8 md:p-10 rounded-3xl sm:rounded-[3rem] shadow-2xl space-y-5 sm:space-y-8">
              <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                 <div>
                    <h3 className="text-xl sm:text-2xl font-black text-white uppercase tracking-tighter">Desglose por <span className="text-[#5d3cfe]">Unidad</span></h3>
                    <p className="text-[10px] text-[#474556] font-bold uppercase tracking-widest mt-2">Cálculos auditados según tipo de combustible individual</p>
                 </div>
                 <div className="flex items-center gap-3">
                    <button onClick={() => setShowPriceSettings(true)} className="p-3 bg-white/5 border border-white/10 rounded-xl text-[#c8c4d9] hover:text-white transition-all flex items-center gap-2">
                       <Settings className="w-4 h-4" />
                       <span className="text-[8px] font-black uppercase tracking-widest">Editar Precios</span>
                    </button>
                    <button onClick={handleExportFuelReport} className="p-3 bg-white/5 border border-white/10 rounded-xl text-[#52ffac] hover:bg-[#52ffac]/10 hover:border-[#52ffac]/30 transition-all flex items-center gap-1.5" title="Exportar Reporte Completo a Excel">
                       <FileText className="w-5 h-5" />
                       <span className="text-[8px] font-black uppercase tracking-widest hidden sm:inline">Exportar Excel</span>
                    </button>
                 </div>
              </header>

              <div className="space-y-4">
                 {assets.map(asset => {
                    const gallons = (asset.mileage || 0) / 12;
                    const price = asset.fuelType === 'gas91' ? fuelPrices.gas91 : asset.fuelType === 'gas95' ? fuelPrices.gas95 : fuelPrices.diesel;
                    const cost = gallons * price;
                    return (
                       <div key={asset.id} className="bg-[#1c1d21] p-4 sm:p-6 rounded-2xl sm:rounded-3xl border border-[#2a2b2f] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-6 hover:border-[#52ffac]/30 transition-all group">
                          <div className="flex gap-3 sm:gap-5 items-center min-w-0 w-full sm:w-auto">
                             <div className="w-12 h-12 rounded-2xl bg-[#0d0e12] border border-[#2a2b2f] flex items-center justify-center text-white font-black group-hover:text-[#52ffac] transition-colors">{asset.name.split('-')[1] || '00'}</div>
                             <div>
                                <h4 className="text-sm font-black text-white uppercase">{asset.name}</h4>
                                <p className="text-[9px] font-bold text-[#474556] uppercase">{asset.licensePlate || 'Sin Placa'}</p>
                             </div>
                          </div>
                          <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-8 w-full sm:w-auto pt-2.5 sm:pt-0 border-t sm:border-t-0 border-white/5">
                             <div className="text-right">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-widest">Consumo</p>
                                <p className="text-xs font-black text-white">{gallons.toFixed(1)} <span className="text-[9px] opacity-40 uppercase">Gal.</span></p>
                             </div>
                             <div className="text-right min-w-[80px]">
                                <p className="text-[8px] font-black text-[#474556] uppercase tracking-widest">Costo Est.</p>
                                <p className="text-sm font-black text-[#52ffac]">${cost.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p>
                             </div>
                             <div className="p-2 hover:bg-white/5 rounded-lg cursor-help group relative">
                                <Info className="w-3.5 h-3.5 text-[#474556]" />
                                <div className="absolute bottom-full right-0 mb-2 w-40 p-2 bg-black border border-white/10 rounded-lg text-[7px] font-bold text-white/50 uppercase leading-tight opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-20 shadow-2xl">
                                   Valor sincronizado con el odómetro del monitor de flota.
                                </div>
                             </div>
                             <div className="hidden md:block w-24 bg-[#0d0e12] h-1.5 rounded-full overflow-hidden border border-white/5">
                                <div className="bg-[#5d3cfe] h-full" style={{ width: `${Math.min(100, (gallons / 500) * 100)}%` }}></div>
                             </div>
                          </div>
                       </div>
                    );
                 })}
              </div>
           </div>
        </div>
      )}

      {activeSubTab === 'radio' && (
        <div className="bg-[#121317] border border-[#2a2b2f] rounded-3xl sm:rounded-[3rem] p-5 sm:p-12 shadow-2xl space-y-6 sm:space-y-10 animate-fade-in relative overflow-hidden">
           <div className="absolute top-0 right-0 p-12 opacity-5"><Radio className="w-64 h-64 text-[#5d3cfe]" /></div>

           <header className="text-center space-y-3 relative z-10">
              <div className="w-20 h-20 bg-[#5d3cfe]/10 border border-[#5d3cfe]/20 rounded-[2rem] flex items-center justify-center mx-auto text-[#5d3cfe] shadow-2xl">
                 {receivingFrom ? <Volume2 className="w-10 h-10 animate-bounce text-[#52ffac]" /> : <Mic className="w-10 h-10" />}
              </div>
              <h3 className="text-3xl font-black text-white uppercase tracking-tighter italic">
                {receivingFrom ? `Recibiendo de ${receivingFrom}` : 'Consola de Radio PTT'}
              </h3>
              <div className="flex flex-col items-center gap-2">
                <p className="text-[10px] text-[#474556] font-black uppercase tracking-[0.4em]">Push-to-Talk Industrial</p>

                {/* INTERRUPTOR DE ESCÁNER DE FONDO */}
                <button
                  onClick={() => setIsScannerActive(!isScannerActive)}
                  className={`mt-2 flex items-center gap-3 px-4 py-2 rounded-full border transition-all ${isScannerActive ? 'bg-[#52ffac]/10 border-[#52ffac] text-[#52ffac]' : 'bg-white/5 border-white/10 text-[#474556]'}`}
                >
                  <div className={`w-2 h-2 rounded-full ${isScannerActive ? 'bg-[#52ffac] animate-pulse' : 'bg-[#474556]'}`}></div>
                  <span className="text-[9px] font-black uppercase tracking-widest">{isScannerActive ? 'Modo Escáner: ON (Escuchando)' : 'Modo Escáner: OFF'}</span>
                </button>
              </div>
           </header>

           <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 relative z-10">
              {assets.map(asset => (
                <div key={asset.id} className={`bg-[#1c1d21] border p-8 rounded-[2.5rem] transition-all flex flex-col items-center gap-6 group ${transmittingId === asset.id ? 'border-[#5d3cfe] shadow-[0_0_50px_rgba(93,60,254,0.2)] bg-[#5d3cfe]/5' : 'border-white/5 hover:border-white/10'}`}>
                   <div className="text-center">
                      <h4 className="text-lg font-black text-white uppercase tracking-tight leading-none">{asset.name}</h4>
                      <p className="text-[9px] font-bold text-[#52ffac] uppercase tracking-widest mt-2">{asset.driverName || 'Operador'}</p>
                   </div>

                   <button
                     onMouseDown={() => startRecording(asset.id)}
                     onMouseUp={() => stopRecording(asset.id)}
                     onMouseLeave={() => stopRecording(asset.id)}
                     className={`w-24 h-24 rounded-full flex items-center justify-center transition-all border-4 ${
                       transmittingId === asset.id
                       ? 'bg-[#5d3cfe] border-white text-white scale-110 shadow-2xl animate-pulse'
                       : 'bg-[#0d0e12] border-[#2a2b2f] text-[#474556] group-hover:border-[#5d3cfe]/50 group-hover:text-[#5d3cfe]'
                     }`}
                   >
                      {transmittingId === asset.id ? <Volume2 className="w-10 h-10" /> : <Mic className="w-10 h-10" />}
                   </button>

                   <div className="flex flex-col items-center gap-2">
                      <span className={`text-[8px] font-black uppercase tracking-widest ${transmittingId === asset.id ? 'text-[#5d3cfe] animate-bounce' : 'text-[#474556]'}`}>
                        {transmittingId === asset.id ? 'Transmitiendo...' : 'Mantener para Hablar'}
                      </span>
                      <div className={`flex items-center gap-1.5 px-3 py-1 bg-black/40 rounded-full border transition-all ${onlineStatus ? 'border-white/5' : 'border-rose-500/50 shadow-[0_0_10px_rgba(225,29,72,0.2)]'}`}>
                         <div className={`w-1.5 h-1.5 rounded-full ${!onlineStatus ? 'bg-rose-500 animate-pulse' : (asset.isEmergencyAsset ? 'bg-rose-500 animate-ping' : 'bg-[#52ffac]')}`}></div>
                         <span className={`text-[7px] font-black uppercase ${!onlineStatus ? 'text-rose-500' : 'text-white/40'}`}>
                            {onlineStatus ? 'Señal 100%' : 'Sin Señal / Offline'}
                         </span>
                      </div>
                   </div>
                </div>
              ))}
           </div>

           <div className="pt-8 border-t border-white/5 flex items-center justify-between text-[#474556]">
              <div className="flex items-center gap-4">
                 <ShieldCheck className="w-5 h-5 text-emerald-500" />
                 <p className="text-[9px] font-black uppercase tracking-widest">Canal Encriptado de Grado Militar</p>
              </div>
              <div className="px-4 py-2 bg-black/40 rounded-xl border border-white/5 font-mono text-[8px] uppercase">
                 Sat-Link PA-507-MTPRO
              </div>
           </div>
        </div>
      )}

      {activeSubTab === 'api' && (
        <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 p-8 shadow-xl space-y-8 animate-fade-in">
           <header className="flex items-center gap-4 mb-6">
              <div className="p-3 bg-[#5d3cfe]/10 rounded-2xl text-[#c7bfff]"><Code className="w-6 h-6" /></div>
              <div>
                 <h3 className="text-lg font-black text-white uppercase tracking-tight">Ecosistema de Integración API</h3>
                 <p className="text-[10px] text-[#c8c4d9] font-bold uppercase tracking-widest">Control total desde sus sistemas corporativos (SAP, Oracle, WMS)</p>
              </div>
           </header>

           <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-[#121317] rounded-3xl p-6 border border-[#474556]/30 shadow-inner space-y-4">
                <div className="flex items-center gap-2 text-[#52ffac] font-black text-[9px] uppercase tracking-widest">
                   <RefreshCw className="w-3 h-3" /> Sincronización de Flota
                </div>
                <div className="bg-black/40 rounded-xl p-4 font-mono text-[9px] text-[#c7bfff]">
                   <p className="text-white/30 mb-2">// Actualizar odómetros masivos</p>
                   <p className="text-rose-400">POST</p>
                   <p>https://api.mantechpro.com/v1/fleet/sync</p>
                </div>
              </div>

              <div className="bg-[#121317] rounded-3xl p-6 border border-[#474556]/30 shadow-inner space-y-4">
                <div className="flex items-center gap-2 text-rose-500 font-black text-[9px] uppercase tracking-widest">
                   <Zap className="w-3 h-3 fill-current" /> Engine Cutoff (Remoto)
                </div>
                <div className="bg-black/40 rounded-xl p-4 font-mono text-[9px] text-[#c7bfff]">
                   <p className="text-white/30 mb-2">// Apagado de motor por emergencia</p>
                   <p className="text-rose-400">POST</p>
                   <p>https://api.mantechpro.com/v1/safety/kill-engine</p>
                </div>
              </div>

              <div className="bg-[#121317] rounded-3xl p-6 border border-[#474556]/30 shadow-inner space-y-4">
                <div className="flex items-center gap-2 text-[#00d2ff] font-black text-[9px] uppercase tracking-widest">
                   <Navigation className="w-3 h-3" /> Webhooks de Desviación
                </div>
                <div className="bg-black/40 rounded-xl p-4 font-mono text-[9px] text-[#c7bfff]">
                   <p className="text-white/30 mb-2">// Alerta automática a su servidor</p>
                   <p className="text-[#00d2ff]">WEBHOOK_URL</p>
                   <p>{"{ event: 'route_deviation', asset: 'C-12' }"}</p>
                </div>
              </div>

              <div className="bg-[#121317] rounded-3xl p-6 border border-[#474556]/30 shadow-inner space-y-4 text-center flex flex-col justify-center">
                 <p className="text-[10px] font-black text-white/50 uppercase tracking-widest">¿Necesita una integración a medida?</p>
                 <button
                    onClick={() => toast.success("Solicitud de API Token enviada. Un ingeniero de soporte se contactará en breve.")}
                    className="mt-4 px-6 py-2 bg-[#5d3cfe] hover:bg-[#4c2fd6] text-white rounded-xl text-[9px] font-black uppercase transition-all shadow-md shadow-[#5d3cfe]/20 active:scale-95"
                 >
                    Solicitar Token de Desarrollador
                 </button>
              </div>
           </div>
        </div>
      )}

      {activeSubTab === 'support' && (
        <div className="bg-[#1f1f24] rounded-[1.5rem] border border-[#474556]/30 p-8 shadow-xl animate-fade-in">
           <header className="flex items-center gap-4 mb-8">
              <div className="p-3 bg-emerald-500/10 rounded-2xl text-emerald-500"><Phone className="w-6 h-6" /></div>
              <div>
                 <h3 className="text-lg font-black text-white uppercase tracking-tight">Soporte Estratégico Platinum</h3>
                 <p className="text-[10px] text-[#c8c4d9] font-bold uppercase tracking-widest">Acompañamiento VIP para su Logística</p>
              </div>
           </header>

           <div className="flex flex-col md:flex-row items-center gap-8 bg-[#1a1b20] p-8 rounded-[2rem] border border-[#474556]/30">
             <div className="w-24 h-24 rounded-full bg-[#5d3cfe]/10 border-4 border-[#1f1f24] shadow-xl flex items-center justify-center text-2xl font-black text-[#c7bfff]">JP</div>
             <div className="flex-1 text-center md:text-left">
                <h4 className="text-xl font-black text-white">Juan Pablo Castillo</h4>
                <p className="text-xs font-bold text-[#c7bfff] uppercase tracking-wide">Key Account Manager - División Corporativa</p>
                <div className="mt-6 grid grid-cols-2 gap-4">
                   <div className="flex items-center gap-2 text-[8px] font-black text-emerald-400 uppercase tracking-widest"><ShieldCheck className="w-3 h-3" /> Auditoría Técnica 24/7</div>
                   <div className="flex items-center gap-2 text-[8px] font-black text-emerald-400 uppercase tracking-widest"><ShieldCheck className="w-3 h-3" /> Respaldo Global Mantech</div>
                   <div className="flex items-center gap-2 text-[8px] font-black text-emerald-400 uppercase tracking-widest"><ShieldCheck className="w-3 h-3" /> Conciliación de Facturas</div>
                   <div className="flex items-center gap-2 text-[8px] font-black text-emerald-400 uppercase tracking-widest"><ShieldCheck className="w-3 h-3" /> Optimización Vial Avanzada</div>
                </div>
                <div className="mt-6 flex gap-3 justify-center md:justify-start">
                   <button
                     onClick={() => onContactSupport?.()}
                     className="px-8 py-3 bg-white text-black rounded-2xl text-[9px] font-black uppercase hover:scale-105 transition-all shadow-xl shadow-white/5 flex items-center gap-2"
                   >
                     <Zap className="w-3.5 h-3.5 fill-current text-rose-500" /> Soporte Corporativo
                   </button>
                   <button
                     className="px-8 py-3 bg-[#343439] text-white rounded-2xl text-[9px] font-black uppercase hover:scale-105 transition-all"
                   >
                     Informes de Auditoría
                   </button>
                </div>
             </div>
             <div className="p-6 bg-[#1f1f24] rounded-3xl border border-[#474556]/30 text-center min-w-[180px]">
                <span className="text-[8px] font-black text-[#c8c4d9]/50 uppercase tracking-widest">Nivel de Socio</span>
                <p className="text-sm font-black text-emerald-500 mt-1 uppercase italic tracking-tighter text-center">Elite Partner</p>
                <div className="flex justify-center gap-1 mt-4">{[1,2,3,4,5].map(s => <ShieldCheck key={s} className="w-3.5 h-3.5 fill-emerald-500 text-emerald-500" />)}</div>
                <p className="mt-4 text-[7px] text-white/30 uppercase font-bold leading-relaxed">Prioridad absoluta en incidentes críticos y descuentos masivos en mantenimiento preventivo.</p>
             </div>
           </div>
        </div>
      )}
      {/* GLOBAL PANIC SOS MODAL (ROOT LEVEL - FULL VIEWPORT OVERLAY) */}
      {panicAsset && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="max-w-md w-full bg-[#121317] shadow-[0_0_80px_rgba(225,29,72,0.6)] rounded-[2.5rem] border-2 border-rose-600 overflow-hidden animate-enter">
            <div className="p-8 space-y-6">
              <div className="flex items-start gap-4">
                <div className="p-4 bg-rose-600 rounded-2xl shadow-xl shadow-rose-600/40 shrink-0 animate-pulse">
                  <AlertTriangle className="w-8 h-8 text-white" />
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] font-black text-rose-500 uppercase tracking-[0.25em] block">Critical Security Protocol</span>
                  <h3 className="text-lg font-black text-white uppercase tracking-tight leading-snug">
                    Protocolo de Desviación: <span className="text-rose-400">{panicAsset.name}</span>
                  </h3>
                  <p className="text-[10px] font-bold text-white/60 leading-relaxed uppercase">
                    Señal SOS enviada a Central MantechPro. Coordenadas bloqueadas para auditoría técnica inmediata.
                  </p>
                </div>
              </div>

              <div className="p-4 bg-black/50 border border-white/10 rounded-2xl flex items-center justify-between text-[10px]">
                <div>
                  <span className="text-white/40 uppercase block text-[8px] font-bold">Unidad / Placa</span>
                  <span className="font-mono font-bold text-white">{panicAsset.licensePlate || panicAsset.name}</span>
                </div>
                <div className="text-right">
                  <span className="text-white/40 uppercase block text-[8px] font-bold">Conductor Asignado</span>
                  <span className="font-bold text-rose-300 uppercase">{panicAsset.driverName || 'No Asignado'}</span>
                </div>
              </div>

              <button
                onClick={() => setPanicAsset(null)}
                className="w-full py-4 bg-rose-600 hover:bg-rose-500 text-white rounded-2xl font-black text-xs uppercase tracking-widest shadow-xl shadow-rose-600/30 transition-all active:scale-95"
              >
                Enterado
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GLOBAL MANUAL STOP MODAL (ROOT LEVEL - FULL VIEWPORT OVERLAY) */}
      {manualStopData && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in">
          <div className="flex flex-col gap-4 p-8 bg-[#121317] border border-white/15 rounded-[2.5rem] shadow-2xl min-w-[340px] max-w-sm w-full animate-enter">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-amber-500/20 text-amber-500 rounded-2xl">
                <MapPin className="w-7 h-7" />
              </div>
              <div>
                <p className="text-sm font-black text-white uppercase tracking-tight leading-none">Nueva Parada Logística</p>
                <p className="text-[9px] text-white/40 font-bold uppercase tracking-widest mt-1.5">GPS: {manualStopData.lat.toFixed(5)}, {manualStopData.lng.toFixed(5)}</p>
              </div>
            </div>
            <div className="space-y-2 mt-2">
              <label className="text-[8px] font-black text-white/50 uppercase tracking-[0.2em] ml-1">Etiqueta de Destino</label>
              <input
                id="manual-stop-name-local"
                type="text"
                placeholder="Ej: Bodega Central, Cliente VIP..."
                className="w-full bg-black border border-white/10 rounded-2xl py-3.5 px-4 text-xs font-bold text-white focus:border-[#52ffac] outline-none transition-all shadow-inner"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const input = document.getElementById('manual-stop-name-local') as HTMLInputElement;
                    const name = input?.value.trim() || 'PUNTO LOGÍSTICO';
                    const asset = assets.find(a => a.id === historyAssetId);
                    if (asset) {
                      const newPoint = {
                        lat: manualStopData.lat,
                        lng: manualStopData.lng,
                        timestamp: new Date().toISOString(),
                        locationName: name.toUpperCase(),
                        type: 'checkpoint' as const
                      };
                      onBulkUpdate?.([asset.id], {
                        routeHistory: [...(asset.routeHistory || []), newPoint]
                      });
                      toast.success(`Parada "${name}" registrada.`);
                    }
                    setManualStopData(null);
                  }
                }}
              />
            </div>
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => setManualStopData(null)}
                className="flex-1 py-3.5 bg-white/5 text-white rounded-2xl text-[9px] font-black uppercase tracking-widest hover:bg-white/10 transition-all"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const input = document.getElementById('manual-stop-name-local') as HTMLInputElement;
                  const name = input?.value.trim() || 'PUNTO LOGÍSTICO';
                  const asset = assets.find(a => a.id === historyAssetId);
                  if (asset) {
                    const newPoint = {
                      lat: manualStopData.lat,
                      lng: manualStopData.lng,
                      timestamp: new Date().toISOString(),
                      locationName: name.toUpperCase(),
                      type: 'checkpoint' as const
                    };
                    onBulkUpdate?.([asset.id], {
                      routeHistory: [...(asset.routeHistory || []), newPoint]
                    });
                    toast.success(`Parada "${name}" registrada.`);
                  }
                  setManualStopData(null);
                }}
                className="flex-[1.5] py-3.5 bg-[#52ffac] text-black rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-[#52ffac]/20 hover:brightness-110 active:scale-95 transition-all"
              >
                Confirmar Parada
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

// --- COMPONENTES AUXILIARES MAPA ---
function MapClickHandler({ onMapClick }: { onMapClick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click: (e) => onMapClick(e.latlng.lat, e.latlng.lng),
  });
  return null;
}

function MapResizer() {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    const t1 = setTimeout(() => map.invalidateSize(), 150);
    const t2 = setTimeout(() => map.invalidateSize(), 400);
    const t3 = setTimeout(() => map.invalidateSize(), 800);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [map]);
  return null;
}

function FlyToAsset({ lat, lng, trigger }: { lat: number; lng: number; trigger: number }) {
  const map = useMap();
  useEffect(() => {
    if (lat && lng) {
      map.flyTo([lat, lng], 15, { duration: 0.7 });
    }
  }, [lat, lng, trigger, map]);
  return null;
}

function RecenterMap({ lat, lng, triggerKey }: { lat: number; lng: number; triggerKey: string | number }) {
  const map = useMap();
  useEffect(() => {
    if (lat && lng) {
      map.setView([lat, lng], map.getZoom(), { animate: true });
    }
  }, [lat, lng, triggerKey, map]);
  return null;
}

function FitPointsController({ points, trigger }: { points: [number, number][]; trigger: number }) {
  const map = useMap();
  const pointsRef = useRef(points);
  pointsRef.current = points;

  useEffect(() => {
    if (trigger === 0) return;
    const valid = pointsRef.current.filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0));
    if (valid.length === 0) {
      map.flyTo([8.9833, -79.5167], 12, { duration: 0.5 });
      toast("Sin coordenadas GPS registradas; centrando vista en Panamá.", { icon: '🗺️', id: 'fit-view-toast' });
    } else if (valid.length === 1) {
      map.flyTo(valid[0], 15, { duration: 0.5 });
    } else {
      const bounds = L.latLngBounds(valid);
      map.fitBounds(bounds, { padding: [55, 55], maxZoom: 16, animate: true });
    }
  }, [trigger, map]);

  return null;
}

function CustomZoomControl({ showTraffic, onToggleTraffic, onPanic }: any) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      L.DomEvent.disableClickPropagation(containerRef.current);
      L.DomEvent.disableScrollPropagation(containerRef.current);
    }
  }, []);

  return (
    <div ref={containerRef} className="absolute top-1/2 -translate-y-1/2 left-4 z-[1000] flex flex-col gap-2.5">
       <button
         onClick={() => onToggleTraffic()}
         className={`p-3 rounded-xl shadow-xl border-2 border-[#0d0e12] transition-all active:scale-95 ${showTraffic ? 'bg-[#52ffac] text-black' : 'bg-white text-black'}`}
         title="Tráfico en Tiempo Real"
       >
          <Activity className="w-5 h-5" />
       </button>
       <button
         onClick={() => onPanic()}
         className="p-3 bg-rose-600 text-white rounded-xl shadow-xl border-2 border-[#0d0e12] active:scale-95"
         title="BOTÓN DE PÁNICO"
       >
          <AlertTriangle className="w-5 h-5" />
       </button>
    </div>
  );
}

function MapActionButtons({ onAdjust, onClear, hasPoints, onLocateMe, isLocatingUser }: any) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      L.DomEvent.disableClickPropagation(containerRef.current);
    }
  }, []);

  return (
    <div ref={containerRef} className="absolute bottom-5 right-5 flex flex-col gap-2 z-[400]">
       {onLocateMe && (
         <button
           onClick={onLocateMe}
           disabled={isLocatingUser}
           className="px-4 py-2.5 bg-[#52ffac] text-black rounded-xl shadow-xl hover:brightness-110 active:scale-95 transition-all flex items-center justify-center gap-2 font-black text-[10px] uppercase border-2 border-[#0d0e12] disabled:opacity-60"
         >
            <Navigation className="w-4 h-4" /> {isLocatingUser ? 'Ubicando...' : 'Mi Ubicación'}
         </button>
       )}
       <button
         onClick={onAdjust}
         className="px-4 py-2.5 bg-white text-black rounded-xl shadow-xl hover:bg-white/90 active:scale-95 transition-all flex items-center justify-center gap-2 font-black text-[10px] uppercase border-2 border-[#0d0e12]"
       >
          <Maximize className="w-4 h-4" /> Ajustar Vista
       </button>

       {hasPoints && (
         <button
           onClick={onClear}
           className="px-4 py-2.5 bg-rose-600 text-white rounded-xl shadow-xl hover:bg-rose-500 active:scale-95 transition-all flex items-center justify-center gap-2 font-black text-[10px] uppercase border-2 border-rose-900"
         >
            <Trash2 className="w-4 h-4" /> Limpiar Ruta
         </button>
       )}
    </div>
  );
}

const flagIconCache = new Map<string, L.DivIcon>();
const getFlagIcon = (label: string, isSelected: boolean) => {
  const key = `${label}|${isSelected ? '1' : '0'}`;
  const cached = flagIconCache.get(key);
  if (cached) return cached;

  const isBodega = label.toUpperCase().includes('BODEGA') || label.toUpperCase().includes('ORIGEN');
  const accentGradient = isSelected
    ? 'bg-gradient-to-br from-[#52ffac] to-[#38d489]'
    : isBodega
      ? 'bg-gradient-to-br from-indigo-500 to-[#5d3cfe]'
      : 'bg-gradient-to-br from-amber-400 via-amber-500 to-amber-600';
  const dotColor = isSelected ? 'bg-black' : isBodega ? 'bg-[#5d3cfe]' : 'bg-amber-400';
  const borderColor = isSelected ? 'border-[#52ffac]' : isBodega ? 'border-[#5d3cfe]/50' : 'border-amber-400/50';

  const icon = L.divIcon({
    className: 'custom-div-icon',
    html: `
      <div class="flex flex-col items-center select-none cursor-pointer group">
        <div class="px-2.5 py-1 rounded-xl ${isSelected ? 'bg-[#52ffac] text-black border-2 border-black' : `bg-[#181920]/95 text-white border ${borderColor} shadow-lg`} mb-1 flex items-center gap-1.5 whitespace-nowrap">
          <span class="w-1.5 h-1.5 rounded-full ${dotColor} shrink-0"></span>
          <span class="text-[9px] font-black uppercase tracking-wider">${label}</span>
        </div>
        <div class="relative flex flex-col items-center">
          <div class="w-8 h-8 ${accentGradient} rounded-full border-2 border-white shadow-lg flex items-center justify-center ${isSelected ? 'text-black' : 'text-white'}">
            ${isBodega ? `
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"></path>
                <path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"></path>
                <path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"></path>
                <path d="M10 6h4"></path><path d="M10 10h4"></path><path d="M10 14h4"></path><path d="M10 18h4"></path>
              </svg>
            ` : `
              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
                <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path>
                <line x1="4" y1="22" x2="4" y2="15" stroke="currentColor" stroke-width="2.5"></line>
              </svg>
            `}
          </div>
          <div class="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[6px] border-t-white -mt-0.5"></div>
        </div>
      </div>
    `,
    iconSize: [140, 64],
    iconAnchor: [70, 62]
  });
  flagIconCache.set(key, icon);
  return icon;
};

const truckIconCache = new Map<string, L.DivIcon>();
const getTruckIcon = (name: string, plate: string) => {
  const key = `${name}|${plate}`;
  const cached = truckIconCache.get(key);
  if (cached) return cached;

  const icon = L.divIcon({
    className: 'custom-div-icon',
    html: `
      <div class="flex flex-col items-center select-none cursor-pointer">
         <div class="bg-[#18191f]/95 px-2.5 py-1 rounded-xl border border-white/20 shadow-lg mb-1 flex flex-col items-center whitespace-nowrap min-w-[70px]">
            <p class="text-[9px] font-black text-white uppercase tracking-tight leading-tight">${name}</p>
            <p class="text-[8px] font-mono font-bold text-[#52ffac] tracking-wider leading-none mt-0.5">${plate}</p>
         </div>
         <div class="relative flex items-center justify-center">
            <div class="w-9 h-9 bg-gradient-to-tr from-[#5d3cfe] to-[#7952ff] rounded-2xl border-2 border-white shadow-lg flex items-center justify-center text-white">
               <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 17h4V5H2v12h3m10 0h2l3-3v-4h-5v7Z"></path><circle cx="7.5" cy="17.5" r="2.5"></circle><circle cx="17.5" cy="17.5" r="2.5"></circle></svg>
            </div>
         </div>
      </div>
    `,
    iconSize: [90, 70],
    iconAnchor: [45, 65]
  });
  truckIconCache.set(key, icon);
  return icon;
};

let userIconSingleton: L.DivIcon | null = null;
const getUserIcon = () => {
  if (!userIconSingleton) {
    userIconSingleton = L.divIcon({
      className: 'custom-div-icon',
      html: `<div class="w-8 h-8 bg-[#52ffac] rounded-full border-4 border-[#0d0e12] shadow-lg flex items-center justify-center text-black">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
      </div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16]
    });
  }
  return userIconSingleton;
};
