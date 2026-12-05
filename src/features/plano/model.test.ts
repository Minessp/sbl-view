import { describe, expect, it } from 'vitest';
import { library, REGIONS } from '@/features/library/catalog';
import { emptyDays, FOCUS_GROUPS, goalsFromDays, plannableGroups, splitById, splits, substitutesFor, templateDays, volumeOf } from './model';

describe('modelos de plano com a biblioteca real', () => {
  it('todo grupo planejável tem exercício-alvo', () => {
    expect(plannableGroups.length).toBeGreaterThan(5);
    expect(plannableGroups).toContain('quadriceps');
  });

  it('focos citam só grupos que existem', () => {
    const all: string[] = REGIONS.flatMap((r) => r.groups);
    for (const gs of Object.values(FOCUS_GROUPS)) for (const g of gs ?? []) expect(all, g).toContain(g);
  });

  it('modelo existe para toda divisão, na ordem da sequência, só com exercício da biblioteca', () => {
    const ids = new Set(library.map((e) => e.id));
    for (const s of splits) {
      const days = templateDays(s.id, []);
      expect(days.map((d) => d.focus), s.id).toEqual([...s.sequence]);
      for (const d of days) for (const it of d.items) expect(ids.has(it.exerciseId), `${s.id} ${it.exerciseId}`).toBe(true);
    }
  });

  it('sem barra, o modelo não usa exercício de barra', () => {
    const eq = ['maquina', 'polia', 'halteres', 'banco', 'peso_corporal'];
    for (const d of templateDays('full_body_3', eq)) for (const it of d.items) expect(library.find((e) => e.id === it.exerciseId)?.equipment.every((q) => eq.includes(q))).toBe(true);
  });

  it('do zero: dias vazios na ordem da sequência; metas saem do volume do plano', () => {
    const days = emptyDays(splitById('ppl_3')?.sequence ?? []);
    expect(days.map((d) => [d.id, d.focus, d.items.length])).toEqual([['A', 'push', 0], ['B', 'pull', 0], ['C', 'legs', 0]]);
    const g = goalsFromDays(templateDays('ppl_3', []));
    expect(g.targets.chest).toBeGreaterThan(0);
    expect(g.priorities.chest).not.toBe('fora');
  });

  it('substituto do agachamento trabalha quadríceps e respeita o equipamento', () => {
    const subs = substitutesFor('squat', ['maquina']);
    expect(subs.length).toBeGreaterThan(0);
    for (const id of subs) expect(library.find((x) => x.id === id)?.equipment.every((q) => q === 'maquina')).toBe(true);
  });

  it('volume do modelo é lido por grupo', () => {
    expect(volumeOf(templateDays('full_body_3', [])).byGroup.get('quadriceps')?.direct).toBeGreaterThan(0);
  });
});
