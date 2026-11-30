import React, { createContext, useState, useContext } from 'react';
import { Asset, JobRequest } from '../types';

interface UIContextType {
  // Modal States
  modals: {
    asset: boolean;
    fuel: boolean;
    preTrip: boolean;
    tech: boolean;
    editTech: boolean;
    editProfile: boolean;
    report: boolean;
    signature: boolean;
    support: boolean;
    corpSupport: boolean;
    scanner: boolean;
    videoCall: boolean;
    credential: boolean;
    auth: boolean;
    demo: boolean;
    payment: boolean;
    unforeseen: boolean;
    material: boolean;
    checkpoint: boolean;
    routeStart: boolean;
    engineeringReport: boolean;
    quote: boolean;
    priceAdjustment: boolean;
    reason: boolean;
    confirmation: boolean;
    info: boolean;
    notification: boolean;
    subscriptions: boolean;
    chatbot: boolean;
    quickActions: boolean;
  };


  // Active Data for Modals
  activeData: {
    asset: Asset | null;
    tech: any | null;
    request: JobRequest | null;
    requestId: string | null;
    videoRoom: string;
    isVoiceOnly: boolean;
    plan: any | null;
    reasonTitle: string;
    reasonPlaceholder: string;
    onReasonConfirm: (val: string) => void;
    confTitle: string;
    confMessage: string;
    onConfConfirm: () => void;
    confType: 'danger' | 'info' | 'success';
    infoSlug: string;
  };

  // Actions
  openModal: (modalName: keyof UIContextType['modals'], data?: any) => void;
  closeModal: (modalName: keyof UIContextType['modals']) => void;
  closeAllModals: () => void;

  // Tabs
  tabs: {
    client: string;
    tech: string;
    admin: string;
    driver: string;
  };
  setTab: (role: 'client' | 'tech' | 'admin' | 'driver', tab: string) => void;

  // Deep-link focus (e.g. al tocar una notificación de mantenimiento en el celular)
  focusedAssetId: string | null;
  setFocusedAssetId: (assetId: string | null) => void;
}

const UIContext = createContext<UIContextType | undefined>(undefined);

export const UIProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [modals, setModals] = useState<UIContextType['modals']>({
    asset: false, fuel: false, preTrip: false, tech: false, editTech: false, editProfile: false,
    report: false, signature: false, support: false, corpSupport: false,
    scanner: false, videoCall: false, credential: false, auth: false,
    demo: false, payment: false, unforeseen: false, material: false,
    checkpoint: false, routeStart: false, engineeringReport: false, quote: false, priceAdjustment: false, reason: false, confirmation: false, info: false,
    notification: false, subscriptions: false, chatbot: false, quickActions: false
  });


  const [activeData, setActiveData] = useState<UIContextType['activeData']>({
    asset: null, tech: null, request: null, requestId: null,
    videoRoom: '', isVoiceOnly: false, plan: null,
    reasonTitle: '', reasonPlaceholder: '', onReasonConfirm: () => {},
    confTitle: '', confMessage: '', onConfConfirm: () => {}, confType: 'info',
    infoSlug: ''
  });

  const [tabs, setTabs] = useState<UIContextType['tabs']>({
    client: 'dashboard',
    tech: 'received',
    admin: 'finance',
    driver: 'cockpit'
  });
  const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null);

  const openModal = (name: keyof UIContextType['modals'], data?: any) => {
    setActiveData(prev => {
      const next = { ...prev };
      // Al abrir el modal de activo sin pasar un equipo, siempre limpiar el activo previo
      // para evitar intentar editar/actualizar un equipo viejo o ya eliminado
      if (name === 'asset' && (!data || !data.asset)) {
        next.asset = null;
      }
      if (data) {
        Object.assign(next, data);
      }
      return next;
    });
    setModals(prev => ({ ...prev, [name]: true }));
  };

  const closeModal = (name: keyof UIContextType['modals']) => {
    setModals(prev => ({ ...prev, [name]: false }));
    if (name === 'asset') {
      setActiveData(prev => ({ ...prev, asset: null }));
    }
  };

  const closeAllModals = () => {
    const closed = Object.keys(modals).reduce((acc, key) => ({
      ...acc, [key]: false
    }), {} as UIContextType['modals']);
    setModals(closed);
    setActiveData(prev => ({ ...prev, asset: null }));
  };

  const setTab = (role: 'client' | 'tech' | 'admin' | 'driver', tab: string) => {
    setTabs(prev => ({ ...prev, [role]: tab }));
  };

  return (
    <UIContext.Provider value={{ modals, activeData, openModal, closeModal, closeAllModals, tabs, setTab, focusedAssetId, setFocusedAssetId }}>
      {children}
    </UIContext.Provider>
  );
};

export const useUI = () => {
  const context = useContext(UIContext);
  if (!context) throw new Error('useUI must be used within UIProvider');
  return context;
};
