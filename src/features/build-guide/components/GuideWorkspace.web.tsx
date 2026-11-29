import { Link } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';

import { type BuildGuide, getCatalogArchetypeById } from '@/shared/domain';

import type { LoadedAssemblyBundle } from '@/features/assembly-explorer';

import { GuideDetails } from './GuideDetails';
import { GuideQuestion } from './GuideQuestion';
import classes from './GuideWorkspace.module.css';
import {
  type BuildTimeline,
  PARTS_SLUG,
  createBuildTimeline,
  initialBuildPlayback,
  reduceBuildPlayback,
  resolveBuildSlug,
  sampleBuildTimeline,
} from '../model/buildTimeline';
import { BuildScene } from '../renderer/BuildScene';

type WorkspaceProps = {
  readonly bundle: LoadedAssemblyBundle;
  readonly guide: BuildGuide;
};

const EMPTY_THUMBNAILS: Readonly<Record<string, string>> = {};

function readStepSlug(timeline: BuildTimeline): string {
  return resolveBuildSlug(window.location.hash.slice(1), timeline);
}

function StepCards({
  guide,
  slug,
  thumbnails,
  onSelect,
}: {
  readonly guide: BuildGuide;
  readonly slug: string;
  readonly thumbnails: Readonly<Record<string, string>>;
  readonly onSelect: (slug: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLButtonElement>(null);
  const cards = [
    { slug: PARTS_SLUG, title: 'Parts' },
    ...guide.steps.map((step) => ({
      slug: step.slug,
      title: step.title.text,
    })),
  ];

  useEffect(() => {
    const container = scrollRef.current;
    const card = currentRef.current;
    if (container === null || card === null) return;
    function keepSelectedCardVisible(track: HTMLDivElement, selected: HTMLButtonElement) {
      const left = selected.offsetLeft;
      const right = left + selected.offsetWidth;
      if (left < track.scrollLeft) track.scrollLeft = left;
      if (right > track.scrollLeft + track.clientWidth) {
        track.scrollLeft = right - track.clientWidth;
      }
    }
    keepSelectedCardVisible(container, card);
    const observer = new ResizeObserver(() => keepSelectedCardVisible(container, card));
    observer.observe(container);
    return () => observer.disconnect();
  }, [slug]);

  function scroll(direction: number) {
    const node = scrollRef.current;
    if (node !== null) node.scrollBy({ left: direction * node.clientWidth * 0.8 });
  }

  return (
    <nav className={classes.stepsNav} aria-label="Assembly steps">
      <button type="button" onClick={() => scroll(-1)} aria-label="Scroll steps left">
        ‹
      </button>
      <div className={classes.cards} ref={scrollRef}>
        {cards.map((card, index) => {
          const thumbnail = thumbnails[card.slug];
          return (
            <button
              ref={slug === card.slug ? currentRef : undefined}
              key={card.slug}
              type="button"
              className={classes.stepCard}
              aria-current={slug === card.slug ? 'step' : undefined}
              aria-label={`${index + 1}. ${card.title}`}
              onClick={() => onSelect(card.slug)}>
              <span className={classes.stepImage}>
                {thumbnail ? <img src={thumbnail} alt="" /> : null}
              </span>
              <span className={classes.cardNumber}>{String(index + 1).padStart(2, '0')}</span>
              <span className={classes.cardTitle}>{card.title}</span>
            </button>
          );
        })}
      </div>
      <button type="button" onClick={() => scroll(1)} aria-label="Scroll steps right">
        ›
      </button>
    </nav>
  );
}

export function GuideWorkspace({ bundle, guide }: WorkspaceProps) {
  const timeline = useMemo(() => createBuildTimeline(guide), [guide]);
  const [slug, setSlug] = useState(() => readStepSlug(timeline));
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  const [zoom, setZoom] = useState(1);
  const [layersSolid, setLayersSolid] = useState(false);
  const [ready, setReady] = useState(false);
  const [thumbnails, setThumbnails] = useState(EMPTY_THUMBNAILS);
  const timing = timeline.steps.get(slug);
  const [playback, setPlayback] = useState(() =>
    initialBuildPlayback(timing, window.matchMedia('(prefers-reduced-motion: reduce)').matches),
  );
  const { assembly, glbArrayBuffer } = bundle;
  const name = getCatalogArchetypeById(assembly.archetypeId)?.commercialName ?? assembly.title;
  const stepIndex = guide.steps.findIndex((step) => step.slug === slug);
  const step = guide.steps[stepIndex];
  const previous = stepIndex > 0 ? guide.steps[stepIndex - 1] : undefined;
  const next = guide.steps[stepIndex + 1];
  const playing = playback.kind === 'playing' && ready;
  const { frame, activeSubstep, progress } = sampleBuildTimeline(
    timeline,
    slug,
    playback,
    layersSolid,
  );

  useEffect(() => {
    function onHashChange() {
      const target = readStepSlug(timeline);
      setSlug(target);
      setHoveredGroup(null);
      setPlayback(
        initialBuildPlayback(
          timeline.steps.get(target),
          window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        ),
      );
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [timeline]);

  useEffect(() => {
    if (!playing) return;
    let frameId = 0;
    let lastTimestamp: number | undefined;
    function tick(timestamp: number) {
      if (lastTimestamp !== undefined) {
        const deltaMs = Math.min(80, timestamp - lastTimestamp);
        setPlayback((current) => reduceBuildPlayback(timing, current, { type: 'tick', deltaMs }));
      }
      lastTimestamp = timestamp;
      frameId = requestAnimationFrame(tick);
    }
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [playing, timing]);

  function selectStep(target: string) {
    if (target === slug) return;
    const url = new URL(window.location.href);
    url.hash = target;
    window.history.replaceState(window.history.state, '', url);
    setSlug(target);
    setHoveredGroup(null);
    setPlayback(
      initialBuildPlayback(
        timeline.steps.get(target),
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    );
  }

  return (
    <main className={classes.workspace} data-build-stage={frame.stage}>
      <header className={classes.masthead}>
        <Link
          dismissTo
          aria-label="Back to assembly"
          href={{
            pathname: '/assemblies/[archetypeId]',
            params: { archetypeId: assembly.archetypeId },
          }}
          className={classes.back}>
          <span aria-hidden="true">←</span> Assembly
        </Link>
        <div className={classes.identity}>
          <strong>{name}</strong>
          <span>Build guide</span>
        </div>
      </header>
      <div className={classes.layout}>
        <section className={classes.visual} aria-label="Build workbench">
          <div className={classes.viewport}>
            <div className={classes.viewportLabel}>
              <span className={classes.liveDot} data-ready={ready} />
              {ready
                ? frame.stage === 'assembly'
                  ? 'Assembly'
                  : 'Parts workbench'
                : 'Loading 3D model…'}
            </div>
            <BuildScene
              assembly={assembly}
              glbArrayBuffer={glbArrayBuffer}
              guide={guide}
              frame={frame}
              hoveredGroupId={hoveredGroup}
              zoom={zoom}
              onReadyChange={setReady}
              onThumbnails={setThumbnails}
            />
            <div className={classes.controls} aria-label="Workbench controls">
              <button
                type="button"
                aria-label={
                  playback.kind === 'playing'
                    ? 'Pause'
                    : playback.kind === 'complete'
                      ? 'Replay'
                      : 'Play'
                }
                disabled={step === undefined || !ready}
                onClick={() =>
                  setPlayback((current) => reduceBuildPlayback(timing, current, { type: 'toggle' }))
                }>
                <span aria-hidden="true">
                  {playback.kind === 'playing' ? 'Ⅱ' : playback.kind === 'complete' ? '↻' : '▶'}
                </span>
              </button>
              <button
                type="button"
                aria-label="Next animation substep"
                disabled={step === undefined || playback.kind === 'complete' || !ready}
                onClick={() =>
                  setPlayback((current) => reduceBuildPlayback(timing, current, { type: 'skip' }))
                }>
                <span aria-hidden="true">▷▏</span>
              </button>
              <button
                type="button"
                aria-label="Zoom in"
                disabled={zoom >= 1.8}
                onClick={() => setZoom((value) => Math.min(1.8, value + 0.2))}>
                +
              </button>
              <button
                type="button"
                aria-label="Zoom out"
                disabled={zoom <= 0.65}
                onClick={() => setZoom((value) => Math.max(0.65, value - 0.2))}>
                −
              </button>
              <button
                type="button"
                aria-label="Show solid layers"
                aria-pressed={layersSolid}
                disabled={step === undefined}
                onClick={() => setLayersSolid(!layersSolid)}>
                ▱
              </button>
            </div>
            {step === undefined ? null : (
              <progress
                className={classes.progress}
                aria-label="Step animation progress"
                max={1}
                value={progress}
              />
            )}
          </div>
          <StepCards guide={guide} slug={slug} thumbnails={thumbnails} onSelect={selectStep} />
        </section>
        <aside className={classes.panel} aria-label="Build instructions">
          <div className={classes.details} key={slug}>
            {assembly.verificationStatus === 'unverified' ? (
              <aside className={classes.warning} role="alert">
                <h2>Unverified assembly</h2>
                {assembly.validation.failures.map((failure) => (
                  <p key={failure}>{failure}</p>
                ))}
              </aside>
            ) : null}
            <GuideDetails
              assembly={assembly}
              guide={guide}
              step={step}
              order={stepIndex + 2}
              highlightedIds={frame.highlightedIds}
              activeSubstep={activeSubstep}
              checked={checked}
              onCheck={(id) =>
                setChecked((current) => {
                  const nextChecked = new Set(current);
                  if (!nextChecked.delete(id)) nextChecked.add(id);
                  return nextChecked;
                })
              }
              onHover={setHoveredGroup}
              onSubstep={(index) =>
                setPlayback((current) =>
                  reduceBuildPlayback(timing, current, { type: 'substep', index }),
                )
              }
            />
          </div>
          <div className={classes.panelFooter}>
            <GuideQuestion key={slug} assembly={assembly} step={step} order={stepIndex + 2} />
            <div className={classes.stepActions}>
              {step !== undefined ? (
                <button type="button" onClick={() => selectStep(previous?.slug ?? PARTS_SLUG)}>
                  ← Back
                </button>
              ) : (
                <span />
              )}
              {next === undefined ? (
                <Link
                  dismissTo
                  href={{
                    pathname: '/assemblies/[archetypeId]',
                    params: { archetypeId: assembly.archetypeId },
                  }}
                  className={classes.primary}>
                  Finish
                </Link>
              ) : (
                <button
                  type="button"
                  className={classes.primary}
                  onClick={() => selectStep(next.slug)}>
                  Next: {next.title.text} <span aria-hidden="true">→</span>
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}
