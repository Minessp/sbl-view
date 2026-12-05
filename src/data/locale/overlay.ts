/**
 * Sobreposição de idioma sobre os JSON do banco. Formato: `{ "<id do item da raiz | _>": { "<caminho.do.campo>": "texto" } }`;
 * a chave `$` traduz por texto idêntico (nota ou locator repetido). Só texto: número, id e fonte nunca são duplicados.
 */
export type Overlay = Readonly<Record<string, Readonly<Record<string, string>>>>;
export interface TextField {
  owner: string;
  path: string;
  text: string;
}

const KEYS = new Set(['name', 'label', 'note', 'text', 'summary', 'origin', 'insertion', 'unmodeled', 'short', 'locator', 'aliases', 'setup', 'mistakes', 'population', 'what', 'who', 'why', 'pros', 'limits']);
// Referências: título, autores e licença ficam no original; só a citação das fontes do próprio SBL View (sbl_*, joelho, estática) é texto nosso.
const ONLY = new Map([['references', new Set(['note'])]]);
const OWN_CITATION = /^(sbl_|knee_torque_angle_lit|statics_textbook)/;

/** Campos de texto traduzíveis de um arquivo, com o dono (id do item da raiz ou `_`) e o caminho dentro dele. */
export function textFields(data: unknown, file: string): TextField[] {
  const keys = ONLY.get(file) ?? KEYS;
  const isRef = file === 'references';
  const out: TextField[] = [];
  const walk = (x: unknown, owner: string, path: string[], key: string): void => {
    if (typeof x === 'string') {
      if (x && (keys.has(key) || (isRef && key === 'citation' && OWN_CITATION.test(owner)))) out.push({ owner, path: path.join('.'), text: x });
    } else if (Array.isArray(x)) x.forEach((v, i) => walk(v, owner, [...path, String(i)], key));
    else if (x && typeof x === 'object')
      for (const [k, v] of Object.entries(x)) walk(v, owner, [...path, k], k);
  };
  if (Array.isArray(data)) {
    const ids = data.map((item) => (item as { id?: unknown }).id);
    const unique = new Set(ids).size === ids.length; // ids repetidos (variações) caem no caminho com índice
    data.forEach((item, i) => {
      const id = ids[i];
      if (unique && typeof id === 'string') walk(item, id, [], '');
      else walk(item, '_', [String(i)], '');
    });
  } else walk(data, '_', [], '');
  return out;
}

export function translation(overlay: Overlay, f: TextField): string | undefined {
  return overlay[f.owner]?.[f.path] ?? overlay.$?.[f.text];
}

/** Cópia do dado com o texto traduzido. Campo ausente na sobreposição fica em português (o teste exige cobertura). */
export function applyOverlay<T>(data: T, overlay: Overlay, file: string): T {
  const copy = structuredClone(data);
  const byId = new Map<string, unknown>();
  if (Array.isArray(copy)) for (const item of copy) if (typeof (item as { id?: unknown }).id === 'string') byId.set((item as { id: string }).id, item);
  for (const f of textFields(copy, file)) {
    const en = translation(overlay, f);
    if (en === undefined) continue;
    const segs = f.path ? f.path.split('.') : [];
    let node: unknown = f.owner === '_' ? copy : byId.get(f.owner);
    for (const s of segs.slice(0, -1)) node = (node as Record<string, unknown>)[s];
    (node as Record<string, unknown>)[segs[segs.length - 1] ?? ''] = en;
  }
  return copy;
}
