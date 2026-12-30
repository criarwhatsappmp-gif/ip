import { NetworkDevice, OpenPort, SubnetProfile } from '../types';
import { lookupVendor } from '../data/ouiDatabase';

export const DEFAULT_SUBNETS: SubnetProfile[] = [
  {
    id: 'lan-escritorio',
    name: 'Rede Principal (Escritório)',
    interfaceName: 'Ethernet · Gigabit LAN',
    cidr: '192.168.1.0/24',
    range: '192.168.1.1-192.168.1.50',
    gateway: '192.168.1.1',
    localIp: '192.168.1.24',
    dns: '192.168.1.1 / 1.1.1.1',
    mask: '255.255.255.0',
  },
  {
    id: 'lan-filial',
    name: 'Rede Secundária / Residencial',
    interfaceName: 'Wi-Fi · Adaptador Wireless',
    cidr: '192.168.0.0/24',
    range: '192.168.0.1-192.168.0.60',
    gateway: '192.168.0.1',
    localIp: '192.168.0.15',
    dns: '8.8.8.8 / 8.8.4.4',
    mask: '255.255.255.0',
  },
  {
    id: 'corp-vlan',
    name: 'Rede Corporativa (VLAN 10)',
    interfaceName: 'Ethernet · Tronco Corporativo',
    cidr: '10.0.0.0/24',
    range: '10.0.0.1-10.0.0.40',
    gateway: '10.0.0.1',
    localIp: '10.0.0.18',
    dns: '10.0.0.2 / 10.0.0.3',
    mask: '255.255.255.0',
  },
  {
    id: 'cftv-vlan',
    name: 'Rede CFTV / Câmeras',
    interfaceName: 'Ethernet 2 · PoE Câmeras',
    cidr: '172.16.10.0/24',
    range: '172.16.10.1-172.16.10.35',
    gateway: '172.16.10.1',
    localIp: '172.16.10.100',
    dns: '172.16.10.1',
    mask: '255.255.255.0',
  },
];

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return -1;
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export function intToIp(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

export function isValidIpv4(ip: string): boolean {
  return ipToInt(ip) >= 0;
}

/**
 * Parses formats:
 *  - 192.168.1.1-192.168.1.50
 *  - 192.168.1.1-254
 *  - 192.168.1.0/24
 *  - 192.168.1.10 (single IP)
 */
export function parseIpRange(input: string): { ips: string[]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ips: [], error: 'Informe uma faixa de IP válida (ex: 192.168.1.1-192.168.1.50).' };
  }

  // CIDR format: 192.168.1.0/24
  if (trimmed.includes('/')) {
    const [baseIp, prefixStr] = trimmed.split('/');
    const baseInt = ipToInt(baseIp);
    const prefix = Number(prefixStr);
    if (baseInt < 0 || Number.isNaN(prefix) || prefix < 22 || prefix > 32) {
      return { ips: [], error: 'CIDR inválido. Use prefixos entre /22 e /32 (ex: 192.168.1.0/24).' };
    }
    const hostBits = 32 - prefix;
    const mask = hostBits === 32 ? 0 : (0xffffffff << hostBits) >>> 0;
    const network = (baseInt & mask) >>> 0;
    const total = Math.pow(2, hostBits);
    const start = total > 2 ? network + 1 : network;
    const end = total > 2 ? network + total - 2 : network + total - 1;
    const ips: string[] = [];
    for (let cur = start; cur <= end && ips.length < 512; cur++) {
      ips.push(intToIp(cur));
    }
    return { ips };
  }

  // Range format: 192.168.1.1-192.168.1.50 or 192.168.1.1-50
  if (trimmed.includes('-')) {
    const [startRaw, endRaw] = trimmed.split('-').map((s) => s.trim());
    const startInt = ipToInt(startRaw);
    if (startInt < 0) {
      return { ips: [], error: 'IP inicial inválido. Exemplo: 192.168.1.1-192.168.1.50.' };
    }

    let endInt: number;
    if (/^\d{1,3}$/.test(endRaw)) {
      const lastOctet = Number(endRaw);
      if (lastOctet < 0 || lastOctet > 255) {
        return { ips: [], error: 'Octeto final inválido (deve ser entre 0 e 255).' };
      }
      const prefix = startRaw.split('.').slice(0, 3).join('.');
      endInt = ipToInt(`${prefix}.${lastOctet}`);
    } else {
      endInt = ipToInt(endRaw);
    }

    if (endInt < 0) {
      return { ips: [], error: 'IP final inválido. Exemplo: 192.168.1.1-192.168.1.254.' };
    }
    if (endInt < startInt) {
      return { ips: [], error: 'O IP final precisa ser maior ou igual ao IP inicial.' };
    }
    const count = endInt - startInt + 1;
    if (count > 512) {
      return { ips: [], error: 'Limite de 512 endereços por varredura no modo navegador.' };
    }
    const ips: string[] = [];
    for (let cur = startInt; cur <= endInt; cur++) {
      ips.push(intToIp(cur));
    }
    return { ips };
  }

  // Single IP
  if (isValidIpv4(trimmed)) {
    return { ips: [trimmed] };
  }

  return {
    ips: [],
    error: 'Formato não reconhecido. Use 192.168.1.1-192.168.1.50, 192.168.1.1-254 ou 192.168.1.0/24.',
  };
}

