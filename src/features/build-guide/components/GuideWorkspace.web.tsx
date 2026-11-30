import { Link } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';

import { type BuildGuide, getCatalogArchetypeById } from '@/shared/domain';
import type { FirebaseWebAccount } from '@/shared/firebase';

import {
  type LoadedAssemblyBundle,
  getAssemblyValidationFailures,
} from '@/features/assembly-explorer';

import { GuideDetails } from './GuideDetails';
import { GuideQuestion } from './GuideQuestion';
import classes from './GuideWorkspace.module.css';
import { isAccountStepReload, resolveGuideVisitStep } from '../model/buildGuideProgress';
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
import { useBuildGuideProgress } from '../services/useBuildGuideProgress';

type WorkspaceProps = {
  readonly bundle: LoadedAssemblyBundle;
  readonly guide: BuildGuide;
};

const EMPTY_THUMBNAILS: Readonly<Record<string, string>> = {};
const ACCOUNT_STEP_LOCATION = 'zappd.buildGuide.accountStep';

function reloadedAccountStep(): boolean {
  try {
    const navigation = window.performance.getEntriesByType('navigation').at(0);
    return isAccountStepReload({
      navigationType:
        navigation instanceof PerformanceNavigationTiming ? navigation.type : undefined,
      href: window.location.href,
      selectedHref: window.sessionStorage.getItem(ACCOUNT_STEP_LOCATION),
    });
  } catch {
    return false;
  }
}

function readLinkedStep(timeline: BuildTimeline): string | undefined {
  const slug = window.location.hash.slice(1);
  const resolved = resolveBuildSlug(slug, timeline);
  return resolved !== PARTS_SLUG || slug === PARTS_SLUG ? resolved : undefined;
}

