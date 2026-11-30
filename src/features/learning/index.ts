export { LearningCallouts } from './components/LearningCallouts';
export {
  type LearningCalloutsHandle,
  type LearningCalloutsProps,
  type LearningCalloutsRenderedRects,
} from './components/calloutPresentation';
export {
  useComponentLearning,
  type LearningQuestionSubmission,
} from './hooks/useComponentLearning';
export { useTypewriterText } from './hooks/useTypewriterText';
export {
  computeLearningCalloutsLayout,
  type CalloutRect,
  type LearningCalloutPlacement,
  type LearningCalloutsGeometryFrame,
  type LearningCalloutsLayout,
  type PartAnchors,
} from './model/calloutLayout';
export { buildGroundedComponentExplanation } from './catalog';
export {
  buildLearningPrompt,
  evaluateLocalInferenceSufficiency,
  formatOfflineLearningFallback,
} from './model/learningPrompt';
export {
  INITIAL_LEARNING_STATE,
  reduceLearningState,
  type AnswerSlotState,
  type ExplanationSlotState,
  type LearningAction,
  type LearningCalloutSlotState,
  type LearningState,
} from './model/learningState';
export { classifyCanvasPrompt, classifyCanvasPromptWithConfidence } from './model/promptRouter';
export { advanceTypewriterProgress, isTypewriterWriting } from './model/typewriter';
export {
  hydrateComponentLearningContext,
  retrieveComponentLearningContext,
  type LearningContextRepository,
  type LearningOfflineStorage,
} from './services/componentContextStore';
export {
  runLearningRequest,
  type CloudLearningRunner,
  type LearningResult,
} from './services/learningEngine';
export { resolveCanvasPromptRoute } from './services/promptRoutingService';
export {
  WhiteboardDrawingClock,
  buildArcLengthStroke,
  buildShapeGeometry,
  sampleArcLengthStroke,
  smoothPolyline,
  type ArcLengthStroke,
  type ArcLengthStrokeSample,
  type WhiteboardDrawingMark,
} from './model/whiteboardInk';
export {
  computeWhiteboardLayout,
  type WhiteboardComponentAnnotation,
  type WhiteboardConceptualConnector,
  type WhiteboardConceptualNode,
  type WhiteboardFreehandStroke,
  type WhiteboardLayout,
  type WhiteboardLayoutInput,
} from './model/whiteboardLayout';
export {
  INITIAL_WHITEBOARD_SESSION_STATE,
  isClearWhiteboardVisible,
  reduceWhiteboardSession,
  type WhiteboardInferenceSource,
  type WhiteboardSessionAction,
  type WhiteboardSessionState,
} from './model/whiteboardSession';
export {
  HANDWRITTEN_FONT_FAMILY_ANDROID,
  HANDWRITTEN_FONT_FAMILY_IOS,
  HANDWRITTEN_FONT_FAMILY_WEB,
  buildHandwrittenShapeStrokes,
  computeStrokeProgress,
  hashWhiteboardSeed,
  revealHandwrittenText,
} from './model/handwrittenInk';
export {
  useWhiteboardSession,
  type WhiteboardPromptSubmission,
} from './hooks/useWhiteboardSession';
export { createVoiceCaptureSession, isVoiceCaptureSupported } from './services/voiceCapture';
export { type VoiceCaptureSession, type CapturedVoiceAudio } from './services/voiceCaptureContract';
export { WhiteboardOverlay } from './components/WhiteboardOverlay';
export {
  type WhiteboardGeometryFrame,
  type WhiteboardOverlayHandle,
  type WhiteboardOverlayProps,
} from './components/whiteboardPresentation';
