import { ArrowRight, KeyRound, Link2, Table2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/button';
import type { ErdEntity, ErdModel, ErdRelationship } from '../../../services/erd/erdModel';

interface Props {
  model: ErdModel;
  entity: ErdEntity | null;
  relationship: ErdRelationship | null;
  onSelectEntity: (entityId: string) => void;
  onClose: () => void;
}

export function ErdInspector({ model, entity, relationship, onSelectEntity, onClose }: Props) {
  if (!entity && !relationship) return null;

  const entityById = new Map(model.entities.map(e => [e.id, e]));

  if (relationship) {
    const parent = entityById.get(relationship.parentId);
    const child = entityById.get(relationship.childId);
    return (
      <aside
        aria-label="Relationship inspector"
        className="w-72 shrink-0 overflow-y-auto border-l border-gray-200 bg-white p-4 text-sm"
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-gray-900">
            <Link2 className="size-4 text-teal-700" aria-hidden />
            <span>Relationship</span>
          </div>
          <IconButton label="Close inspector" size="icon-sm" icon={<X />} onClick={onClose} />
        </div>

        <div className="space-y-3">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-xs">
            <div className="flex items-center gap-1.5 font-medium text-gray-900">
              <span>{child?.displayName ?? relationship.childName}</span>
              <ArrowRight className="size-3.5 text-gray-500" aria-hidden />
              <span>{parent?.displayName ?? relationship.parentName}</span>
            </div>
            <div className="mt-1.5 font-mono text-[11px] text-gray-600">
              ({relationship.columns.join(', ')}) → ({relationship.referencedColumns.join(', ')})
            </div>
          </div>

          <dl className="space-y-2 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-gray-600">Cardinality</dt>
              <dd className="font-mono font-medium text-gray-900">{relationship.oneToOne ? '1 : 1' : '1 : N'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-gray-600">Strength</dt>
              <dd className="font-medium text-gray-900">
                {relationship.identifying ? 'Identifying (solid)' : 'Non-identifying (dashed)'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-gray-600">Child FK nullable</dt>
              <dd className="font-medium text-gray-900">{relationship.childOptional ? 'Optional (nullable)' : 'Mandatory (NOT NULL)'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-gray-600">Parent participation</dt>
              <dd className="font-medium text-gray-900">{relationship.parentTotal ? 'Total (every parent referenced)' : 'Partial'}</dd>
            </div>
          </dl>

          <div className="flex flex-wrap gap-2 pt-1">
            {parent && (
              <Button size="sm" variant="secondary" onClick={() => onSelectEntity(parent.id)}>
                Inspect {parent.displayName}
              </Button>
            )}
            {child && child.id !== parent?.id && (
              <Button size="sm" variant="secondary" onClick={() => onSelectEntity(child.id)}>
                Inspect {child.displayName}
              </Button>
            )}
          </div>
        </div>
      </aside>
    );
  }

  if (!entity) return null;
  const outgoing = model.relationships.filter(r => r.childId === entity.id);
  const incoming = model.relationships.filter(r => r.parentId === entity.id);

  return (
    <aside
      aria-label="Entity inspector"
      className="w-72 shrink-0 overflow-y-auto border-l border-gray-200 bg-white p-4 text-sm"
    >
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-semibold text-gray-900">
            <Table2 className="size-4 shrink-0 text-teal-700" aria-hidden />
            <span className="truncate">{entity.displayName}</span>
          </div>
          <div className="mt-0.5 text-xs text-gray-600">
            {entity.attributes.length} attributes
            {entity.rowCount > 0 ? ` · ${entity.rowCount.toLocaleString()} rows` : ''}
          </div>
        </div>
        <IconButton label="Close inspector" size="icon-sm" icon={<X />} onClick={onClose} />
      </div>

      {(entity.isWeak || entity.isJunction) && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          {entity.isWeak && (
            <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">Weak entity</span>
          )}
          {entity.isJunction && (
            <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-medium text-blue-800">Junction / M:N</span>
          )}
        </div>
      )}

      <div className="space-y-4">
        <div>
          <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
            <KeyRound className="size-3.5" aria-hidden /> Attributes
          </h4>
          <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {entity.attributes.map(a => (
              <li key={a.name} className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs">
                <div className="flex min-w-0 items-center gap-1.5">
                  {a.isPk && (
                    <span className="rounded bg-teal-100 px-1 font-mono text-[10px] font-semibold text-teal-800">PK</span>
                  )}
                  {a.isFk && (
                    <span className="rounded bg-blue-100 px-1 font-mono text-[10px] font-semibold text-blue-800">FK</span>
                  )}
                  <span className="truncate text-gray-900" title={a.name}>
                    {a.name}
                  </span>
                </div>
                <span className="shrink-0 font-mono text-[10px] text-gray-500">
                  {a.dataType || 'string'}
                  {a.isOptional ? '?' : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {(outgoing.length > 0 || incoming.length > 0) && (
          <div>
            <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
              <Link2 className="size-3.5" aria-hidden /> Connected tables ({outgoing.length + incoming.length})
            </h4>
            <div className="space-y-1.5">
              {outgoing.map(r => (
                <Button
                  key={r.id}
                  size="sm"
                  variant="secondary"
                  onClick={() => onSelectEntity(r.parentId)}
                  className="w-full justify-between px-2.5 text-left text-xs font-normal"
                >
                  <span className="truncate">→ {entityById.get(r.parentId)?.displayName ?? r.parentName}</span>
                  <span className="shrink-0 font-mono text-[10px] text-gray-600">{r.columns.join(', ')}</span>
                </Button>
              ))}
              {incoming.map(r => (
                <Button
                  key={r.id}
                  size="sm"
                  variant="secondary"
                  onClick={() => onSelectEntity(r.childId)}
                  className="w-full justify-between px-2.5 text-left text-xs font-normal"
                >
                  <span className="truncate">← {entityById.get(r.childId)?.displayName ?? r.childName}</span>
                  <span className="shrink-0 font-mono text-[10px] text-gray-600">{r.columns.join(', ')}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
