import {
  AERO_X4_BUILD_GUIDE_ID,
  type BuildGuide,
  type ComponentId,
  type VerifiedProjectAssembly,
} from '@/shared/domain';

import classes from './GuideWorkspace.module.css';
import { formatBuildGroupLabel } from '../renderer/buildCueLettering';
import type { BuildPlacementBatch } from '../renderer/types';

type GuideStep = BuildGuide['steps'][number];
type GuideText = GuideStep['title'];
type PartGroup = BuildGuide['inventory'][number];

function GuideSource({ value }: { readonly value: GuideText }) {
  return (
    <>
      {value.provenance.kind === 'ai_generated' ? (
        <small className={classes.source}>AI-generated</small>
      ) : null}
      {value.provenance.kind === 'upstream_doc' ? (
        <a className={classes.source} href={value.provenance.url} target="_blank" rel="noreferrer">
          Source ↗
        </a>
      ) : null}
    </>
  );
}

function GuideCopy({ value }: { readonly value: GuideText }) {
  return (
    <>
      {value.text}
      <GuideSource value={value} />
    </>
  );
}

function GuideConnections({
  assembly,
  step,
}: {
  readonly assembly: VerifiedProjectAssembly;
  readonly step: GuideStep;
}) {
  const nodes = new Map(assembly.nodes.map((node) => [node.id, node]));
  const ids = new Set(step.relationshipIds);
  const connections = assembly.relationships.flatMap((relationship) => {
    if (
      !ids.has(relationship.id) ||
      relationship.fromPortId === undefined ||
      relationship.toPortId === undefined
    )
      return [];
    const from = nodes.get(relationship.fromComponentId);
    const to = nodes.get(relationship.toComponentId);
    const fromPort = from?.ports?.find(({ portId }) => portId === relationship.fromPortId);
    const toPort = to?.ports?.find(({ portId }) => portId === relationship.toPortId);
    if (from === undefined || to === undefined || fromPort === undefined || toPort === undefined)
      return [];
    return [
      {
        id: relationship.id,
        from: `${from.name} · ${fromPort.label}`,
        to: `${to.name} · ${toPort.label}`,
      },
    ];
  });
  if (connections.length === 0) return null;
  return (
    <section className={classes.detailsSection}>
      <h2>Connections in the CAD model</h2>
      <table className={classes.connections}>
        <thead>
          <tr>
            <th scope="col">From</th>
            <th scope="col">To</th>
          </tr>
        </thead>
        <tbody>
          {connections.map(({ id, from, to }) => (
            <tr key={id}>
              <td>{from}</td>
              <td>{to}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function ResourceList({
  title,
  entries,
}: {
  readonly title: string;
  readonly entries: readonly GuideText[];
}) {
  return (
    <section className={classes.detailsSection}>
      <h2>{title}</h2>
      {entries.length === 0 ? (
        <p className={classes.muted}>None specified in the assembly data.</p>
      ) : (
        <ul className={classes.resources}>
          {entries.map((entry) => (
            <li key={entry.text}>
              <GuideCopy value={entry} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PartRows({
  groups,
  required,
  checked,
  canCheckParts,
  onCheck,
  onHover,
}: {
  readonly groups: readonly PartGroup[];
  readonly required?: ReadonlySet<ComponentId>;
  readonly checked: ReadonlySet<string>;
  readonly canCheckParts: boolean;
  readonly onCheck: (id: string, checked: boolean) => void;
  readonly onHover: (id: string | null) => void;
}) {
  return (
    <ul className={classes.parts}>
      {groups.map((group) => {
        const quantity =
          required === undefined
            ? group.quantity
            : group.componentIds.filter((id) => required.has(id)).length;
        if (quantity === 0) return null;
        return (
          <li
            key={group.id}
            onMouseEnter={() => onHover(group.id)}
            onMouseLeave={() => onHover(null)}>
            {required === undefined ? (
              <input
                id={`part-${group.id}`}
                type="checkbox"
                checked={checked.has(group.id)}
                disabled={!canCheckParts}
                onChange={(event) => onCheck(group.id, event.currentTarget.checked)}
                onFocus={() => onHover(group.id)}
                onBlur={() => onHover(null)}
              />
            ) : null}
            <span className={classes.quantity} aria-label={`Quantity ${quantity}`}>
              {quantity}×
            </span>
            {required === undefined ? (
              <label htmlFor={`part-${group.id}`}>{group.label.text}</label>
            ) : (
              <span>
                <GuideCopy value={group.label} />
              </span>
            )}
            {required === undefined ? <GuideSource value={group.label} /> : null}
            {required === undefined && group.quantityProvenance.kind === 'upstream_doc' ? (
              <a
                className={classes.source}
                href={group.quantityProvenance.url}
                target="_blank"
                rel="noreferrer">
                Qty source ↗
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function GuideDetails({
  assembly,
  guide,
  step,
  order,
  highlightedIds,
  activeSubstep,
  activeBatch,
  reference,
  checked,
  canCheckParts,
  onCheck,
  onHover,
  onSubstep,
}: {
  readonly assembly: VerifiedProjectAssembly;
  readonly guide: BuildGuide;
  readonly step?: GuideStep;
  readonly order: number;
  readonly highlightedIds: ReadonlySet<ComponentId>;
  readonly activeSubstep: number;
  readonly activeBatch: BuildPlacementBatch | undefined;
  readonly reference: boolean;
  readonly checked: ReadonlySet<string>;
  readonly canCheckParts: boolean;
  readonly onCheck: (id: string, checked: boolean) => void;
  readonly onHover: (id: string | null) => void;
  readonly onSubstep: (index: number) => void;
}) {
  const activeTrack = activeBatch?.kind === 'single' ? activeBatch.tracks[0] : undefined;
  const aeroGuide = guide.archetypeId === AERO_X4_BUILD_GUIDE_ID;
  const activeName = assembly.nodes.find((node) => node.id === activeTrack?.componentId)?.name;
  const groupReviewReasons = new Set(
    activeBatch?.kind === 'group'
      ? activeBatch.tracks.flatMap(({ clearance }) =>
          clearance.kind === 'illustrative' ? [clearance.reason] : [],
        )
      : [],
  );
  return (
    <>
      <p className={classes.meta}>
        Step {order} of {guide.steps.length + 1}
      </p>
      <h1>
        {step === undefined ? (
          reference ? (
            'Explore the parts'
          ) : (
            'Gather the parts'
          )
        ) : (
          <GuideCopy value={step.title} />
        )}
      </h1>
      <p className={classes.description}>
        {step === undefined ? (
          reference ? (
            'Check off the parts you’ve explored. Hover or focus a row to locate the matching group on the workbench.'
          ) : (
            'Check off the parts as you find them. Hover or focus a row to locate the matching group on the workbench.'
          )
        ) : (
          <GuideCopy value={step.why} />
        )}
      </p>

      {step === undefined || highlightedIds.size > 0 ? (
        <section className={classes.detailsSection}>
          <div className={classes.sectionHeading}>
            <h2>
              {step === undefined
                ? reference
                  ? 'Modeled parts'
                  : 'Bill of materials'
                : aeroGuide
                  ? 'You’ll need'
                  : 'Parts in this step'}
            </h2>
            {step === undefined ? (
              <span>
                {checked.size}/{guide.inventory.length} checked
              </span>
            ) : null}
          </div>
          <PartRows
            groups={guide.inventory}
            required={step === undefined ? undefined : highlightedIds}
            checked={checked}
            canCheckParts={canCheckParts}
            onCheck={onCheck}
            onHover={onHover}
          />
        </section>
      ) : null}
      {step !== undefined ? (
        <>
          {reference ? null : <ResourceList title="Tools" entries={step.tools} />}
          {step.consumables.length > 0 ? (
            <ResourceList title="Consumables" entries={step.consumables} />
          ) : null}
          {step.substeps.length > 0 ? (
            <section className={classes.detailsSection}>
              <div className={classes.sectionHeading}>
                <h2>{reference ? 'Locate parts' : aeroGuide ? 'Do this' : 'Placement sequence'}</h2>
                <span>
                  {activeSubstep + 1}/{step.substeps.length}
                </span>
              </div>
              <ol className={classes.substeps}>
                {step.substeps.map(({ instruction, tracks }, index) => (
                  <li key={tracks[0].componentId}>
                    <button
                      type="button"
                      aria-current={index === activeSubstep ? 'step' : undefined}
                      onClick={() => onSubstep(index)}>
                      <span aria-hidden="true">{index + 1}</span>
                      <span>{instruction.text}</span>
                    </button>
                    <GuideSource value={instruction} />
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          {!aeroGuide || step.slug === 'wiring' ? (
            <GuideConnections step={step} assembly={assembly} />
          ) : null}
          {step.safetyNotes.length > 0 ? (
            <aside className={classes.warning}>
              <h2>Safety</h2>
              {step.safetyNotes.map((note) => (
                <p key={note.text}>
                  <GuideCopy value={note} />
                </p>
              ))}
            </aside>
          ) : null}
          {activeBatch?.kind === 'group' ? (
            <aside className={classes.warning}>
              <h2>{formatBuildGroupLabel(activeBatch)}</h2>
              <p>
                {aeroGuide ||
                activeBatch.tracks.some(({ clearance }) => clearance.kind === 'cad_checked')
                  ? 'The group motion is illustrative. The guide’s CAD checks cover individual approaches.'
                  : 'Group placement preview.'}
              </p>
              {[...groupReviewReasons].map((reason) => (
                <p key={reason}>{reason}</p>
              ))}
            </aside>
          ) : activeTrack ? (
            <aside
              className={
                activeTrack.clearance.kind === 'illustrative'
                  ? classes.warning
                  : classes.detailsSection
              }>
              <h2>{activeName}</h2>
              <p>
                {activeTrack.clearance.kind === 'illustrative'
                  ? activeTrack.clearance.reason
                  : `The guide’s CAD check covers the final straight ${Math.round(activeTrack.approachMeters * 1000)} mm of insertion.`}
              </p>
            </aside>
          ) : null}
        </>
      ) : null}
    </>
  );
}