// Known realistic devices mapped by last octet per subnet prefix
interface SeedDevice {
  hostname: string;
  mac: string;
  vendor?: string;
  category: NetworkDevice['category'];
  latency: number;
  ttl: number;
  ports: OpenPort[];
  netbios?: string;
  isGateway?: boolean;
}

const KNOWN_192_168_1: Record<number, SeedDevice> = {
  1: {
    hostname: 'gw-mikrotik.lan',
    mac: '04:01:A1:C0:D8:90',
    vendor: 'Router / Gateway',
    category: 'router',
    latency: 1,
    ttl: 64,
    isGateway: true,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
      { port: 22, protocol: 'TCP', label: 'SSH' },
      { port: 8291, protocol: 'TCP', label: 'WinBox' },
    ],
  },
  3: {
    hostname: 'dvr-recepcao.lan',
    mac: '84:7B:EB:FC:FE:31',
    vendor: 'Intelbras',
    category: 'camera',
    latency: 4,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 554, protocol: 'TCP', label: 'RTSP' },
      { port: 37777, protocol: 'TCP', label: 'Intelbras' },
    ],
  },
  5: {
    hostname: 'PC-FINANCEIRO-01',
    mac: '6C:2B:59:FC:C7:8E',
    vendor: 'Dell Inc.',
    category: 'workstation',
    latency: 2,
    ttl: 128,
    netbios: 'FINANCEIRO-01',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  6: {
    hostname: 'PC-ATENDIMENTO-02',
    mac: '98:E7:43:F4:97:DE',
    vendor: 'Dell Inc.',
    category: 'workstation',
    latency: 2,
    ttl: 128,
    netbios: 'ATEND-02',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  7: {
    hostname: 'SMART-TV-SALA',
    mac: 'AE:90:15:AF:A4:D8',
    category: 'iot',
    latency: 14,
    ttl: 64,
    ports: [{ port: 8008, protocol: 'TCP', label: 'Cast' }],
  },
  10: {
    hostname: 'SRV-ARQUIVOS',
    mac: 'A4:BA:DB:39:10:97',
    vendor: 'Dell Inc.',
    category: 'server',
    latency: 1,
    ttl: 128,
    netbios: 'SRV-FILES',
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  14: {
    hostname: 'ATA-INTELBRAS-01',
    mac: '44:3B:32:8F:37:61',
    vendor: 'Intelbras',
    category: 'ip_phone',
    latency: 3,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 5060, protocol: 'UDP', label: 'SIP' },
    ],
  },
  15: {
    hostname: 'PC-GERENCIA',
    mac: 'A4:BA:DB:39:10:95',
    vendor: 'Dell Inc.',
    category: 'workstation',
    latency: 2,
    ttl: 128,
    netbios: 'GERENCIA-DELL',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  16: {
    hostname: 'CAM-ENTRADA-01',
    mac: 'EC:74:D7:16:59:1C',
    vendor: 'Intelbras',
    category: 'camera',
    latency: 5,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 554, protocol: 'TCP', label: 'RTSP' },
    ],
  },
  18: {
    hostname: 'RAMAL-104-VENDAS',
    mac: 'EC:74:D7:73:0D:D1',
    vendor: 'Grandstream Networks',
    category: 'ip_phone',
    latency: 3,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 5060, protocol: 'UDP', label: 'SIP' },
    ],
  },
  19: {
    hostname: 'HP-LASERJET-EXP',
    mac: '30:E1:F1:F6:4D:CB',
    vendor: 'HP Inc.',
    category: 'printer',
    latency: 4,
    ttl: 255,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
      { port: 9100, protocol: 'TCP', label: 'RAW' },
    ],
  },
  20: {
    hostname: 'PC-LOGISTICA-01',
    mac: '78:2B:CB:10:1C:ED',
    vendor: 'Dell Inc.',
    category: 'workstation',
    latency: 2,
    ttl: 128,
    netbios: 'LOGISTICA-01',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  24: {
    hostname: 'ESTACAO-ADMIN (Este PC)',
    mac: '00:1B:21:8A:4C:10',
    vendor: 'Intel Corporate',
    category: 'workstation',
    latency: 0.4,
    ttl: 128,
    netbios: 'ADMIN-LOCAL',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  27: {
    hostname: 'RAMAL-102-RECEPCAO',
    mac: 'C0:74:AD:FC:BD:24',
    vendor: 'Grandstream Networks',
    category: 'ip_phone',
    latency: 3,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 5060, protocol: 'UDP', label: 'SIP' },
    ],
  },
  29: {
    hostname: 'RAMAL-101-DIRETORIA',
    mac: 'C0:74:AD:CC:88:6C',
    vendor: 'Grandstream Networks',
    category: 'ip_phone',
    latency: 2,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 5060, protocol: 'UDP', label: 'SIP' },
    ],
  },
  30: {
    hostname: 'AP-UNIFI-CORREDOR',
    mac: '78:45:58:F0:19:81',
    vendor: 'Ubiquiti Inc.',
    category: 'access_point',
    latency: 2,
    ttl: 64,
    ports: [
      { port: 22, protocol: 'TCP', label: 'SSH' },
      { port: 8443, protocol: 'TCP', label: 'UniFi', urlScheme: 'https' },
    ],
  },
  31: {
    hostname: 'SW-INTELBRAS-24P',
    mac: '58:10:8C:25:2B:CE',
    vendor: 'Intelbras',
    category: 'switch',
    latency: 1,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 23, protocol: 'TCP', label: 'Telnet' },
    ],
  },
  32: {
    hostname: 'NVR-INTELBRAS-16CH',
    mac: 'EC:74:D7:16:64:E0',
    vendor: 'Intelbras',
    category: 'camera',
    latency: 2,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
      { port: 554, protocol: 'TCP', label: 'RTSP' },
      { port: 37777, protocol: 'TCP', label: 'Intelbras' },
    ],
  },
  35: {
    hostname: 'REL-PONTO-RH',
    mac: '98:E5:5B:99:F1:94',
    vendor: 'Dispositivo IP',
    category: 'iot',
    latency: 6,
    ttl: 64,
    ports: [{ port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' }],
  },
  39: {
    hostname: 'EPSON-FISCAL-02',
    mac: '30:E1:F1:F6:4D:C1',
    vendor: 'Seiko Epson',
    category: 'printer',
    latency: 5,
    ttl: 255,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 9100, protocol: 'TCP', label: 'RAW' },
    ],
  },
  40: {
    hostname: 'ROTEADOR-BACKUP',
    mac: '58:10:8C:30:05:53',
    vendor: 'Intelbras',
    category: 'router',
    latency: 2,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
    ],
  },
  49: {
    hostname: 'IMP-ETIQUETA-ZEBRA',
    mac: '20:B5:C6:21:F3:DB',
    vendor: 'HP / Dispositivo IP',
    category: 'printer',
    latency: 7,
    ttl: 64,
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 9100, protocol: 'TCP', label: 'RAW' },
    ],
  },
};

