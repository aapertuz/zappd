import { Host, Slider } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, tint } from '@expo/ui/swift-ui/modifiers';
import { requireNativeView } from 'expo';

import { NativeAssemblyScene } from './NativeAssemblyScene';
import {
  NativeModelScene,
  type NativeAssemblyFrame,
  type NativeAssemblyViewportProps,
  type NativeExplodeSliderProps,
  type NativeFrameSink,
} from './NativeModelScene';
import { supportsRealityKitAssembly } from './realityKitSupport';
import { resolveUsdzAssemblySource } from '../services/usdzAssemblySource';
import { type AssemblySceneProps } from '../types';

type RealityKitHandle = NativeFrameSink & {
  load(
    source: ReturnType<typeof resolveUsdzAssemblySource>,
    initialFrame: NativeAssemblyFrame,
  ): Promise<void>;
};

const RealityKitView = supportsRealityKitAssembly
  ? requireNativeView<NativeAssemblyViewportProps<RealityKitHandle>>('ZappdRealityKit')
  : null;

function ExplodeSlider({ style, enabled, value, onValueChange }: NativeExplodeSliderProps) {
  return (
    <Host style={style} colorScheme="dark">
      <Slider
        value={value}
        onValueChange={onValueChange}
        modifiers={[accessibilityLabel('Explode factor'), disabled(!enabled), tint('#F5C451')]}
      />
    </Host>
  );
}

async function loadModel(
  view: RealityKitHandle,
  { assembly }: Pick<AssemblySceneProps, 'assembly'>,
  frame: NativeAssemblyFrame,
) {
  await view.load(resolveUsdzAssemblySource(assembly, window.location?.origin), frame);
}

export function AssemblyScene(props: AssemblySceneProps) {
  if (RealityKitView === null) return <NativeAssemblyScene {...props} />;
  return (
    <NativeModelScene
      {...props}
      Viewport={RealityKitView}
      ExplodeSlider={ExplodeSlider}
      loadModel={loadModel}
    />
  );
}
