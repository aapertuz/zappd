import type {
  BuildGuide,
  ComponentId,
  BuildGuideTrack,
  VerifiedProjectAssembly,
} from '@/shared/domain';

export type BuildPlacementBatch =
  | { readonly kind: 'single'; readonly tracks: readonly [BuildGuideTrack] }
  | {
      readonly kind: 'group';
      readonly label: string;
      readonly tracks: readonly [BuildGuideTrack, BuildGuideTrack, ...BuildGuideTrack[]];
    };

export type BuildSceneFrame = {
  readonly stage: 'inventory' | 'highlight' | 'tilt' | 'assembly';
  readonly cameraBlend: number;
  readonly cameraTravel: number;
  readonly undersideView: boolean;
  readonly installedIds: ReadonlySet<ComponentId>;
  readonly dimmedIds: ReadonlySet<ComponentId>;
  readonly highlightedIds: ReadonlySet<ComponentId>;
  readonly placement: { readonly batch: BuildPlacementBatch; readonly progress: number } | null;
  readonly cue: {
    readonly batch: BuildPlacementBatch;
    readonly ring: number;
    readonly writing: number;
  } | null;
};

export type BuildSceneProps = {
  readonly assembly: VerifiedProjectAssembly;
  readonly glbArrayBuffer: ArrayBuffer;
  readonly guide: BuildGuide;
  readonly frame: BuildSceneFrame;
  readonly hoveredGroupId: string | null;
  readonly zoom: number;
  readonly onReadyChange: (ready: boolean) => void;
  readonly onThumbnails: (thumbnails: Readonly<Record<string, string>>) => void;
};
