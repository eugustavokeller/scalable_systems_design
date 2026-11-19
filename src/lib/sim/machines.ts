import type { NodeParams } from './types';

/**
 * Catálogo de máquinas (ADR 0009). Ordens de grandeza de instâncias de uso geral em nuvem,
 * sem marca: o que importa é a proporção entre CPU, memória, rede, disco e preço.
 */
export interface Machine {
  id: string;
  label: string;
  vcpu: number;
  ramGb: number;
  netMbps: number;
  diskIops: number;
  costPerMonth: number;
}

export const MACHINES: Machine[] = [
  { id: 'micro', label: 'Micro · 1 vCPU · 1 GB', vcpu: 1, ramGb: 1, netMbps: 250, diskIops: 1000, costPerMonth: 10 },
  { id: 'small', label: 'Pequena · 2 vCPU · 4 GB', vcpu: 2, ramGb: 4, netMbps: 500, diskIops: 3000, costPerMonth: 35 },
  { id: 'medium', label: 'Média · 4 vCPU · 8 GB', vcpu: 4, ramGb: 8, netMbps: 1000, diskIops: 6000, costPerMonth: 70 },
  { id: 'large', label: 'Grande · 8 vCPU · 32 GB', vcpu: 8, ramGb: 32, netMbps: 2500, diskIops: 12000, costPerMonth: 240 },
  { id: 'xlarge', label: 'Muito grande · 16 vCPU · 64 GB', vcpu: 16, ramGb: 64, netMbps: 5000, diskIops: 20000, costPerMonth: 480 },
  { id: 'mem', label: 'Memória · 4 vCPU · 32 GB', vcpu: 4, ramGb: 32, netMbps: 1000, diskIops: 6000, costPerMonth: 160 },
];

const BY_ID = new Map(MACHINES.map((m) => [m.id, m]));

/** Campos que uma máquina define num nó. */
export const MACHINE_FIELDS = ['vcpu', 'ramGb', 'netMbps', 'diskIops', 'costPerMonth'] as const;

/** Parâmetros que a máquina `id` aplica (vazio se não existir). */
export function machineParams(id: string | undefined): NodeParams {
  const m = id ? BY_ID.get(id) : undefined;
  if (!m) return {};
  return { vcpu: m.vcpu, ramGb: m.ramGb, netMbps: m.netMbps, diskIops: m.diskIops, costPerMonth: m.costPerMonth };
}

export const getMachine = (id: string | undefined) => (id ? BY_ID.get(id) : undefined);
