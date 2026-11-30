import React, { useState, useEffect, useMemo } from 'react';
import { Asset, TechProfile } from '../types';
import { AlertCircle, ShieldAlert, Phone, MapPin, X, Navigation, Loader2, ExternalLink, Send } from 'lucide-react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { Geolocation } from '@capacitor/geolocation';
import { toast } from 'react-hot-toast';

export interface EmergencyLocationPayload {
  lat: number | null;
  lng: number | null;
  reference: string;
  assetId: string;
}

interface HomeEmergencySOSProps {
  isOpen: boolean;
  onClose: () => void;
  assets: Asset[];
  technicians: TechProfile[];
  onCallTech: (tech: TechProfile, loc: EmergencyLocationPayload) => void;
  onSendCentralSOS?: (loc: EmergencyLocationPayload) => void;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export default function HomeEmergencySOS({
  isOpen,
  onClose,
  assets,
  technicians,
  onCallTech,
  onSendCentralSOS
}: HomeEmergencySOSProps) {
  const { t } = useTranslation();
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [isLocating, setIsLocating] = useState(false);
  const [reference, setReference] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState<string>('');
  const [isDispatchingCentral, setIsDispatchingCentral] = useState(false);

  const captureMyLocation = async (silent = false) => {
    if (isLocating) return;
    setIsLocating(true);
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
        setCoords({ lat, lng });
        if (!silent) {
          toast.success('📍 Ubicación GPS capturada con éxito.', { id: 'sos-geo-toast' });
        }
      } else if (!silent) {
        toast.error('No se pudo obtener tu GPS. Activa los permisos de ubicación o escribe tu dirección.', { id: 'sos-geo-toast' });
      }
    } catch {
      if (!silent) {
        toast.error('Permiso de ubicación denegado o GPS apagado. Puedes escribir tu dirección manualmente.', { id: 'sos-geo-toast' });
      }
    } finally {
      setIsLocating(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    if (!selectedAssetId && assets.length > 0) {
      setSelectedAssetId(assets[0].id);
    }
    if (!coords) {
      captureMyLocation(true);
    }
  }, [isOpen, assets]);

  // Ordenar especialistas: primero en línea + mejor plan + más cercanos; si nadie está en línea, mostrar disponibles en guardia
  const { specialistList, showingFallbackGuard } = useMemo(() => {
    const planRank = (p?: string) => (p === 'enterprise' ? 3 : p === 'pro' ? 2 : 1);

    const scoreAndSort = (list: TechProfile[]) =>
      list
        .map(tech => {
          const dist =
            coords && tech.latitude && tech.longitude
              ? haversineKm(coords.lat, coords.lng, tech.latitude, tech.longitude)
              : null;
          return { tech, dist };
        })
        .sort((a, b) => {
          if (a.dist !== null && b.dist !== null && Math.abs(a.dist - b.dist) > 1) {
            return a.dist - b.dist;
          }
          const pDiff = planRank(b.tech.plan) - planRank(a.tech.plan);
          if (pDiff !== 0) return pDiff;
          return (b.tech.rating || 0) - (a.tech.rating || 0);
        })
        .slice(0, 4);

    const onlinePriority = technicians.filter(t => t.isOnline);
    if (onlinePriority.length > 0) {
      return { specialistList: scoreAndSort(onlinePriority), showingFallbackGuard: false };
    }
    // Respaldo: si ninguno marcó "En Línea", mostrar los especialistas registrados en guardia
    return { specialistList: scoreAndSort(technicians), showingFallbackGuard: true };
  }, [technicians, coords]);

  if (!isOpen) return null;

  const buildPayload = (): EmergencyLocationPayload => ({
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    reference: reference.trim(),
    assetId: selectedAssetId || assets[0]?.id || 'unknown'
  });

