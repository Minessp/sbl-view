import { getReference } from '@/data';
import type { Confidence, Evidence } from '@/data/schema/evidence';
import { EvidenceSeal } from '@/ui/EvidenceSeal';
import { Sources } from '@/ui/Sources';

const unverified = (ev: Evidence) => !ev.source.some((s) => getReference(s.refId)?.verified === true);

export function EvidenceNote({ ev, children }: { ev: Evidence; children: string }) {
  return (
    <div className="plan-evidence">
      <EvidenceSeal confidence={ev.confidence as Confidence} unverified={unverified(ev)} />
      <p className="prose">
        {children}
        {ev.note && <> {ev.note}</>}
      </p>
      <Sources ids={ev.source.map((s) => s.refId)} />
    </div>
  );
}
