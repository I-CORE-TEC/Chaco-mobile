import React, { useState, useEffect, useRef } from 'react';
import { View } from 'react-native';
import { escucharReconexion } from '../services/conectividad';
import { repetirMientrasActiva } from '../services/sincronizacionPeriodica';

import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import HomeScreen from '../screens/HomeScreen';
import Banner from '../components/Banner';
import BottomNav from '../components/BottomNav';
import AvisosBandeja from '../components/AvisosBandeja';
import useBotonAtras from '../hooks/useBotonAtras';
import useAvisos from '../hooks/useAvisos';
import PageTransition from '../components/PageTransition';
import RelevamientosScreen from '../screens/RelevamientosScreen';
import RelevamientoDetailScreen from '../screens/RelevamientoDetailScreen';
import CuentaScreen from '../screens/CuentaScreen';
import relevamientoService from '../services/relevamientoService';
import { hayBorradoresBecas } from '../services/becasBorrador';
import { resumenSyncManual } from '../utils/syncManual';

const NEW_RELEVAMIENTO_STATES = ['ASIGNADO'];

// Entradas de la barra inferior de Becas (la misma lista para todos los roles del módulo).
const PESTANAS = [
  { id: 'Inicio', label: 'Inicio', icon: 'home-outline', activeIcon: 'home' },
  { id: 'Relevamientos', label: 'Relevamientos', icon: 'clipboard-outline', activeIcon: 'clipboard' },
  { id: 'Cuenta', label: 'Cuenta', icon: 'person-circle-outline', activeIcon: 'person-circle' },
];

