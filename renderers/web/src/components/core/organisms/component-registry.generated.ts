// Hand-maintained: its generator is gone. `__tests__/component-registry.current.test.ts` is the is-current check
// against core's component-mapping.json (every non-client component present; Alert, Button, IconButton and Label
// map to their closed-circuit wrappers in ComponentPatterns by design).

import React from 'react';

import { Accordion } from '../molecules/Accordion';
import { ActionPalette } from '../../game/molecules/ActionPalette';
import { ActionTile } from '../../game/molecules/ActionTile';
import { ActivationBlock } from '../molecules/ActivationBlock';
import { ActivityRail } from '../molecules/ActivityRail';
import { AgentActivityFeed, AgentActivityRow } from '../molecules/AgentActivityFeed';
import { AgentChatFeed } from '../molecules/AgentChatFeed';
import { AlertPattern, ButtonPattern, FloatButtonPattern, IconButtonPattern, LabelPattern, LinkPattern, TextPattern } from './ComponentPatterns';
import { AlgoGraphCanvas } from '../../learning/molecules/AlgoGraphCanvas';
import { AlgorithmCanvas } from '../../learning/molecules/AlgorithmCanvas';
import { AnimatedCounter } from '../molecules/AnimatedCounter';
import { AnimatedGraphic, AnimatedReveal, Aside, AtlasImage, AtlasPanel, Avatar, Badge, Card, Center, Checkbox, ConditionalWrapper, ConfettiEffect, DayCell, Dialog, FilterPill, FlipContainer, GameIcon, HStack, Icon, Image, InfiniteScrollSentinel, Input, LawReferenceTooltip, Overlay, PatternTile, Presence, ProgressBar, Radio, RangeSlider, SectionHeader, Select, Sparkline, Spinner, Stack, StatusDot, SvgBranch, SvgConnection, SvgFlow, SvgGrid, SvgLobe, SvgMesh, SvgMorph, SvgNode, SvgPulse, SvgRing, SvgShield, SvgStack, Switch, TextHighlight, Textarea, ThemeToggle, TimeSlotCell, TrendIndicator, TypewriterText, Typography, VStack, VideoEmbed } from '../../../core';
import { AuthLayout } from '../templates/AuthLayout';
import { BiologyCanvas } from '../../learning/molecules/BiologyCanvas';
import { BloomQuizBlock } from '../molecules/BloomQuizBlock';
import { BoxPattern, DividerPattern, SpacerPattern } from './LayoutPatterns';
import { BranchingLogicBuilder } from '../molecules/BranchingLogicBuilder';
import { Breadcrumb } from '../molecules/Breadcrumb';
import { ButtonGroup } from '../molecules/ButtonGroup';
import { CalendarGrid } from '../molecules/CalendarGrid';
import { Canvas } from '../../game/molecules/Canvas';
import { Canvas2D } from '../../game/molecules/Canvas2D';
import { Carousel } from '../molecules/Carousel';
import { ChangeList } from '../molecules/ChangeList';
import { Chart } from '../molecules/Chart';
import { ChartLegend } from '../molecules/ChartLegend';
import { ChatBar } from './ChatBar';
import { ChemistryCanvas } from '../../learning/molecules/ChemistryCanvas';
import { ChoiceButton } from '../../game/atoms/ChoiceButton';
import { CodeBlock } from '../molecules/markdown/CodeBlock';
import { CodeRunnerPanel } from './CodeRunnerPanel';
import { CommandPalette } from '../molecules/CommandPalette';
import { CommitRow } from '../molecules/CommitRow';
import { ConfirmDialog } from '../molecules/ConfirmDialog';
import { ConnectionBlock } from '../molecules/ConnectionBlock';
import { Container } from '../molecules/Container';
import { ContentRenderer } from '../molecules/ContentRenderer';
import { ControlButton } from '../../game/atoms/ControlButton';
import { ControlGrid } from '../../game/molecules/ControlGrid';
import { CounterTemplate } from '../templates/CounterTemplate';
import { CustomPattern } from './CustomPattern';
import { DashboardGrid } from './layout/DashboardGrid';
import { DashboardLayout } from '../templates/DashboardLayout';
import { DataGrid } from '../molecules/DataGrid';
import { DataList } from '../molecules/DataList';
import { DateRangePicker } from '../molecules/DateRangePicker';
import { DateRangeSelector } from '../molecules/DateRangeSelector';
import { DetailPanel } from './DetailPanel';
import { DialogueBubble } from '../../game/atoms/DialogueBubble';
import { DocBreadcrumb } from '../molecules/DocBreadcrumb';
import { DocPagination } from '../molecules/DocPagination';
import { DocSearch } from '../molecules/DocSearch';
import { DocSidebar } from '../molecules/DocSidebar';
import { DocTOC } from '../molecules/DocTOC';
import { DockLayout } from './layout/DockLayout';
import { DocumentDetails } from '../molecules/DocumentDetails';
import { DocumentPanel } from '../molecules/DocumentPanel';
import { DocumentViewer } from '../molecules/DocumentViewer';
import { DrawEmitter } from '../../game/atoms/DrawEmitter';
import { DrawGroup } from '../../game/atoms/DrawGroup';
import { DrawMesh } from '../../game/atoms/DrawMesh';
import { DrawShape } from '../../game/atoms/DrawShape';
import { DrawShapeLayer } from '../../game/molecules/DrawShapeLayer';
import { DrawSkinnedMesh } from '../../game/atoms/DrawSkinnedMesh';
import { DrawSprite } from '../../game/atoms/DrawSprite';
import { DrawSpriteLayer } from '../../game/molecules/DrawSpriteLayer';
import { DrawText } from '../../game/atoms/DrawText';
import { DrawTextLayer } from '../../game/molecules/DrawTextLayer';
import { Drawer } from '../molecules/Drawer';
import { DrawerSlot } from './DrawerSlot';
import { EdgeDecoration } from '../molecules/EdgeDecoration';
import { EmojiPicker } from '../molecules/EmojiPicker';
import { EmptyState } from '../molecules/EmptyState';
import { ErrorBoundary } from '../molecules/ErrorBoundary';
import { ErrorState } from '../molecules/ErrorState';
import { FeatureCard } from '../molecules/FeatureCard';
import { FeatureGrid } from '../molecules/FeatureGrid';
import { FileTree } from '../molecules/FileTree';
import { FilterGroup } from '../molecules/FilterGroup';
import { Flex } from '../molecules/Flex';
import { FlipCard } from '../molecules/FlipCard';
import { FloatingActionButton } from '../molecules/FloatingActionButton';
import { FloatingToolbar } from '../molecules/FloatingToolbar';
import { Form } from './Form';
import { FormField } from '../molecules/FormField';
import { FormLayout } from '../molecules/FormSection';
import { FormSectionHeader } from '../molecules/FormSectionHeader';
import { FxOverlay } from '../molecules/FxOverlay';
import { GameAudioCue } from '../../game/atoms/GameAudioCue';
import { GameAudioToggle } from '../../game/atoms/GameAudioToggle';
import { GameHud } from '../../game/molecules/GameHud';
import { GameMenu } from '../../game/molecules/GameMenu';
import { GameShell } from '../../game/templates/GameShell';
import { Gantt } from '../molecules/Gantt';
import { GenericAppTemplate } from '../templates/GenericAppTemplate';
import { GeometricPattern } from '../molecules/GeometricPattern';
import { GradientDivider } from '../molecules/GradientDivider';
import { GraphCanvas } from '../molecules/GraphCanvas';
import { GraphView } from '../molecules/GraphView';
import { Grid } from '../molecules/Grid';
import { GuestView } from '../molecules/GuestView';
import { Header } from '../molecules/Header';
import { HealthBar } from '../../game/atoms/HealthBar';
import { ImportPreviewTree } from '../molecules/import/ImportPreviewTree';
import { ImportProgress } from '../molecules/import/ImportProgress';
import { ImportSourcePicker } from '../molecules/import/ImportSourcePicker';
import { InputGroup } from '../molecules/InputGroup';
import { JazariStateMachine } from '../molecules/JazariStateMachine';
import { LearningCanvas } from '../../learning/atoms/LearningCanvas';
import { Lightbox } from '../molecules/Lightbox';
import { LikertScale } from '../molecules/LikertScale';
import { LineChart } from '../molecules/LineChart';
import { LoadingState } from '../molecules/LoadingState';
import { MachinePanel } from './debug/MachinePanel';
import { MapSceneCanvas } from '../molecules/MapSceneCanvas';
import { MapView } from '../molecules/MapView';
import { AnnotatedMedia } from '../molecules/AnnotatedMedia';
import { MarkdownContent } from '../molecules/markdown/MarkdownContent';
import { MasterDetailLayout } from './layout/MasterDetailLayout';
import { MathCanvas } from '../../learning/molecules/MathCanvas';
import { MatrixQuestion } from '../molecules/MatrixQuestion';
import { MediaGallery } from './MediaGallery';
import { Menu } from '../molecules/Menu';
import { Meter } from '../molecules/Meter';
import { Modal } from '../molecules/Modal';
import { ModalSlot } from './ModalSlot';
import { Navigation } from '../molecules/Navigation';
import { NumberStepper } from '../molecules/NumberStepper';
import { OptionConstraintGroup } from '../molecules/OptionConstraintGroup';
import { OrbitalVisualization } from '../molecules/OrbitalVisualization';
import { PageHeader } from '../molecules/PageHeader';
import { PageTransition } from '../molecules/PageTransition';
import { PageHint } from '../molecules/PageHint';
import { Pagination } from '../molecules/Pagination';
import { PhysicsCanvas } from '../../learning/molecules/PhysicsCanvas';
import { Popover } from '../molecules/Popover';
import { PositionedCanvas } from '../molecules/PositionedCanvas';
import { ProgressDots } from '../molecules/ProgressDots';
import { PullToRefresh } from '../molecules/PullToRefresh';
import { QrScanner } from '../molecules/QrScanner';
import { QuizBlock } from '../molecules/QuizBlock';
import { ReflectionBlock } from '../molecules/ReflectionBlock';
import { RelationSelect } from '../molecules/RelationSelect';
import { RepeatableFormSection } from '../molecules/RepeatableFormSection';
import { ReplyTree } from '../molecules/ReplyTree';
import { RichTextEditor } from '../molecules/RichTextEditor';
import { RuntimeDebugger } from './debug/RuntimeDebugger';
import { ScaledDiagram } from '../molecules/ScaledDiagram';
import { ScoreDisplay } from '../../game/atoms/ScoreDisplay';
import { SearchInput } from '../molecules/SearchInput';
import { Section } from '../molecules/Section';
import { SegmentRenderer } from './SegmentRenderer';
import { SequenceBar } from '../../game/molecules/SequenceBar';
import { SidePanel } from '../molecules/SidePanel';
import { Sidebar } from '../molecules/Sidebar';
import { SignaturePad } from '../molecules/SignaturePad';
import { SimpleGrid } from '../molecules/SimpleGrid';
import { Skeleton } from '../molecules/Skeleton';
import { SocialProof } from '../molecules/SocialProof';
import { SortableList } from '../molecules/SortableList';
import { Split } from '../molecules/Split';
import { SplitPane } from './layout/SplitPane';
import { StarRating } from '../molecules/StarRating';
import { StatBadge } from '../../game/molecules/StatBadge';
import { StatCard } from './StatCard';
import { StatDisplay } from '../molecules/StatDisplay';
import { StateGraph } from '../../game/molecules/StateGraph';
import { StateJsonView } from '../../game/molecules/StateJsonView';
import { StateMachineView } from './StateMachineView';
import { SubagentTracePanel } from './SubagentTracePanel';
import { SwipeableRow } from '../molecules/SwipeableRow';
import { TabbedContainer } from './layout/TabbedContainer';
import { TableView } from '../molecules/TableView';
import { Tabs } from '../molecules/Tabs';
import { TagInput } from '../molecules/TagInput';
import { Timeline } from './Timeline';
import { TimerDisplay } from '../../game/atoms/TimerDisplay';
import { Toast } from '../molecules/Toast';
import { ToastSlot } from './ToastSlot';
import { Tooltip } from '../molecules/Tooltip';
import { TopNavItem } from '../molecules/TopNavItem';
import { TourSpotlight } from '../molecules/TourSpotlight';
import { TraitFrame } from '../atoms/TraitFrame';
import { TraitSlot } from '../../game/molecules/TraitSlot';
import { UISlotComponent, UISlotRenderer } from './UISlotRenderer';
import { UploadDropZone } from '../molecules/UploadDropZone';
import { VersionDiff } from '../molecules/VersionDiff';
import { ViolationAlert } from '../molecules/ViolationAlert';
import { VoteStack } from '../molecules/VoteStack';
import { WizardContainer } from '../molecules/WizardContainer';
import { WizardNavigation } from '../molecules/WizardNavigation';
import { WizardProgress } from '../molecules/WizardProgress';

