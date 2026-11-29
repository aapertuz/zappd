import type {
  BuildGuide,
  ComponentId,
  Vector3Tuple,
  VerifiedProjectAssembly,
} from '@/shared/domain';

export type BuildSceneFrame = {
  readonly stage: 'inventory' | 'highlight' | 'tilt' | 'assembly';
  readonly cameraBlend: number;
  readonly unbuiltIds: ReadonlySet<ComponentId>;
  readonly highlightedIds: ReadonlySet<ComponentId>;
  readonly poses: readonly {
    readonly componentId: ComponentId;
    readonly translationMeters: Vector3Tuple;
    readonly opacity: number;
  }[];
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