function replaceStepHash(slug: string | undefined, belongsToAccount = false) {
  const url = new URL(window.location.href);
  url.hash = slug ?? '';
  window.history.replaceState(window.history.state, '', url);
  try {
    if (belongsToAccount) window.sessionStorage.setItem(ACCOUNT_STEP_LOCATION, url.href);
    else window.sessionStorage.removeItem(ACCOUNT_STEP_LOCATION);
  } catch {
    return;
  }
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
  const guideProgress = useBuildGuideProgress(guide);
  const { account } = guideProgress;
  const [linkedStep, setLinkedStep] = useState(() =>
    reloadedAccountStep() ? undefined : readLinkedStep(timeline),
  );
  const [guestStep, setGuestStep] = useState<string>();
  const [accountStep, setAccountStep] = useState<{
    readonly account: FirebaseWebAccount;
    readonly slug: string;
  }>();
  const authoredHash = useRef<{
    readonly account: FirebaseWebAccount | null;
    readonly slug: string;
  }>(null);
  const selectedStep =
    account === null ? guestStep : accountStep?.account === account ? accountStep.slug : undefined;
  const slug = resolveGuideVisitStep({
    selectedStep,
    linkedStep,
    savedStep: guideProgress.savedStep,
  });
  const [hoveredGroup, setHoveredGroup] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [layersSolid, setLayersSolid] = useState(true);
  const [ready, setReady] = useState(false);
  const [thumbnails, setThumbnails] = useState(EMPTY_THUMBNAILS);
  const timing = timeline.steps.get(slug);
  const [motionPreference] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
  const [reducedMotion, setReducedMotion] = useState(motionPreference.matches);
  const [playback, setPlayback] = useState(() => initialBuildPlayback(timing, reducedMotion));
  useEffect(() => {
    function changeMotion() {
      setReducedMotion(motionPreference.matches);
      if (motionPreference.matches) {
        setPlayback((current) =>
          current.kind === 'playing' ? { ...current, kind: 'paused' } : current,
        );
      }
    }
    motionPreference.addEventListener('change', changeMotion);
    return () => motionPreference.removeEventListener('change', changeMotion);
  }, [motionPreference]);
  const [playbackSlug, setPlaybackSlug] = useState(slug);
  if (playbackSlug !== slug) {
    setPlaybackSlug(slug);
    setHoveredGroup(null);
    setPlayback(initialBuildPlayback(timing, reducedMotion));
  }
  const { assembly, glbArrayBuffer } = bundle;
  const catalog = getCatalogArchetypeById(assembly.archetypeId);
  const name = catalog?.commercialName ?? assembly.title;
  const reference = catalog?.semantics === 'source_inspection';
  const stepIndex = guide.steps.findIndex((step) => step.slug === slug);
  const step = guide.steps[stepIndex];
  const hasAnimation = step !== undefined && step.substeps.length > 0;
  const previous = stepIndex > 0 ? guide.steps[stepIndex - 1] : undefined;
  const next = guide.steps[stepIndex + 1];
  const playing = playback.kind === 'playing' && ready;
  const { frame, activeSubstep, progress } = sampleBuildTimeline(
    timeline,
    slug,
    playback,
    layersSolid,
    reducedMotion,
  );

  useEffect(() => {
    function onHashChange() {
      authoredHash.current = null;
      setGuestStep(undefined);
      setAccountStep(undefined);
      setLinkedStep(readLinkedStep(timeline));
    }
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [timeline]);

  useEffect(() => {
    const written = authoredHash.current;
    if (written === null) {
      if (reloadedAccountStep()) replaceStepHash(linkedStep);
      return;
    }
    if (written.account === account) return;
    authoredHash.current = selectedStep === undefined ? null : { account, slug: selectedStep };
    if (window.location.hash === `#${written.slug}`) replaceStepHash(selectedStep ?? linkedStep);
  }, [account, linkedStep, selectedStep]);

  useEffect(() => {
    if (!playing) return;
    let frameId = 0;
    let lastTimestamp: number | undefined;
    function tick(timestamp: number) {
      if (!document.hidden && lastTimestamp !== undefined) {
        const deltaMs = timestamp - lastTimestamp;
        setPlayback((current) => reduceBuildPlayback(timing, current, { type: 'tick', deltaMs }));
      }
      lastTimestamp = timestamp;
      frameId = requestAnimationFrame(tick);
    }
    function resetTimestamp() {
      lastTimestamp = undefined;
    }
    document.addEventListener('visibilitychange', resetTimestamp);
    frameId = requestAnimationFrame(tick);
    return () => {
      document.removeEventListener('visibilitychange', resetTimestamp);
      cancelAnimationFrame(frameId);
    };
  }, [playing, timing]);

  function selectStep(target: string) {
    if (account === null) setGuestStep(target);
    else {
      setAccountStep({ account, slug: target });
      guideProgress.saveStep(target);
    }
    authoredHash.current = { account, slug: target };
    replaceStepHash(target, account !== null);
  }

  const accountStatus =
    guideProgress.authError ??
    guideProgress.progressStatus?.message ??
    (guideProgress.authKind === 'loading'
      ? 'Checking sign-in…'
      : guideProgress.authKind === 'guest'
        ? 'Guest progress lasts for this visit.'
        : 'Sign-in unavailable. Guest progress lasts for this visit.');
  const accountError = guideProgress.authError !== undefined || guideProgress.progressStatus?.error;
  const { accountButton } = guideProgress;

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
          <span>{reference ? 'Model walkthrough' : 'Build guide'}</span>
        </div>
        <div className={classes.account}>
          <span role={accountError ? 'alert' : 'status'}>{accountStatus}</span>
          {accountButton === undefined ? null : (
            <button type="button" disabled={accountButton.disabled} onClick={accountButton.onClick}>
              {accountButton.label}
            </button>
          )}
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
                disabled={!hasAnimation || !ready}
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
                disabled={!hasAnimation || playback.kind === 'complete' || !ready}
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
            {hasAnimation ? (
              <progress
                className={classes.progress}
                aria-label="Step animation progress"
                max={1}
                value={progress}
              />
            ) : null}
          </div>
          <StepCards guide={guide} slug={slug} thumbnails={thumbnails} onSelect={selectStep} />
        </section>
        <aside
          className={classes.panel}
          aria-label={reference ? 'Model walkthrough' : 'Build instructions'}>
          <div className={classes.details} key={slug}>
            {assembly.verificationStatus === 'unverified' ? (
              <aside className={classes.warning} role="alert">
                <h2>Unverified assembly</h2>
                {reference ? (
                  <p>
                    Explore the source CAD as a visual reference. Its assembly sequence and
                    clearances are unverified.
                  </p>
                ) : null}
                {getAssemblyValidationFailures(assembly.validation).map((failure) => (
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
              activeBatch={frame.placement?.batch}
              reference={reference}
              checked={guideProgress.checkedParts}
              canCheckParts={guideProgress.canCheckParts}
              onCheck={guideProgress.checkPart}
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