// Deterministic pseudo-random helper for extra subnets/IPs
function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const EXTRA_TEMPLATES: Array<{
  oui: string;
  hostPrefix: string;
  category: NetworkDevice['category'];
  ports: OpenPort[];
}> = [
  {
    oui: 'BC:AD:28',
    hostPrefix: 'CAM-HIK-',
    category: 'camera',
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 554, protocol: 'TCP', label: 'RTSP' },
    ],
  },
  {
    oui: '50:C7:BF',
    hostPrefix: 'AP-TPLINK-',
    category: 'access_point',
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
    ],
  },
  {
    oui: '78:2B:CB',
    hostPrefix: 'PC-DELL-',
    category: 'workstation',
    ports: [
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 3389, protocol: 'TCP', label: 'RDP' },
    ],
  },
  {
    oui: 'C0:74:AD',
    hostPrefix: 'RAMAL-GS-',
    category: 'ip_phone',
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 5060, protocol: 'UDP', label: 'SIP' },
    ],
  },
  {
    oui: '00:11:32',
    hostPrefix: 'NAS-SYNOLOGY-',
    category: 'server',
    ports: [
      { port: 5000, protocol: 'TCP', label: 'DSM', urlScheme: 'http' },
      { port: 445, protocol: 'TCP', label: 'SMB' },
      { port: 22, protocol: 'TCP', label: 'SSH' },
    ],
  },
  {
    oui: 'F0:18:98',
    hostPrefix: 'MACBOOK-',
    category: 'workstation',
    ports: [{ port: 22, protocol: 'TCP', label: 'SSH' }],
  },
  {
    oui: '84:25:DB',
    hostPrefix: 'MOBILE-SAMSUNG-',
    category: 'iot',
    ports: [],
  },
  {
    oui: '3C:EF:8C',
    hostPrefix: 'CAM-DAHUA-',
    category: 'camera',
    ports: [
      { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
      { port: 554, protocol: 'TCP', label: 'RTSP' },
    ],
  },
];

