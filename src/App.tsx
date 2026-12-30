import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Play,
  Radar,
  Square,
} from 'lucide-react';
import {
  ActiveTab,
  FilterMode,
  NetworkDevice,
  ScanHistoryEntry,
  SortDirection,
  SortField,
  SubnetProfile,
  UpdateLogEntry,
  UpdateManifest,
} from './types';
import { lookupVendor } from './data/ouiDatabase';
import {
  DEFAULT_SUBNETS,
  ipToInt,
  parseIpRange,
  probeSimulatedDevice,
} from './utils/networkEngine';
import { CURRENT_APP_VERSION } from './utils/windowsExeKit';
import { TopBar } from './components/TopBar';
import { SideActionPanel } from './components/SideActionPanel';
import { ZipUpdateModal } from './components/ZipUpdateModal';
import { ExeKitView } from './components/ExeKitView';
import { HistoryView } from './components/HistoryView';

const STORAGE_KEYS = {
  version: 'mscanner_ip_version',
  extraOui: 'mscanner_ip_extra_oui',
  notes: 'mscanner_ip_notes',
  history: 'mscanner_ip_history',
  updateLogs: 'mscanner_ip_update_logs',
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('scanner');
  const [currentVersion, setCurrentVersion] = useState<string>(() => {
    const stored = readStorage<string>(STORAGE_KEYS.version, CURRENT_APP_VERSION);
    const toTuple = (v: string) => (v.match(/\d+/g) || [0]).map(Number);
    const a = toTuple(stored);
    const b = toTuple(CURRENT_APP_VERSION);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) {
        return (a[i] || 0) > (b[i] || 0) ? stored : CURRENT_APP_VERSION;
      }
    }
    return CURRENT_APP_VERSION;
  });
  const [extraOui, setExtraOui] = useState<Record<string, string>>(() =>
    readStorage(STORAGE_KEYS.extraOui, {})
  );
  const [customNotes, setCustomNotes] = useState<Record<string, string>>(() =>
    readStorage(STORAGE_KEYS.notes, {})
  );
  const [history, setHistory] = useState<ScanHistoryEntry[]>(() =>
    readStorage(STORAGE_KEYS.history, [])
  );
  const [updateLogs, setUpdateLogs] = useState<UpdateLogEntry[]>(() =>
    readStorage(STORAGE_KEYS.updateLogs, [])
  );

  // Subnet & scan state
  const [selectedSubnetId, setSelectedSubnetId] = useState<string>(DEFAULT_SUBNETS[0].id);
  const [rangeInput, setRangeInput] = useState<string>(DEFAULT_SUBNETS[0].range);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [devices, setDevices] = useState<NetworkDevice[]>(() => {
    const { ips } = parseIpRange(DEFAULT_SUBNETS[0].range);
    const savedOui = readStorage<Record<string, string>>(STORAGE_KEYS.extraOui, {});
    return ips.map((ip) => probeSimulatedDevice(ip, savedOui));
  });
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(100);
  const [scanLabel, setScanLabel] = useState('Varredura concluída');
  const scanTimerRef = useRef<number | null>(null);

  // Filtering & sorting
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [sortField, setSortField] = useState<SortField>('ip');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  // Selection & modals
  const [selectedIp, setSelectedIp] = useState<string | null>('192.168.1.32');
  const [updaterOpen, setUpdaterOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const activeSubnet: SubnetProfile = useMemo(
    () => DEFAULT_SUBNETS.find((s) => s.id === selectedSubnetId) || DEFAULT_SUBNETS[0],
    [selectedSubnetId]
  );

  const notify = (message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.version, JSON.stringify(currentVersion));
  }, [currentVersion]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.extraOui, JSON.stringify(extraOui));
  }, [extraOui]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(customNotes));
  }, [customNotes]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history.slice(0, 25)));
  }, [history]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.updateLogs, JSON.stringify(updateLogs));
  }, [updateLogs]);

  useEffect(() => {
    return () => {
      if (scanTimerRef.current !== null) window.clearInterval(scanTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const stopScan = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    setIsScanning(false);
    setScanLabel('Varredura interrompida');
  };

  const startScan = (overrideRange?: string, overrideSubnetName?: string) => {
    const targetRange = overrideRange ?? rangeInput;
    const { ips, error } = parseIpRange(targetRange);
    if (error) {
      setRangeError(error);
      return;
    }
    setRangeError(null);
    stopScan();

    setDevices([]);
    setSelectedIp(null);
    setIsScanning(true);
    setScanProgress(0);
    setScanLabel(`Verificando 0 de ${ips.length} endereços...`);

    const startedAt = Date.now();
    const collected: NetworkDevice[] = [];
    let index = 0;
    let autoSelected = false;
    const batchSize = Math.max(1, Math.min(3, Math.ceil(ips.length / 60)));

    scanTimerRef.current = window.setInterval(() => {
      const slice = ips.slice(index, index + batchSize);
      if (slice.length === 0) {
        if (scanTimerRef.current !== null) {
          window.clearInterval(scanTimerRef.current);
          scanTimerRef.current = null;
        }
        setIsScanning(false);
        setScanProgress(100);
        const used = collected.filter((d) => d.status === 'used').length;
        const free = collected.length - used;
        setScanLabel('Varredura concluída');

        const entry: ScanHistoryEntry = {
          id: `${Date.now()}`,
          timestamp: new Date().toLocaleString('pt-BR'),
          range: targetRange,
          subnetName: overrideSubnetName ?? activeSubnet.name,
          totalIps: collected.length,
          usedCount: used,
          freeCount: free,
          durationMs: Date.now() - startedAt,
          devices: collected,
        };
        setHistory((prev) => [entry, ...prev].slice(0, 25));

        if (!autoSelected) {
          const firstUsed = collected.find((d) => d.status === 'used');
          if (firstUsed) setSelectedIp(firstUsed.ip);
        }
        return;
      }

      const probed = slice.map((ip) => probeSimulatedDevice(ip, extraOui));
      collected.push(...probed);
      index += slice.length;

      if (!autoSelected) {
        const firstUsed = probed.find((d) => d.status === 'used');
        if (firstUsed) {
          autoSelected = true;
          setSelectedIp(firstUsed.ip);
        }
      }

      const usedSoFar = collected.filter((d) => d.status === 'used').length;
      setDevices([...collected]);
      const pct = Math.round((index / ips.length) * 100);
      setScanProgress(pct);
      setScanLabel(`Verificando ${index} de ${ips.length} · ${usedSoFar} usados encontrados...`);
    }, 45);
  };

  const handleAutoDetect = () => {
    const curIdx = DEFAULT_SUBNETS.findIndex((s) => s.id === selectedSubnetId);
    const next = DEFAULT_SUBNETS[(curIdx + 1) % DEFAULT_SUBNETS.length];
    setSelectedSubnetId(next.id);
    setRangeInput(next.range);
    setRangeError(null);
    notify(`Rede detectada: ${next.cidr}`);
    startScan(next.range, next.name);
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const usedCount = useMemo(
    () => devices.filter((d) => d.status === 'used').length,
    [devices]
  );
  const freeCount = devices.length - usedCount;

  const filteredDevices = useMemo(() => {
    const list = devices.filter((d) => {
      if (filterMode === 'used' && d.status !== 'used') return false;
      if (filterMode === 'free' && d.status !== 'free') return false;
      return true;
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortField === 'ip') {
        cmp = ipToInt(a.ip) - ipToInt(b.ip);
      } else if (sortField === 'status') {
        cmp = a.status.localeCompare(b.status);
      } else {
        cmp = a[sortField].localeCompare(b[sortField]);
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [devices, filterMode, sortField, sortDir]);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.ip === selectedIp) || null,
    [devices, selectedIp]
  );

  const handleSaveNote = (key: string, note: string) => {
    setCustomNotes((prev) => {
      const next = { ...prev };
      if (note) {
        next[key] = note;
      } else {
        delete next[key];
      }
      return next;
    });
  };

  const handleApplyUpdate = (manifest: UpdateManifest, fileName: string) => {
    const addedCount = manifest.extraOui ? Object.keys(manifest.extraOui).length : 0;
    const mergedOui = manifest.extraOui ? { ...extraOui, ...manifest.extraOui } : extraOui;
    setExtraOui(mergedOui);
    setCurrentVersion(manifest.version);

    // Re-resolve vendors for existing devices with updated OUI database
    if (addedCount > 0) {
      setDevices((prev) =>
        prev.map((d) =>
          d.mac !== '-' ? { ...d, vendor: lookupVendor(d.mac, mergedOui) } : d
        )
      );
    }

    const logEntry: UpdateLogEntry = {
      version: manifest.version,
      appliedAt: new Date().toLocaleString('pt-BR'),
      fileName,
      notes: manifest.changelog || [],
      addedVendors: addedCount,
    };
    setUpdateLogs((prev) => [logEntry, ...prev]);
    notify(`Atualização v${manifest.version} aplicada com sucesso!`);
  };

  const handleLoadHistory = (entry: ScanHistoryEntry) => {
    stopScan();
    setRangeInput(entry.range);
    setDevices(entry.devices);
    setScanProgress(100);
    setScanLabel(`Carregado do histórico (${entry.timestamp})`);
    const firstUsed = entry.devices.find((d) => d.status === 'used');
    setSelectedIp(firstUsed?.ip || entry.devices[0]?.ip || null);
    setActiveTab('scanner');
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-600" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-sky-400" aria-hidden="true" />
    ) : (
      <ArrowDown className="w-3 h-3 text-sky-400" aria-hidden="true" />
    );
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#0b1120] text-slate-100">
      <TopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenUpdater={() => setUpdaterOpen(true)}
        historyCount={history.length}
      />

      {activeTab === 'exe_kit' ? (
        <ExeKitView currentVersion={currentVersion} onNotify={notify} />
      ) : activeTab === 'history' ? (
        <HistoryView
          history={history}
          onLoadScan={handleLoadHistory}
          onClearHistory={() => {
            setHistory([]);
            notify('Histórico limpo.');
          }}
        />
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Main Scanner Workspace */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0">
            {/* Control toolbar */}
            <section className="shrink-0 bg-[#0f172a] border-b border-slate-800/80 px-5 py-3.5 space-y-3">
              <div className="flex flex-wrap items-end gap-2.5">
                {/* Auto-detected IP Range only (with CIDR prefix) */}
                <div className="flex-1 min-w-[260px] max-w-lg">
                  <label
                    htmlFor="ip-range-input"
                    className="block text-xs font-medium text-slate-400 mb-1"
                  >
                    Faixa de IP <span className="font-mono text-slate-300">/{activeSubnet.cidr.split('/')[1]}</span>
                  </label>
                  <input
                    id="ip-range-input"
                    type="text"
                    value={rangeInput}
                    onChange={(e) => {
                      setRangeInput(e.target.value);
                      if (rangeError) setRangeError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') startScan();
                    }}
                    placeholder="Ex: 192.168.1.1-192.168.1.254 ou 192.168.0.1/16"
                    className="w-full h-9 rounded-md bg-[#0b1120] border border-slate-700/80 px-3 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                  />
                </div>

                {/* Scan / Stop / Auto-detect buttons */}
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startScan()}
                    disabled={isScanning}
                    className="h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold text-slate-950 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                    Verificar
                  </button>
                  <button
                    type="button"
                    onClick={stopScan}
                    disabled={!isScanning}
                    className="h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-35 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Parar
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoDetect}
                    className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-200 border border-slate-700 hover:border-slate-500 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Radar className="w-3.5 h-3.5 text-sky-400" aria-hidden="true" />
                    Detectar Rede
                  </button>
                </div>
              </div>

              {rangeError && (
                <p className="text-xs text-rose-400">{rangeError}</p>
              )}

              {/* Filters, quiet inline metrics & search */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4">
                  {/* Interactive segmented filter */}
                  <div
                    role="group"
                    aria-label="Filtrar por status do IP"
                    className="inline-flex items-center p-0.5 rounded-md bg-[#0b1120] border border-slate-800"
                  >
                    {(
                      [
                        { id: 'all', label: `Todos (${devices.length})` },
                        { id: 'used', label: `Usados (${usedCount})` },
                        { id: 'free', label: `Livres (${freeCount})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFilterMode(opt.id)}
                        className={`min-w-[86px] px-3 py-1 text-xs font-medium tabular-nums rounded transition-colors whitespace-nowrap cursor-pointer ${
                          filterMode === opt.id
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Clean unboxed metadata */}
                  <div className="hidden xl:flex items-center gap-2 text-xs text-slate-400">
                    <span className="text-slate-300 font-medium">{scanLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Gateway <span className="font-mono text-slate-300">{activeSubnet.gateway}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Seu IP <span className="font-mono text-slate-300">{activeSubnet.localIp}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">v{currentVersion}</span>
                  </div>
                </div>

              </div>
            </section>

            {/* Thin progress bar */}
            <div className="h-[3px] w-full bg-slate-900 shrink-0 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-transform duration-150 origin-left"
                style={{ transform: `scaleX(${Math.max(0, Math.min(100, scanProgress)) / 100})` }}
              />
            </div>

            {/* Subtle sandbox notice */}
            <div className="shrink-0 px-5 py-1.5 bg-[#0b1120] border-b border-slate-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                Pré-visualização no navegador (dados demonstrativos de sub-rede). Para varredura real da sua rede local, use o aplicativo Windows.
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('exe_kit')}
                className="text-sky-400 hover:text-sky-300 font-medium whitespace-nowrap cursor-pointer"
              >
                Baixar Kit MScanner IP.exe
              </button>
            </div>

            {/* Compact Data Table with cell grid lines */}
            <div className="flex-1 overflow-auto min-h-0">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="sticky top-0 z-10 bg-[#111827] text-slate-300">
                  <tr className="border-b border-slate-700/90">
                    {(
                      [
                        { field: 'ip', label: 'Endereço IP' },
                        { field: 'status', label: 'Status' },
                        { field: 'hostname', label: 'Nome / Hostname' },
                        { field: 'mac', label: 'Endereço MAC' },
                        { field: 'vendor', label: 'Fabricante' },
                      ] as const
                    ).map((col) => (
                      <th
                        key={col.field}
                        className="py-1.5 px-2.5 font-semibold whitespace-nowrap select-none text-left border-r border-slate-800/90"
                      >
                        <button
                          type="button"
                          onClick={() => handleSort(col.field)}
                          className="inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer"
                        >
                          {col.label}
                          {renderSortIcon(col.field)}
                        </button>
                      </th>
                    ))}
                    <th className="py-1.5 px-2.5 font-semibold whitespace-nowrap">
                      Portas / Serviços
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevices.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-16 text-center text-slate-500 text-xs">
                        {isScanning
                          ? 'Iniciando varredura dos endereços IP...'
                          : 'Nenhum endereço encontrado com os filtros atuais.'}
                      </td>
                    </tr>
                  ) : (
                    filteredDevices.map((device) => {
                      const isSelected = device.ip === selectedIp;
                      const noteKey = device.mac !== '-' ? device.mac : device.ip;
                      const note = customNotes[noteKey];
                      const isUsed = device.status === 'used';

                      return (
                        <tr
                          key={device.ip}
                          onClick={() => setSelectedIp(device.ip)}
                          className={`h-7 border-b border-slate-800/80 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-sky-600/25 text-white'
                              : isUsed
                                ? 'hover:bg-slate-800/50 text-slate-200'
                                : 'hover:bg-slate-800/30 text-slate-500'
                          }`}
                        >
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap font-medium border-r border-slate-800/80">
                            <span
                              className={
                                isUsed
                                  ? isSelected
                                    ? 'text-rose-400'
                                    : 'text-rose-500'
                                  : isSelected
                                    ? 'text-emerald-400'
                                    : 'text-emerald-500'
                              }
                            >
                              {device.ip}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap font-medium border-r border-slate-800/80">
                            {isUsed ? (
                              <span className={isSelected ? 'text-rose-400' : 'text-rose-500'}>
                                Usado
                              </span>
                            ) : (
                              <span className={isSelected ? 'text-emerald-400' : 'text-emerald-500'}>
                                Livre
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap min-w-[130px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-200' : 'text-slate-600'}>
                              {device.hostname}
                            </span>
                            {note && (
                              <span className="ml-1.5 text-[10px] text-amber-300/90">
                                ({note})
                              </span>
                            )}
                          </td>
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap min-w-[155px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-200' : 'text-slate-600'}>
                              {device.mac}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 whitespace-nowrap min-w-[200px] border-r border-slate-800/80">
                            <span className={isUsed ? 'text-slate-300' : 'text-slate-600'}>
                              {device.vendor}
                            </span>
                          </td>
                          <td className="px-2.5 py-0.5 font-mono whitespace-nowrap text-[11px]">
                            {device.openPorts.length > 0 ? (
                              <span className={isSelected ? 'text-sky-200' : 'text-slate-400'}>
                                {device.openPorts.map((p) => `${p.port}/${p.label}`).join(' · ')}
                              </span>
                            ) : (
                              <span className="text-slate-600">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

          </main>

          {/* Right side action + embedded Ping CMD panel */}
          <SideActionPanel
            device={selectedDevice}
            note={
              selectedDevice
                ? customNotes[selectedDevice.mac !== '-' ? selectedDevice.mac : selectedDevice.ip] || ''
                : ''
            }
            onSaveNote={handleSaveNote}
            onNotify={notify}
          />
        </div>
      )}

      {/* Modals */}

      <ZipUpdateModal
        open={updaterOpen}
        currentVersion={currentVersion}
        updateLogs={updateLogs}
        onClose={() => setUpdaterOpen(false)}
        onApplyUpdate={handleApplyUpdate}
        onNotify={notify}
      />

      {/* Toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 right-5 z-50 px-4 py-2.5 rounded-md bg-slate-900 border border-slate-700 text-xs font-medium text-slate-100 animate-fade-in"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
