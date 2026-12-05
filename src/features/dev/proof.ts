/** Clipes de prova do motor: fora do catálogo; só a rota de desenvolvimento e os testes importam. */
import proofJson from '@/data/exercises/proof.json';
import type { ClipEntry } from '@/data/schema/motion';

export const proofEntries = proofJson as unknown as ClipEntry[];