// Módulo Becas. Se monta solo con sesión y Becas activo: su sincronización de fondo y
// sus avisos no corren mientras se trabaja en otro módulo.
export default function BecasApp({ onCambiarModulo }) {
  const { showAlert, showToast } = useToast();
  const Alert = { alert: showAlert };
  const { user, logout } = useAuth();
  const displayName = user?.nombre || user?.username || 'Usuario';

  const [activeTab, setActiveTab] = useState('Inicio');
  const [selectedRelevamientoId, setSelectedRelevamientoId] = useState(null);
  const [avisosVisible, setAvisosVisible] = useState(false);

  // Avisos dentro de la app: un toast cuando entra uno nuevo con la app abierta.
  const avisos = useAvisos({
    activo: true,
    userId: user?.id,
    onNuevos: (creados) => showToast({
      type: 'info',
      title: creados.length === 1 ? creados[0].titulo : `Tenés ${creados.length} avisos nuevos`,
      message: creados.length === 1 ? creados[0].texto : 'Abrí Notificaciones para verlos.',
      duration: 6000,
    }),
  });

  const [syncStatus, setSyncStatus] = useState('synced');
  const [syncPendingCount, setSyncPendingCount] = useState(0);
  const [newRelevamientosCount, setNewRelevamientosCount] = useState(0);
  const [assignedRelevamientos, setAssignedRelevamientos] = useState([]);
  const syncInProgressRef = useRef(false);
  const reconnectDebounceRef = useRef(null);

  const runBackgroundSync = async () => {
    if (syncInProgressRef.current) return;
    syncInProgressRef.current = true;
    try {
      await relevamientoService.syncPendingOperations();
    } catch {
      // Sin conectividad o error temporal: se mantiene en cola.
    } finally {
      syncInProgressRef.current = false;
      await refreshSyncStatus();
      // Sin await: los avisos nunca demoran ni cortan la sincronización.
      avisos.alSincronizar();
    }
  };

  const refreshSyncStatus = async () => {
    const pendingRelevamientos = await relevamientoService.getPendingCount();
    setSyncPendingCount(pendingRelevamientos);
    setSyncStatus(pendingRelevamientos > 0 ? 'pending' : 'synced');
  };

  const refreshNewRelevamientosCount = async () => {
    try {
      const result = await relevamientoService.getRelevamientos({ refreshFromRemote: true });
      avisos.alRefrescarRelevamientos(result);
      setAssignedRelevamientos(result.records || []);
      const nextCount = (result.records || []).filter((item) =>
        NEW_RELEVAMIENTO_STATES.includes(String(item.estado || '').toUpperCase())
      ).length;
      setNewRelevamientosCount(nextCount);
    } catch {
      setAssignedRelevamientos([]);
      setNewRelevamientosCount(0);
    }
  };

  useEffect(() => {
    runBackgroundSync();
    refreshNewRelevamientosCount();
    const dejarDeRepetir = repetirMientrasActiva(async () => {
      await runBackgroundSync();
      await refreshNewRelevamientosCount();
    });
    const unsubscribeNetInfo = escucharReconexion(() => {
      if (reconnectDebounceRef.current) {
        clearTimeout(reconnectDebounceRef.current);
      }
      reconnectDebounceRef.current = setTimeout(async () => {
        await runBackgroundSync();
        await refreshNewRelevamientosCount();
      }, 1800);
    });

    return () => {
      dejarDeRepetir();
      unsubscribeNetInfo?.();
      if (reconnectDebounceRef.current) {
        clearTimeout(reconnectDebounceRef.current);
      }
    };
  }, []);

  const handleTabPress = (tab) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
  };

  const cerrarDetalle = () => {
    setSelectedRelevamientoId(null);
    refreshNewRelevamientosCount();
  };

  // Atrás de Android y del navegador: con un relevamiento abierto decide su pantalla (del formulario al
  // detalle y del detalle a la lista); desde Cuenta o Relevamientos vuelve a Inicio.
  const atrasDelDetalle = useRef(null);
  useBotonAtras({
    activo: !!selectedRelevamientoId || activeTab !== 'Inicio',
    alAtras: () => {
      if (!selectedRelevamientoId) handleTabPress('Inicio');
      else if (atrasDelDetalle.current) atrasDelDetalle.current();
      else cerrarDetalle();
    },
  });

  const cerrarSesion = () => {
    setAvisosVisible(false);
    logout();
    setActiveTab('Inicio');
    setSelectedRelevamientoId(null);
  };

  const confirmarCierreDeSesion = async () => {
    const [pendientes, borrador] = await Promise.all([
      relevamientoService.getPendingCount().catch(() => 0),
      hayBorradoresBecas(),
    ]);
    if (!pendientes && !borrador) {
      cerrarSesion();
      return;
    }
    const avisosDeSalida = [
      pendientes === 1 ? 'Tenés 1 envío sin sincronizar; queda en este teléfono y se envía cuando vuelvas a entrar con este usuario.' : null,
      pendientes > 1 ? `Tenés ${pendientes} envíos sin sincronizar; quedan en este teléfono y se envían cuando vuelvas a entrar con este usuario.` : null,
      borrador ? 'Hay una persona a medio cargar: ese borrador se borra al salir.' : null,
    ].filter(Boolean);
    Alert.alert('Cerrar sesión', avisosDeSalida.join('\n\n'), [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Salir', style: 'destructive', onPress: cerrarSesion },
    ]);
  };

  const renderScreen = () => {
    switch (activeTab) {
      case 'Cuenta':
        return (
          <CuentaScreen
            avisosNoLeidos={avisos.noLeidos}
            onOpenAvisos={() => setAvisosVisible(true)}
            onCambiarModulo={onCambiarModulo && (() => {
              setAvisosVisible(false);
              onCambiarModulo();
            })}
            onLogout={confirmarCierreDeSesion}
          />
        );
      case 'Relevamientos':
        return (
          <RelevamientosScreen
            onOpenRelevamiento={(id) => setSelectedRelevamientoId(id)}
          />
        );
      default:
      return (
          <HomeScreen
            onOpenRelevamientos={() => handleTabPress('Relevamientos')}
            onOpenRelevamiento={(id) => setSelectedRelevamientoId(id)}
            onRefresh={handleHomeRefresh}
            assignedRelevamientos={assignedRelevamientos}
          />
        );
    }
  };

  const abrirAviso = async (aviso) => {
    await avisos.leer(aviso);
    setAvisosVisible(false);
    if (aviso.relevamiento_id) {
      const id = String(aviso.relevamiento_id);
      setSelectedRelevamientoId(/^\d+$/.test(id) ? Number(id) : id);
    }
  };

  const handleManualSync = async () => {
    if (syncInProgressRef.current) return;

    try {
      syncInProgressRef.current = true;
      setSyncStatus('syncing');
      const relevamientoResult = await relevamientoService.retryFailedOperations();

      await refreshSyncStatus();

      const { title, message } = resumenSyncManual(relevamientoResult);
      Alert.alert(title, message);
    } catch (error) {
      setSyncStatus('pending');
      Alert.alert('Sincronizacion', error?.message || 'No se pudo sincronizar.');
    } finally {
      syncInProgressRef.current = false;
      await refreshSyncStatus();
      avisos.alSincronizar();
    }
  };

  const handleHomeRefresh = async () => {
    await runBackgroundSync();
    await refreshNewRelevamientosCount();
    await refreshSyncStatus();
  };

  return (
    <>
      <View style={{ flex: 1 }}>
        {selectedRelevamientoId ? (
          <RelevamientoDetailScreen
            relevamientoId={selectedRelevamientoId}
            onClose={cerrarDetalle}
            atrasRef={atrasDelDetalle}
            syncStatus={syncStatus}
            syncPendingCount={syncPendingCount}
            onSyncPress={handleManualSync}
          />
        ) : (
          <>
            <Banner
              title={activeTab === 'Inicio' ? `Hola, ${displayName}` : activeTab}
              syncStatus={syncStatus}
              syncPendingCount={syncPendingCount}
              onSyncPress={handleManualSync}
              showBackButton={activeTab !== 'Inicio'}
              onBackPress={() => handleTabPress('Inicio')}
              preserveTitleCase={activeTab === 'Inicio'}
            />

            <View style={{ flex: 1 }}>
              <PageTransition activeTab={activeTab}>
                {renderScreen()}
              </PageTransition>
            </View>

            <BottomNav
              items={PESTANAS.map((item) => ({
                ...item,
                punto: item.id === 'Relevamientos' && newRelevamientosCount > 0,
                cantidad: item.id === 'Cuenta' ? avisos.noLeidos : 0,
              }))}
              activeTab={activeTab}
              onTabPress={handleTabPress}
            />
          </>
        )}
      </View>

      <AvisosBandeja
        visible={avisosVisible}
        avisos={avisos.avisos}
        noLeidos={avisos.noLeidos}
        onClose={() => setAvisosVisible(false)}
        onPressAviso={abrirAviso}
        onMarcarTodo={avisos.leerTodo}
      />
    </>
  );
}
