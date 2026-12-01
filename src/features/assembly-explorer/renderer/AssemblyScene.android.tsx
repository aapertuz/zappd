import { Box, Host as SliderHost, Slider } from '@expo/ui/jetpack-compose';
import {
  background,
  clip,
  fillMaxWidth,
  height,
  semantics,
  Shapes,
  size,
} from '@expo/ui/jetpack-compose/modifiers';
import { requireNativeView } from 'expo';

import { type AssemblySceneProps } from '../types';
import {
  NativeModelScene,
  type NativeAssemblyFrame,
  type NativeAssemblyViewportProps,
  type NativeExplodeSliderProps,
  type NativeFrameSink,
} from './NativeModelScene';

type FilamentHandle = NativeFrameSink & {
  load(
    bytes: ArrayBuffer,
    componentIds: readonly string[],
    initialFrame: NativeAssemblyFrame,
  ): Promise<void>;
};

const FilamentView =
  requireNativeView<NativeAssemblyViewportProps<FilamentHandle>>('ZappdFilament');

const EXPLODE_SLIDER_MODIFIERS = [
  fillMaxWidth(),
  semantics({ contentDescription: 'Explode factor' }),
];
const EXPLODE_TRACK_MODIFIERS = [
  fillMaxWidth(),
  height(5),
  clip(Shapes.RoundedCorner(3)),
  background('#3B3225'),
];

function ExplodeSlider({ style, enabled, value, onValueChange }: NativeExplodeSliderProps) {
  return (
    <SliderHost style={style} colorScheme="dark">
      <Slider
        enabled={enabled}
        value={value}
        onValueChange={onValueChange}
        modifiers={EXPLODE_SLIDER_MODIFIERS}>
        <Slider.Thumb>
          <Box
            modifiers={[
              size(14, 14),
              clip(Shapes.Circle),
              background(enabled ? '#F5C451' : '#685943'),
            ]}
          />
        </Slider.Thumb>
        <Slider.Track>
          <Box modifiers={EXPLODE_TRACK_MODIFIERS}>
            {value > 0 ? (
              <Box
                modifiers={[
                  fillMaxWidth(value),
                  height(5),
                  background(enabled ? '#C2933D' : '#685943'),
                ]}
              />
            ) : null}
          </Box>
        </Slider.Track>
      </Slider>
    </SliderHost>
  );
}

async function loadModel(
  view: FilamentHandle,
  { assembly, glbArrayBuffer }: Pick<AssemblySceneProps, 'assembly' | 'glbArrayBuffer'>,
  frame: NativeAssemblyFrame,
) {
  if (glbArrayBuffer === null) throw new Error('The CAD model is unavailable');
  await view.load(
    glbArrayBuffer,
    assembly.nodes.map(({ id }) => id),
    frame,
  );
}

export function AssemblyScene(props: AssemblySceneProps) {
  return (
    <NativeModelScene
      {...props}
      Viewport={FilamentView}
      ExplodeSlider={ExplodeSlider}
      loadModel={loadModel}
    />
  );
}
