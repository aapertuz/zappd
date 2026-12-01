import { type ReactNode } from 'react';

import { type CatalogArchetypeId, type VerifiedProjectAssembly } from '@/shared/domain';

export type CanvasScreenProps = {
  readonly initialArchetypeId?: CatalogArchetypeId;
  readonly onBackToCatalog?: () => void;
  readonly onOpenBuildGuide?: (assembly: VerifiedProjectAssembly) => void;
  readonly onSubmitPrompt?: (prompt: string) => void;
};

export type CanvasViewProps = {
  readonly draft: string;
  readonly placeholder?: string;
  readonly canSubmit: boolean;
  readonly voiceState?: 'idle' | 'recording' | 'submitting';
  readonly voiceDurationSec?: number;
  readonly onStartVoice?: () => void;
  readonly onFinishVoice?: () => void;
  readonly onCancelVoice?: () => void;
  readonly surfaceContent?: ReactNode;
  readonly onBackToCatalog?: () => void;
  readonly guideEntry?: { readonly label: 'Build' | 'Walkthrough'; readonly onOpen: () => void };
  readonly notice: string | null;
  readonly onDismissNotice: () => void;
  readonly onDraftChange: (text: string) => void;
  readonly onSubmit: () => void;
};