type AnyComponent = React.ComponentType<Record<string, unknown>>;

function isComponentType(value: unknown): value is AnyComponent {
  return typeof value === 'function';
}

// AVL components load on first render: their chunk carries the Studio-only pattern registry, the 3D
// scene and the flow-graph libraries. A program that renders none of them never downloads it.
function lazyChunk(
  name: string,
  loader: () => Promise<Record<string, unknown>>,
): AnyComponent {
  const Lazy = React.lazy(() =>
    loader().then(m => {
      const raw = m[name];
      if (!isComponentType(raw)) {
        throw new Error(`[@almadar/shell-web] lazy component "${name}" was not found in its module.`);
      }
      return { default: raw };
    }),
  );
  function ChunkWrapper(props: Record<string, unknown>) {
    return React.createElement(React.Suspense, { fallback: null }, React.createElement(Lazy, props));
  }
  ChunkWrapper.displayName = `Lazy(${name})`;
  return ChunkWrapper;
}

const AvlGlyph = lazyChunk('AvlGlyph', () => import('../../avl/molecules/AvlGlyph'));
const AvlStateMachine = lazyChunk('AvlStateMachine', () => import('../../avl/molecules/AvlStateMachine'));
const AvlTransitionDetail = lazyChunk('AvlTransitionDetail', () => import('../../avl/molecules/AvlTransitionDetail'));
const AvlTransitionExplainer = lazyChunk('AvlTransitionExplainer', () => import('../../avl/molecules/AvlTransitionExplainer'));
const BehaviorView = lazyChunk('BehaviorView', () => import('../../avl/molecules/BehaviorView'));
const FlowCanvas = lazyChunk('FlowCanvas', () => import('../../avl/organisms/FlowCanvas'));
const LayersPanel = lazyChunk('LayersPanel', () => import('../../avl/organisms/LayersPanel'));
const ModuleCard = lazyChunk('ModuleCard', () => import('../../avl/molecules/ModuleCard'));
const OrbInspector = lazyChunk('OrbInspector', () => import('../../avl/organisms/OrbInspector'));

