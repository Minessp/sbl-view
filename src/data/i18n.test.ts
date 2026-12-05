/** Sobreposição em inglês: mesmas chaves do português, nada vazio, nada esquecido. */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyOverlay, textFields, translation, type Overlay } from './locale/overlay';

const FILES: Record<string, string> = {
  library: 'exercises/library', muscles: 'muscles', movements: 'movements', references: 'references', planning: 'planning',
  training: 'training', variations: 'exercises/variations', squat: 'exercises/squat', capacity: 'capacity', anatomy: 'anatomy',
  clips: 'exercises/clips', skeleton: 'skeleton', anthropometry: 'anthropometry', splits: 'splits',
};
// Verdadeiro: todo arquivo do banco precisa de sobreposição em inglês completa.
const EXPECT_COMPLETE = true;
const read = (p: string): unknown => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

describe.each(Object.entries(FILES))('inglês: %s', (file, rel) => {
  const overPath = `./locale/en/${file}.json`;
  if (!existsSync(new URL(overPath, import.meta.url))) {
    it.skipIf(!EXPECT_COMPLETE)('tem sobreposição', () => expect(false).toBe(true));
    return;
  }
  const data = read(`./${rel}.json`);
  const over = read(overPath) as Overlay;
  const fields = textFields(data, file);

  it('todo caminho existe e nada fica vazio', () => {
    const known = new Set(fields.map((f) => `${f.owner}\u0000${f.path}`));
    for (const [owner, m] of Object.entries(over)) {
      if (owner === '$') continue;
      for (const [path, v] of Object.entries(m)) {
        expect(known.has(`${owner}\u0000${path}`), `${owner}.${path}`).toBe(true);
        expect(v.trim(), `${owner}.${path}`).not.toBe('');
      }
    }
    for (const [pt, en] of Object.entries(over.$ ?? {})) expect(en.trim(), pt).not.toBe('');
  });

  it('cobre todo texto e muda o que é frase', () => {
    for (const f of fields) {
      const en = translation(over, f);
      expect(en, `${f.owner}.${f.path}`).toBeDefined();
      if (f.text.split(/\s+/).length > 3 && !f.path.startsWith('aliases')) expect(en, `${f.owner}.${f.path}`).not.toBe(f.text);
    }
  });

  it('aplica sem perder estrutura', () => {
    const out = applyOverlay(data, over, file);
    expect(JSON.stringify(out, (_, v: unknown) => (typeof v === 'string' ? 0 : v))).toBe(JSON.stringify(data, (_, v: unknown) => (typeof v === 'string' ? 0 : v)));
  });
});