  return (
    <div className="fixed inset-0 z-[800] bg-[#0d0e12]/90 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
      <motion.div
        initial={{ scale: 0.94, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="w-full max-w-2xl max-h-[92vh] bg-[#121317] border border-rose-500/30 rounded-[2rem] sm:rounded-[2.5rem] overflow-hidden shadow-[0_0_80px_rgba(244,63,94,0.2)] flex flex-col"
      >
        {/* Header fijo */}
        <div className="bg-rose-600 px-6 py-5 sm:px-8 sm:py-6 flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3.5 text-white min-w-0">
            <ShieldAlert className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-black uppercase tracking-tighter italic truncate">
                {t('sos_emergency', 'Emergencia SOS')} 24/7
              </h2>
              <p className="text-[10px] font-bold uppercase tracking-widest opacity-85 truncate">
                {t('sos_desc', 'Asistencia Técnica Inmediata en Panamá')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2.5 bg-white/15 hover:bg-white/25 rounded-xl transition-all shrink-0"
            aria-label="Cerrar SOS"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>

        {/* Contenido con scroll */}
        <div className="p-5 sm:p-8 space-y-6 overflow-y-auto custom-scrollbar flex-1">
          {/* Mi Ubicación GPS Real + Equipo afectado */}
          <div className="bg-[#181920] border border-[#52ffac]/25 p-5 rounded-3xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#52ffac]" /> Tu Ubicación de Emergencia
              </h3>
              <button
                type="button"
                disabled={isLocating}
                onClick={() => captureMyLocation(false)}
                className="px-3.5 py-2 bg-[#52ffac] hover:brightness-110 text-black rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-60"
              >
                {isLocating ? (
                  <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Ubicando...</>
                ) : (
                  <><Navigation className="w-3.5 h-3.5" /> Usar Mi Ubicación GPS</>
                )}
              </button>
            </div>

            {coords ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-[#52ffac]/10 border border-[#52ffac]/30 rounded-xl">
                <div className="flex items-center gap-2 text-[11px] font-mono font-bold text-[#52ffac]">
                  <span className="w-2 h-2 rounded-full bg-[#52ffac]" />
                  GPS Activo: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                </div>
                <a
                  href={`https://www.google.com/maps?q=${coords.lat},${coords.lng}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[10px] font-black uppercase text-white hover:text-[#52ffac] flex items-center gap-1"
                >
                  Ver en Mapa <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ) : (
              <p className="text-[11px] text-amber-300/90 font-semibold">
                {isLocating
                  ? 'Obteniendo coordenadas GPS de tu dispositivo...'
                  : 'Presiona "Usar Mi Ubicación GPS" o escribe tu dirección exacta abajo para enviar al técnico.'}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-[9px] font-black uppercase tracking-wider text-[#8a879d] block mb-1">
                  Referencia / Dirección Exacta
                </label>
                <input
                  type="text"
                  value={reference}
                  onChange={e => setReference(e.target.value)}
                  placeholder="Ej: Casa Chanis, PH Costa del Este..."
                  className="w-full bg-[#0d0e12] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-[#52ffac]"
                />
              </div>
              {assets.length > 0 && (
                <div>
                  <label className="text-[9px] font-black uppercase tracking-wider text-[#8a879d] block mb-1">
                    Equipo / Vehículo Afectado
                  </label>
                  <select
                    value={selectedAssetId}
                    onChange={e => setSelectedAssetId(e.target.value)}
                    className="w-full bg-[#0d0e12] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white outline-none focus:border-[#52ffac]"
                  >
                    {assets.map(a => (
                      <option key={a.id} value={a.id} className="bg-[#0d0e12] text-white">
                        {a.name}{a.licensePlate ? ` (${a.licensePlate})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Instrucciones de Seguridad compactas */}
          <div className="bg-[#1c1d21] border border-rose-500/25 p-5 rounded-3xl space-y-4">
            <h3 className="text-xs font-black text-rose-400 uppercase tracking-widest flex items-center gap-2">
              <AlertCircle className="w-4 h-4" /> {t('first_aid_protocol', 'Protocolo de Emergencia en Sitio')}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 text-xs">
              <div className="flex gap-3">
                <span className="shrink-0 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black">1</span>
                <p className="font-semibold text-white/90 leading-snug">
                  {t('sos_step1', 'Mantenga la calma y asegure el área para evitar accidentes adicionales.')}
                </p>
              </div>
              <div className="flex gap-3">
                <span className="shrink-0 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black">2</span>
                <p className="font-semibold text-zinc-200 leading-snug">
                  {t('sos_step2', 'Fugas de Agua/Gas: Localice la llave de paso principal y ciérrela inmediatamente.')}
                </p>
              </div>
              <div className="flex gap-3">
                <span className="shrink-0 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-black">3</span>
                <p className="font-semibold text-zinc-200 leading-snug">
                  {t('sos_step3', 'Fallas Eléctricas: No manipule cables ni tableros sin equipo de protección.')}
                </p>
              </div>
              <div className="flex gap-3 text-emerald-400">
                <div className="shrink-0 w-5 h-5 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <ShieldAlert className="w-3 h-3" />
                </div>
                <p className="text-[10px] font-black uppercase leading-snug tracking-wide">
                  {t('sos_use', 'Al presionar "Solicitar", se envía tu ubicación GPS al especialista o a Central 24/7.')}
                </p>
              </div>
            </div>
          </div>

          {/* Técnicos de Respuesta Rápida */}
          <div className="space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <h4 className="text-[10px] font-black text-[#c8c4d9] uppercase tracking-widest">
                {showingFallbackGuard
                  ? 'Especialistas de Guardia (Disponibles bajo solicitud)'
                  : t('online_specialists', 'Especialistas en Línea (Cercanos)')}
              </h4>
              <span className="px-3 py-1 bg-[#52ffac]/10 text-[#52ffac] rounded-full text-[9px] font-black uppercase">
                {t('response_time', 'Respuesta < 20 min')}
              </span>
            </div>

            {specialistList.length > 0 ? (
              <div className="grid grid-cols-1 gap-3">
                {specialistList.map(({ tech, dist }) => (
                  <div
                    key={tech.id}
                    className="bg-[#0d0e12] border border-white/10 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-rose-500/40 transition-all"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#5d3cfe]/15 border border-[#5d3cfe]/30 flex items-center justify-center text-[#c7bfff] font-black uppercase shrink-0">
                        {(tech.name || 'E')[0]}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h5 className="text-sm font-black text-white uppercase tracking-tight truncate">{tech.name}</h5>
                          <span className={`px-2 py-0.5 rounded-full text-[8px] font-black uppercase ${
                            tech.isOnline ? 'bg-[#52ffac]/15 text-[#52ffac]' : 'bg-amber-500/15 text-amber-400'
                          }`}>
                            {tech.isOnline ? '● En Línea' : 'Guardia 24/7'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] font-bold">
                          <span className="text-[#52ffac] uppercase">{(tech.category || 'especialista').replace(/_/g, ' ')}</span>
                          <span className="text-white/20">•</span>
                          <span className="text-[#c8c4d9] uppercase">
                            {tech.plan === 'enterprise' ? 'Partner Élite' : tech.plan === 'pro' ? 'Técnico Pro' : 'Verificado'}
                          </span>
                          {dist !== null && (
                            <>
                              <span className="text-white/20">•</span>
                              <span className="text-[#00d2ff] font-mono">📍 a {dist.toFixed(1)} km</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => onCallTech(tech, buildPayload())}
                      className="flex items-center justify-center gap-2 px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-[10px] font-black uppercase tracking-widest shadow-lg shadow-rose-600/20 active:scale-95 transition-all shrink-0"
                    >
                      <Phone className="w-3.5 h-3.5" /> {t('request_now', 'Solicitar Ahora')}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-5 bg-[#0d0e12] border border-dashed border-white/15 rounded-2xl text-center space-y-2">
                <p className="text-xs font-bold text-white/80">
                  No hay especialistas activos en el radar en este momento.
                </p>
                <p className="text-[11px] text-[#8a879d]">
                  Usa el botón de abajo para despachar tu emergencia con tu ubicación GPS directo a la Central MantechPro 24/7.
                </p>
              </div>
            )}

            {/* Despacho directo garantizado a Central 24/7 */}
            {onSendCentralSOS && (
              <button
                type="button"
                disabled={isDispatchingCentral}
                onClick={async () => {
                  setIsDispatchingCentral(true);
                  try {
                    await onSendCentralSOS(buildPayload());
                  } finally {
                    setIsDispatchingCentral(false);
                  }
                }}
                className="w-full py-3.5 px-5 bg-gradient-to-r from-rose-600 to-rose-500 hover:brightness-110 text-white rounded-2xl text-[10px] sm:text-xs font-black uppercase tracking-widest shadow-xl shadow-rose-600/25 flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all disabled:opacity-60"
              >
                <Send className="w-4 h-4" />
                {isDispatchingCentral
                  ? 'Enviando Alerta SOS con GPS...'
                  : 'Despachar Alerta SOS a Central 24/7 (Con Mi Ubicación)'}
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