/**
 * Maps component names to actual React components.
 * Generated from @almadar/core/patterns component-mapping.json.
 *
 * Pattern wrappers (ButtonPattern, VStackPattern, etc.) adapt the raw component
 * API to the render-ui config format. Direct components are used when no wrapper exists.
 */
export const COMPONENT_REGISTRY: Record<string, React.ComponentType<any>> = {
  get 'Accordion'() { return Accordion; },
  get 'ActionPalette'() { return ActionPalette; },
  get 'ActionTile'() { return ActionTile; },
  get 'ActivationBlock'() { return ActivationBlock; },
  get 'ActivityRail'() { return ActivityRail; },
  get 'AgentActivityFeed'() { return AgentActivityFeed; },
  get 'AgentActivityRow'() { return AgentActivityRow; },
  get 'AgentChatFeed'() { return AgentChatFeed; },
  get 'Alert'() { return AlertPattern; },
  get 'AlertPattern'() { return AlertPattern; },
  get 'AlgoGraphCanvas'() { return AlgoGraphCanvas; },
  get 'AlgorithmCanvas'() { return AlgorithmCanvas; },
  get 'AnimatedCounter'() { return AnimatedCounter; },
  get 'AnimatedGraphic'() { return AnimatedGraphic; },
  get 'AnimatedReveal'() { return AnimatedReveal; },
  get 'Aside'() { return Aside; },
  get 'AtlasImage'() { return AtlasImage; },
  get 'AtlasPanel'() { return AtlasPanel; },
  get 'AuthLayout'() { return AuthLayout; },
  get 'Avatar'() { return Avatar; },
  get 'AvlGlyph'() { return AvlGlyph; },
  get 'AvlStateMachine'() { return AvlStateMachine; },
  get 'AvlTransitionDetail'() { return AvlTransitionDetail; },
  get 'AvlTransitionExplainer'() { return AvlTransitionExplainer; },
  get 'Badge'() { return Badge; },
  get 'BehaviorView'() { return BehaviorView; },
  get 'BiologyCanvas'() { return BiologyCanvas; },
  get 'BloomQuizBlock'() { return BloomQuizBlock; },
  get 'Box'() { return BoxPattern; },
  get 'BoxPattern'() { return BoxPattern; },
  get 'BranchingLogicBuilder'() { return BranchingLogicBuilder; },
  get 'Breadcrumb'() { return Breadcrumb; },
  get 'Button'() { return ButtonPattern; },
  get 'ButtonGroup'() { return ButtonGroup; },
  get 'ButtonPattern'() { return ButtonPattern; },
  get 'CalendarGrid'() { return CalendarGrid; },
  get 'Canvas'() { return Canvas; },
  get 'Canvas2D'() { return Canvas2D; },
  get 'Card'() { return Card; },
  get 'Carousel'() { return Carousel; },
  get 'Center'() { return Center; },
  get 'ChangeList'() { return ChangeList; },
  get 'Chart'() { return Chart; },
  get 'ChartLegend'() { return ChartLegend; },
  get 'ChatBar'() { return ChatBar; },
  get 'Checkbox'() { return Checkbox; },
  get 'ChemistryCanvas'() { return ChemistryCanvas; },
  get 'ChoiceButton'() { return ChoiceButton; },
  get 'CodeBlock'() { return CodeBlock; },
  get 'CodeRunnerPanel'() { return CodeRunnerPanel; },
  get 'CommandPalette'() { return CommandPalette; },
  get 'CommitRow'() { return CommitRow; },
  get 'ConditionalWrapper'() { return ConditionalWrapper; },
  get 'ConfettiEffect'() { return ConfettiEffect; },
  get 'ConfirmDialog'() { return ConfirmDialog; },
  get 'ConnectionBlock'() { return ConnectionBlock; },
  get 'Container'() { return Container; },
  get 'ContentRenderer'() { return ContentRenderer; },
  get 'ControlButton'() { return ControlButton; },
  get 'ControlGrid'() { return ControlGrid; },
  get 'CounterTemplate'() { return CounterTemplate; },
  get 'DashboardGrid'() { return DashboardGrid; },
  get 'DashboardLayout'() { return DashboardLayout; },
  get 'DataGrid'() { return DataGrid; },
  get 'DataList'() { return DataList; },
  get 'DateRangePicker'() { return DateRangePicker; },
  get 'DateRangeSelector'() { return DateRangeSelector; },
  get 'DayCell'() { return DayCell; },
  get 'DetailPanel'() { return DetailPanel; },
  get 'Dialog'() { return Dialog; },
  get 'DialogueBubble'() { return DialogueBubble; },
  get 'Divider'() { return DividerPattern; },
  get 'DividerPattern'() { return DividerPattern; },
  get 'DocBreadcrumb'() { return DocBreadcrumb; },
  get 'DocPagination'() { return DocPagination; },
  get 'DocSearch'() { return DocSearch; },
  get 'DocSidebar'() { return DocSidebar; },
  get 'DocTOC'() { return DocTOC; },
  get 'DockLayout'() { return DockLayout; },
  get 'DocumentDetails'() { return DocumentDetails; },
  get 'DocumentPanel'() { return DocumentPanel; },
  get 'DocumentViewer'() { return DocumentViewer; },
  get 'DrawEmitter'() { return DrawEmitter; },
  get 'DrawGroup'() { return DrawGroup; },
  get 'DrawMesh'() { return DrawMesh; },
  get 'DrawShape'() { return DrawShape; },
  get 'DrawShapeLayer'() { return DrawShapeLayer; },
  get 'DrawSkinnedMesh'() { return DrawSkinnedMesh; },
  get 'DrawSprite'() { return DrawSprite; },
  get 'DrawSpriteLayer'() { return DrawSpriteLayer; },
  get 'DrawText'() { return DrawText; },
  get 'DrawTextLayer'() { return DrawTextLayer; },
  get 'Drawer'() { return Drawer; },
  get 'DrawerSlot'() { return DrawerSlot; },
  get 'EdgeDecoration'() { return EdgeDecoration; },
  get 'EmojiPicker'() { return EmojiPicker; },
  get 'EmptyState'() { return EmptyState; },
  get 'ErrorBoundary'() { return ErrorBoundary; },
  get 'ErrorState'() { return ErrorState; },
  get 'FeatureCard'() { return FeatureCard; },
  get 'FeatureGrid'() { return FeatureGrid; },
  get 'FileTree'() { return FileTree; },
  get 'FilterGroup'() { return FilterGroup; },
  get 'FilterPill'() { return FilterPill; },
  get 'Flex'() { return Flex; },
  get 'FlipCard'() { return FlipCard; },
  get 'FlipContainer'() { return FlipContainer; },
  get 'FloatingActionButton'() { return FloatingActionButton; },
  get 'FloatingToolbar'() { return FloatingToolbar; },
  get 'FlowCanvas'() { return FlowCanvas; },
  get 'Form'() { return Form; },
  get 'FormField'() { return FormField; },
  get 'FormLayout'() { return FormLayout; },
  get 'FormSectionHeader'() { return FormSectionHeader; },
  get 'FxOverlay'() { return FxOverlay; },
  get 'GameAudioCue'() { return GameAudioCue; },
  get 'GameAudioToggle'() { return GameAudioToggle; },
  get 'GameHud'() { return GameHud; },
  get 'GameIcon'() { return GameIcon; },
  get 'GameMenu'() { return GameMenu; },
  get 'GameShell'() { return GameShell; },
  get 'Gantt'() { return Gantt; },
  get 'GenericAppTemplate'() { return GenericAppTemplate; },
  get 'GeometricPattern'() { return GeometricPattern; },
  get 'GradientDivider'() { return GradientDivider; },
  get 'GraphCanvas'() { return GraphCanvas; },
  get 'GraphView'() { return GraphView; },
  get 'Grid'() { return Grid; },
  get 'GuestView'() { return GuestView; },
  get 'HStack'() { return HStack; },
  get 'Header'() { return Header; },
  get 'HealthBar'() { return HealthBar; },
  get 'Icon'() { return Icon; },
  get 'IconButton'() { return IconButtonPattern; },
  get 'IconButtonPattern'() { return IconButtonPattern; },
  get 'Image'() { return Image; },
  get 'ImportPreviewTree'() { return ImportPreviewTree; },
  get 'ImportProgress'() { return ImportProgress; },
  get 'ImportSourcePicker'() { return ImportSourcePicker; },
  get 'InfiniteScrollSentinel'() { return InfiniteScrollSentinel; },
  get 'Input'() { return Input; },
  get 'InputGroup'() { return InputGroup; },
  get 'JazariStateMachine'() { return JazariStateMachine; },
  get 'Label'() { return LabelPattern; },
  get 'LabelPattern'() { return LabelPattern; },
  get 'LawReferenceTooltip'() { return LawReferenceTooltip; },
  get 'LayersPanel'() { return LayersPanel; },
  get 'LearningCanvas'() { return LearningCanvas; },
  get 'Lightbox'() { return Lightbox; },
  get 'LikertScale'() { return LikertScale; },
  get 'LineChart'() { return LineChart; },
  get 'LoadingState'() { return LoadingState; },
  get 'MachinePanel'() { return MachinePanel; },
  get 'MapSceneCanvas'() { return MapSceneCanvas; },
  get 'MapView'() { return MapView; },
  get 'AnnotatedMedia'() { return AnnotatedMedia; },
  get 'MarkdownContent'() { return MarkdownContent; },
  get 'MasterDetailLayout'() { return MasterDetailLayout; },
  get 'MathCanvas'() { return MathCanvas; },
  get 'MatrixQuestion'() { return MatrixQuestion; },
  get 'MediaGallery'() { return MediaGallery; },
  get 'Menu'() { return Menu; },
  get 'Meter'() { return Meter; },
  get 'Modal'() { return Modal; },
  get 'ModalSlot'() { return ModalSlot; },
  get 'ModuleCard'() { return ModuleCard; },
  get 'Navigation'() { return Navigation; },
  get 'NumberStepper'() { return NumberStepper; },
  get 'OptionConstraintGroup'() { return OptionConstraintGroup; },
  get 'OrbInspector'() { return OrbInspector; },
  get 'OrbitalVisualization'() { return OrbitalVisualization; },
  get 'Overlay'() { return Overlay; },
  get 'PageHeader'() { return PageHeader; },
  get 'PageHint'() { return PageHint; },
  get 'PageTransition'() { return PageTransition; },
  get 'Pagination'() { return Pagination; },
  get 'PatternTile'() { return PatternTile; },
  get 'PhysicsCanvas'() { return PhysicsCanvas; },
  get 'Popover'() { return Popover; },
  get 'PositionedCanvas'() { return PositionedCanvas; },
  get 'Presence'() { return Presence; },
  get 'ProgressBar'() { return ProgressBar; },
  get 'ProgressDots'() { return ProgressDots; },
  get 'PullToRefresh'() { return PullToRefresh; },
  get 'QrScanner'() { return QrScanner; },
  get 'QuizBlock'() { return QuizBlock; },
  get 'Radio'() { return Radio; },
  get 'RangeSlider'() { return RangeSlider; },
  get 'ReflectionBlock'() { return ReflectionBlock; },
  get 'RelationSelect'() { return RelationSelect; },
  get 'RepeatableFormSection'() { return RepeatableFormSection; },
  get 'ReplyTree'() { return ReplyTree; },
  get 'RichTextEditor'() { return RichTextEditor; },
  get 'RuntimeDebugger'() { return RuntimeDebugger; },
  get 'ScaledDiagram'() { return ScaledDiagram; },
  get 'ScoreDisplay'() { return ScoreDisplay; },
  get 'SearchInput'() { return SearchInput; },
  get 'Section'() { return Section; },
  get 'SectionHeader'() { return SectionHeader; },
  get 'SegmentRenderer'() { return SegmentRenderer; },
  get 'Select'() { return Select; },
  get 'SequenceBar'() { return SequenceBar; },
  get 'SidePanel'() { return SidePanel; },
  get 'Sidebar'() { return Sidebar; },
  get 'SignaturePad'() { return SignaturePad; },
  get 'SimpleGrid'() { return SimpleGrid; },
  get 'Skeleton'() { return Skeleton; },
  get 'SocialProof'() { return SocialProof; },
  get 'SortableList'() { return SortableList; },
  get 'Spacer'() { return SpacerPattern; },
  get 'SpacerPattern'() { return SpacerPattern; },
  get 'Sparkline'() { return Sparkline; },
  get 'Spinner'() { return Spinner; },
  get 'Split'() { return Split; },
  get 'SplitPane'() { return SplitPane; },
  get 'Stack'() { return Stack; },
  get 'StarRating'() { return StarRating; },
  get 'StatBadge'() { return StatBadge; },
  get 'StatCard'() { return StatCard; },
  get 'StatDisplay'() { return StatDisplay; },
  get 'StateGraph'() { return StateGraph; },
  get 'StateJsonView'() { return StateJsonView; },
  get 'StateMachineView'() { return StateMachineView; },
  get 'StatusDot'() { return StatusDot; },
  get 'SubagentTracePanel'() { return SubagentTracePanel; },
  get 'SvgBranch'() { return SvgBranch; },
  get 'SvgConnection'() { return SvgConnection; },
  get 'SvgFlow'() { return SvgFlow; },
  get 'SvgGrid'() { return SvgGrid; },
  get 'SvgLobe'() { return SvgLobe; },
  get 'SvgMesh'() { return SvgMesh; },
  get 'SvgMorph'() { return SvgMorph; },
  get 'SvgNode'() { return SvgNode; },
  get 'SvgPulse'() { return SvgPulse; },
  get 'SvgRing'() { return SvgRing; },
  get 'SvgShield'() { return SvgShield; },
  get 'SvgStack'() { return SvgStack; },
  get 'SwipeableRow'() { return SwipeableRow; },
  get 'Switch'() { return Switch; },
  get 'TabbedContainer'() { return TabbedContainer; },
  get 'TableView'() { return TableView; },
  get 'Tabs'() { return Tabs; },
  get 'TagInput'() { return TagInput; },
  get 'TextHighlight'() { return TextHighlight; },
  get 'Textarea'() { return Textarea; },
  get 'ThemeToggle'() { return ThemeToggle; },
  get 'TimeSlotCell'() { return TimeSlotCell; },
  get 'Timeline'() { return Timeline; },
  get 'TimerDisplay'() { return TimerDisplay; },
  get 'Toast'() { return Toast; },
  get 'ToastSlot'() { return ToastSlot; },
  get 'Tooltip'() { return Tooltip; },
  get 'TopNavItem'() { return TopNavItem; },
  get 'TourSpotlight'() { return TourSpotlight; },
  get 'TraitFrame'() { return TraitFrame; },
  get 'TraitSlot'() { return TraitSlot; },
  get 'TrendIndicator'() { return TrendIndicator; },
  get 'TypewriterText'() { return TypewriterText; },
  get 'Typography'() { return Typography; },
  get 'UISlotComponent'() { return UISlotComponent; },
  get 'UISlotRenderer'() { return UISlotRenderer; },
  get 'UploadDropZone'() { return UploadDropZone; },
  get 'VStack'() { return VStack; },
  get 'VersionDiff'() { return VersionDiff; },
  get 'VideoEmbed'() { return VideoEmbed; },
  get 'ViolationAlert'() { return ViolationAlert; },
  get 'VoteStack'() { return VoteStack; },
  get 'WizardContainer'() { return WizardContainer; },
  get 'WizardNavigation'() { return WizardNavigation; },
  get 'WizardProgress'() { return WizardProgress; },

  // Semantic aliases
  get 'Text'() { return TextPattern; },
};