function makeMac(oui: string, seed: number): string {
  const b4 = ((seed >> 0) & 0xff).toString(16).padStart(2, '0').toUpperCase();
  const b5 = ((seed >> 8) & 0xff).toString(16).padStart(2, '0').toUpperCase();
  const b6 = ((seed >> 16) & 0xff).toString(16).padStart(2, '0').toUpperCase();
  return `${oui}:${b4}:${b5}:${b6}`;
}

export function probeSimulatedDevice(
  ip: string,
  extraOui?: Record<string, string>
): NetworkDevice {
  const parts = ip.split('.').map(Number);
  const lastOctet = parts[3];
  const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
  const nowStr = new Date().toLocaleTimeString('pt-BR');

  if (prefix === '192.168.1' && KNOWN_192_168_1[lastOctet]) {
    const seed = KNOWN_192_168_1[lastOctet];
    const resolvedVendor = lookupVendor(seed.mac, extraOui);
    return {
      ip,
      status: 'used',
      hostname: seed.hostname,
      mac: seed.mac,
      vendor: seed.vendor && !extraOui?.[seed.mac.slice(0, 8)] ? seed.vendor : resolvedVendor,
      latencyMs: seed.latency,
      ttl: seed.ttl,
      category: seed.category,
      openPorts: seed.ports,
      netbiosName: seed.netbios,
      lastSeen: nowStr,
      isGateway: seed.isGateway,
      isLocalHost: lastOctet === 24,
    };
  }

  // Gateway on any other subnet
  if (lastOctet === 1) {
    const gwMac = prefix.startsWith('10.')
      ? 'CC:2D:E0:14:9A:01'
      : prefix.startsWith('172.')
        ? '00:1A:A1:8F:22:01'
        : '50:C7:BF:A2:11:01';
    return {
      ip,
      status: 'used',
      hostname: prefix.startsWith('10.') ? 'fw-core.corp' : 'gateway.local',
      mac: gwMac,
      vendor: lookupVendor(gwMac, extraOui),
      latencyMs: 1,
      ttl: 64,
      category: 'router',
      openPorts: [
        { port: 80, protocol: 'TCP', label: 'HTTP', urlScheme: 'http' },
        { port: 443, protocol: 'TCP', label: 'HTTPS', urlScheme: 'https' },
        { port: 22, protocol: 'TCP', label: 'SSH' },
      ],
      lastSeen: nowStr,
      isGateway: true,
    };
  }

  // Deterministic population for other subnets / higher octets
  if (prefix === '192.168.1' && lastOctet <= 50) {
    return {
      ip,
      status: 'free',
      hostname: '-',
      mac: '-',
      vendor: '-',
      latencyMs: null,
      ttl: null,
      category: 'unknown',
      openPorts: [],
    };
  }

  const h = hashString(ip);
  const densityThreshold = prefix.startsWith('172.16.') ? 48 : 30;
  if (h % 100 < densityThreshold) {
    const tpl = prefix.startsWith('172.16.')
      ? EXTRA_TEMPLATES[h % 2 === 0 ? 0 : 7] // cameras on CFTV VLAN
      : EXTRA_TEMPLATES[h % EXTRA_TEMPLATES.length];
    const mac = makeMac(tpl.oui, h);
    return {
      ip,
      status: 'used',
      hostname: `${tpl.hostPrefix}${String(lastOctet).padStart(2, '0')}`,
      mac,
      vendor: lookupVendor(mac, extraOui),
      latencyMs: 1 + (h % 18),
      ttl: tpl.category === 'workstation' ? 128 : 64,
      category: tpl.category,
      openPorts: tpl.ports,
      lastSeen: nowStr,
    };
  }

  return {
    ip,
    status: 'free',
    hostname: '-',
    mac: '-',
    vendor: '-',
    latencyMs: null,
    ttl: null,
    category: 'unknown',
    openPorts: [],
  };
}

export function exportToCsv(devices: NetworkDevice[], customNotes: Record<string, string>): string {
  const headers = [
    'Endereco IP',
    'Status',
    'Hostname',
    'Etiqueta / Nota',
    'TTL',
    'Endereco MAC',
    'Fabricante',
    'Portas Abertas',
  ];

  const rows = devices.map((d) => {
    const note = customNotes[d.mac !== '-' ? d.mac : d.ip] || '';
    const ports = d.openPorts.map((p) => `${p.port}/${p.label}`).join(' | ');
    return [
      d.ip,
      d.status === 'used' ? 'USADO' : 'LIVRE',
      d.hostname,
      note,
      d.ttl !== null ? String(d.ttl) : '',
      d.mac,
      d.vendor,
      ports,
    ]
      .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
      .join(';');
  });

  // UTF-8 BOM so Excel in PT-BR opens accents cleanly
  return '\uFEFF' + [headers.join(';'), ...rows].join('\r\n');
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function getCategoryLabel(cat: NetworkDevice['category']): string {
  switch (cat) {
    case 'router':
      return 'Roteador / Gateway';
    case 'workstation':
      return 'Estação / PC';
    case 'ip_phone':
      return 'Telefone IP / VoIP';
    case 'camera':
      return 'Câmera IP / NVR';
    case 'access_point':
      return 'Access Point Wi-Fi';
    case 'server':
      return 'Servidor / NAS';
    case 'printer':
      return 'Impressora de Rede';
    case 'switch':
      return 'Switch Gerenciável';
    case 'iot':
      return 'Dispositivo IoT / Smart';
    default:
      return 'Livre / Sem resposta';
  }
}
