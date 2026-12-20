import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Smartphone,
  RefreshCw,
  Images,
  WandSparkles,
  PencilRuler,
  AlertTriangle,
  Sparkles,
  Download,
  Plus,
  X,
  Check,
  CircleHelp,
  Type,
  Battery,
  Monitor,
  CheckCircle2,
  Info,
} from 'lucide-react';
import type { StitchedImage, Annotation, AnnotationType } from './types';
import { QuickStart } from './components/QuickStart';
import { createExampleFiles } from './utils/exampleImages';
import { ImageUploader } from './components/ImageUploader';
import { ControlPanel } from './components/ControlPanel';
import { ImageCropEditor } from './components/ImageCropEditor';
import { PreviewCanvas } from './components/PreviewCanvas';
import {
  detectCrossAxisShiftAsync,
  detectOverlapAsync,
  loadImage,
  visibleImageSource,
} from './utils/stitching';
import {
  clampCropValue,
  clampOverlapsToVisibleImages,
  restoreOriginalImages,
} from './utils/imageState';
import {
  readIncomingShare,
  acknowledgeIncomingShare,
} from './utils/incomingShare';
import { useDraft } from './hooks/useDraft';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useEditorProject } from './hooks/useEditorProject';
import {
  renderProject,
  exportSource,
  projectOutputSize,
  maximumExportWidthForProject,
  throwIfAborted,
} from './utils/renderProject';
import { anchorAnnotation } from './utils/annotations';
import { getStitchedLayout } from './utils/imageState';
import { commonEdgeBands } from './utils/fixedBars';
import {
  alignCrossAxis,
  applyManualCrop,
  clearPadding,
  restoreAlignmentCrops,
  type CrossAxisShiftEstimate,
} from './utils/crossAxisAlignment';
import { downloadBlob } from './utils/download';
import { planPdfExport, PdfExportError } from './utils/pdfExport';
import type { FileImportResult } from './utils/importResult';

function toolGroup(tab: string) {
  if (tab === 'cut' || tab === 'markup') return 'cut';
  if (tab === 'statusbar' || tab === 'mockup' || tab === 'watermark')
    return 'mockup';
  return tab;
}

function crossCropOffset(
  image: StitchedImage,
  direction: 'vertical' | 'horizontal'
) {
  return direction === 'vertical' ? image.cropLeft : image.cropTop;
}

function sourceSize(image: StitchedImage) {
  return { width: image.width, height: image.height };
}

interface ExportProgress {
  label: string;
  current?: number;
  total?: number;
  cancellable: boolean;
}

function App() {
  const {
    images,
    overlaps,
    annotations,
    direction,
    gap,
    statusBar,
    mockup,
    watermark,
    exportConfig,
    setImages,
    setOverlaps,
    setAnnotations,
    setDirection,
    setGap,
    setStatusBar,
    setMockup,
    setWatermark,
    setExportConfig,
    project,
    projectRef: editorProjectRef,
    restoreProject,
    commitState,
    replaceState,
    undo,
    redo,
    history,
    historyIndex,
  } = useEditorProject();
  const [isExample, setIsExample] = useState(false);
  const [isPreparingExample, setIsPreparingExample] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const isImportingRef = useRef(isImporting);
  isImportingRef.current = isImporting;
  const [showHelp, setShowHelp] = useState(false);
  const helpDialogRef = useRef<HTMLDivElement>(null);
  const helpCloseRef = useRef<HTMLButtonElement>(null);
  const lastTabByGroupRef = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!showHelp) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    helpCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowHelp(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(
        helpDialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus();
    };
  }, [showHelp]);
  const [exportFailed, setExportFailed] = useState(false);
  const [exportFailureAction, setExportFailureAction] = useState<
    'resize' | 'options'
  >('resize');
  const [copyStatus, setCopyStatusMessage] = useState('');
  const [copyStatusTone, setCopyStatusTone] = useState<
    'info' | 'success' | 'warning' | 'error'
  >('info');
  const setCopyStatus = useCallback((message: string) => {
    setCopyStatusMessage(message);
    setCopyStatusTone('info');
  }, []);
  const showStatus = useCallback(
    (
      message: string,
      tone: 'info' | 'success' | 'warning' | 'error' = 'info'
    ) => {
      setCopyStatusMessage(message);
      setCopyStatusTone(tone);
    },
    []
  );
  useEffect(() => {
    if (copyStatusTone !== 'success' || !copyStatus) return;
    const timer = window.setTimeout(() => {
      setCopyStatusMessage('');
      setCopyStatusTone('info');
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [copyStatus, copyStatusTone]);
  const draft = useDraft(
    project,
    (next) => {
      // Restoration is a project command: invalidate any older import/alignment result.
      imageChangeSequenceRef.current++;
      pendingCropRef.current = null;
      pendingOverlapRef.current = null;
      crossShiftPairsRef.current.clear();
      invalidateStitch();
      setUncertainSeams([]);
      setFocusedSeam(null);
      setSelectedAnnotationId(null);
      setIsExample(false);
      restoreProject(next);
    },
    !isExample
  );
  const appUpdate = useAppUpdate(draft.saveForReload);
  const [incomingShare, setIncomingShare] = useState<{
    id: string;
    files: File[];
    autoImport: boolean;
    notice?: string;
  } | null>(null);
  const [pendingNativeSave, setPendingNativeSave] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [shareAckRetry, setShareAckRetry] = useState<{
    id: string;
    accepted: File[];
  } | null>(null);
  useEffect(() => {
    let alive = true;
    readIncomingShare()
      .then((share) => {
        if (alive && share) {
          setIncomingShare({ ...share, autoImport: true });
          setActiveTab('upload');
          setPanelOpen(true);
        }
      })
      .catch(() => {
        if (alive)
          showStatus('无法读取本机分享，请检查本地存储后重试。', 'error');
      });
    return () => {
      alive = false;
    };
  }, [showStatus]);
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input,textarea,[contenteditable="true"]')
      )
        return;
      const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/')
      );
      if (files.length) {
        event.preventDefault();
        setIncomingShare({ id: '', files, autoImport: true });
        if (!isImportingRef.current) {
          setActiveTab('upload');
          setPanelOpen(true);
        }
      }
    };
    const native = async () => {
      const bridge = (
        window as unknown as {
          AndroidApp?: {
            listSharedImages?: () => string;
            readSharedImage: (i: number) => string;
            readSharedBatchImage?: (batchId: string, index: number) => string;
            getPendingSave?: () => string;
            discardPendingSave?: () => void;
          };
        }
      ).AndroidApp;
      if (bridge?.getPendingSave) {
        try {
          const pending = bridge.getPendingSave();
          if (pending) {
            const detail = JSON.parse(pending) as { id?: string; name?: string };
            if (detail.id)
              setPendingNativeSave({
                id: detail.id,
                name: detail.name || '未完成的导出',
              });
          }
        } catch {
          // A malformed optional recovery hint must not block sharing.
        }
      }
      if (!bridge?.listSharedImages) return;
      try {
        const entries = JSON.parse(bridge.listSharedImages()) as {
          index: number;
          batchIndex?: number;
          batchId?: string;
          mime: string;
          empty?: boolean;
          truncatedCount?: number;
          unreadableCount?: number;
        }[];
        const batchId = entries.find((entry) => entry.batchId)?.batchId;
        const batchEntries = batchId
          ? entries.filter((entry) => entry.batchId === batchId)
          : entries;
        const files: File[] = [];
        let sharedBytes = 0;
        for (const entry of batchEntries) {
          const sourceIndex = entry.batchIndex ?? entry.index;
          const fileIndex = sourceIndex >= 0 ? sourceIndex + 1 : 1;
          const mime = entry.mime || 'application/octet-stream';
          const extension = mime.split('/')[1]?.split('+')[0] || 'bin';
          let blob: Blob | null = null;
          if (!entry.empty && entry.index >= 0) {
            try {
              const data =
                bridge.readSharedBatchImage && entry.batchId
                  ? bridge.readSharedBatchImage(entry.batchId, sourceIndex)
                  : bridge.readSharedImage(entry.index);
              if (data) {
                const candidate = await (
                  await fetch(`data:${mime};base64,${data}`)
                ).blob();
                if (sharedBytes + candidate.size <= 48 * 1024 * 1024)
                  blob = candidate;
              }
            } catch {
              // Keep a rejected placeholder so one bad attachment cannot drop the batch.
            }
          }
          if (blob) {
            sharedBytes += blob.size;
            files.push(
              new File([blob], `shared-${fileIndex}.${extension}`, {
                type: mime,
              })
            );
          } else {
            files.push(
              new File([], `shared-${fileIndex}.bin`, {
                type: 'application/octet-stream',
              })
            );
          }
        }
        const metadata = batchEntries[0];
        const notes: string[] = [];
        if (metadata?.truncatedCount)
          notes.push('本次分享超过 10 张，仅接收前 10 张');
        if (metadata?.unreadableCount)
          notes.push(`${metadata.unreadableCount} 张分享附件无法读取`);
        if (files.length) {
          setIncomingShare({
            id: batchId ? `native:${batchId}` : 'native',
            files,
            autoImport: true,
            notice: notes.length ? `${notes.join('；')}。` : undefined,
          });
          if (!isImportingRef.current) {
            setActiveTab('upload');
            setPanelOpen(true);
          }
          if (notes.length) showStatus(`${notes.join('；')}。`, 'warning');
        }
      } catch (error) {
        showStatus(
          error instanceof Error ? error.message : '无法读取系统分享',
          'error'
        );
      }
    };
    const nativeResult = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string }>).detail;
      if (detail?.id)
        setPendingNativeSave((current) =>
          current?.id === detail.id ? null : current
        );
    };
    window.addEventListener('paste', paste);
    window.addEventListener('picsew-share-ready', native);
    window.addEventListener('picsew-export-result', nativeResult);
    void native();
    return () => {
      window.removeEventListener('paste', paste);
      window.removeEventListener('picsew-share-ready', native);
      window.removeEventListener('picsew-export-result', nativeResult);
    };
  }, [showStatus]);
  const [barSuggestion, setBarSuggestion] = useState<{
    top: number;
    bottom: number;
  } | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<
    string | null
  >(null);
  const [cropSelectedId, setCropSelectedId] = useState<string | null>(null);
  const [advancedCutOpen, setAdvancedCutOpen] = useState(false);
  // Overlaps between adjacent slices
  // A low-confidence join must be highlighted for review, never silently trimmed.
  const [uncertainSeams, setUncertainSeams] = useState<number[]>([]);
  const [focusedSeam, setFocusedSeam] = useState<{
    index: number;
    token: number;
  } | null>(null);
  const seamNavigationSequence = useRef(0);

  // Stitching process states
  const [isStitching, setIsStitching] = useState<boolean>(false);
  const [stitchProgress, setStitchProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const stitchControllerRef = useRef<AbortController | null>(null);
  const beginStitch = (total: number) => {
    stitchControllerRef.current?.abort();
    const controller = new AbortController();
    stitchControllerRef.current = controller;
    setIsStitching(true);
    setStitchProgress({ done: 0, total });
    return controller;
  };
  const reportStitch = (
    controller: AbortController,
    done: number,
    total: number
  ) => {
    if (stitchControllerRef.current !== controller || controller.signal.aborted)
      return;
    setStitchProgress({ done, total });
  };
  const finishStitch = (controller: AbortController) => {
    if (stitchControllerRef.current !== controller) return;
    stitchControllerRef.current = null;
    setIsStitching(false);
    setStitchProgress(null);
  };
  const invalidateStitch = () => {
    stitchControllerRef.current?.abort();
    stitchControllerRef.current = null;
    setIsStitching(false);
    setStitchProgress(null);
  };

  // Mobile responsiveness check
  const [isMobile, setIsMobile] = useState<boolean>(window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Active navigation tab
  const [activeTab, setActiveTab] = useState<string>('stitch');
  const [panelOpen, setPanelOpen] = useState(false);

  // Annotation/Markup parameters
  const [selectedTool, setSelectedTool] = useState<
    AnnotationType | 'select' | 'cut-horizontal' | 'cut-vertical'
  >('select');
  const [color, setColor] = useState<string>('#ff3b30'); // Red
  const [strokeWidth, setStrokeWidth] = useState<number>(5);
  const [fontSize, setFontSize] = useState<number>(24);

  const pendingOverlapRef = useRef<number[] | null>(null);
  const crossShiftPairsRef = useRef(
    new Map<string, CrossAxisShiftEstimate>()
  );
  const showImportMessage = useCallback((message: string) => {
    setCopyStatus(message);
    setExportFailed(false);
  }, [setCopyStatus]);
  const incomingShareRef = useRef(incomingShare);
  incomingShareRef.current = incomingShare;
  const wasImportingRef = useRef(false);
  useEffect(() => {
    if (isImporting) {
      wasImportingRef.current = true;
      return;
    }
    if (wasImportingRef.current && incomingShare?.autoImport) {
      setActiveTab('upload');
      setPanelOpen(true);
    }
    wasImportingRef.current = false;
  }, [isImporting, incomingShare?.autoImport]);
  const finishNativeShare = useCallback((id: string) => {
    const bridge = (
      window as unknown as {
        AndroidApp?: {
          finishSharedImport?: () => void;
          finishSharedBatch?: (batchId: string, indices: string) => void;
        };
      }
    ).AndroidApp;
    if (id.startsWith('native:'))
      bridge?.finishSharedBatch?.(id.slice('native:'.length), '[]');
    else bridge?.finishSharedImport?.();
  }, []);
  const finishNativeFiles = useCallback((id: string, files: File[]) => {
    const indices = files
      .map((file) => /^shared-(\d+)\./.exec(file.name)?.[1])
      .filter((value): value is string => !!value)
      .map(Number)
      .map((index) => index - 1)
      .filter((index) => index >= 0);
    if (!indices.length) return;
    const bridge = (
      window as unknown as {
        AndroidApp?: {
          finishSharedImages?: (indices: string) => void;
          finishSharedBatch?: (batchId: string, indices: string) => void;
        };
      }
    ).AndroidApp;
    if (id.startsWith('native:'))
      bridge?.finishSharedBatch?.(
        id.slice('native:'.length),
        JSON.stringify(indices)
      );
    else bridge?.finishSharedImages?.(JSON.stringify(indices));
  }, []);
  const discardPendingNativeSave = useCallback(() => {
    (
      window as unknown as {
        AndroidApp?: { discardPendingSave?: () => void };
      }
    ).AndroidApp?.discardPendingSave?.();
    setPendingNativeSave(null);
  }, []);
  const handleIncomingImportResult = useCallback(
    async (result: FileImportResult) => {
      const share = incomingShareRef.current;
      if (!share) return;
      // The upload panel can close as soon as images are added. Mark this batch
      // as consumed before any asynchronous acknowledgement so a remounted
      // uploader cannot import the same share a second time.
      setIncomingShare((current) =>
        current?.id === share.id && current.files === share.files
          ? { ...current, autoImport: false }
          : current
      );
      const rejectedFiles = result.rejected.map((entry) => entry.file);
      if (share.id === 'native' || share.id.startsWith('native:')) {
        if (rejectedFiles.length) {
          if (result.accepted.length) finishNativeFiles(share.id, result.accepted);
          setIncomingShare({
            id: share.id,
            files: rejectedFiles,
            autoImport: false,
            notice: share.notice,
          });
        } else {
          finishNativeShare(share.id);
          setIncomingShare(null);
        }
        return;
      }
      if (share.id && result.accepted.length) {
        try {
          const remaining = await acknowledgeIncomingShare(
            share.id,
            result.accepted
          );
          setShareAckRetry(null);
          if (remaining.length)
            setIncomingShare({
              id: share.id,
              files: remaining,
              autoImport: false,
            });
          else setIncomingShare(null);
        } catch {
          setShareAckRetry({ id: share.id, accepted: result.accepted });
          showStatus(
            '分享图片已导入，但本机待处理状态更新失败；请重试同步，避免刷新后重复导入。',
            'warning'
          );
          setIncomingShare(
            rejectedFiles.length
              ? {
                  id: share.id,
                  files: rejectedFiles,
                  autoImport: false,
                  notice: share.notice,
                }
              : null
          );
        }
        return;
      }
      if (rejectedFiles.length)
        setIncomingShare({ id: share.id, files: rejectedFiles, autoImport: false });
      else setIncomingShare(null);
    },
    [finishNativeFiles, finishNativeShare, showStatus]
  );
  const retryShareAcknowledgement = useCallback(() => {
    const retry = shareAckRetry;
    if (!retry) return;
    void acknowledgeIncomingShare(retry.id, retry.accepted)
      .then((remaining) => {
        setShareAckRetry(null);
        if (remaining.length)
          setIncomingShare({
            id: retry.id,
            files: remaining,
            autoImport: false,
          });
        else setIncomingShare(null);
        showStatus('分享状态已同步。', 'success');
      })
      .catch(() =>
        showStatus('仍无法同步分享状态，请检查本地存储后重试。', 'error')
      );
  }, [shareAckRetry, showStatus]);
  const retryIncomingShare = useCallback(() => {
    const share = incomingShareRef.current;
    if (!share) return;
    setActiveTab('upload');
    setPanelOpen(true);
    setSelectedTool('select');
    setIncomingShare({ ...share, files: [...share.files], autoImport: true });
  }, []);
  const ignoreIncomingShare = useCallback(() => {
    const share = incomingShareRef.current;
    if (!share) return;
    if (share.id === 'native' || share.id.startsWith('native:')) {
      setShareAckRetry(null);
      finishNativeShare(share.id);
      setIncomingShare(null);
      return;
    }
    if (!share.id) {
      setShareAckRetry(null);
      setIncomingShare(null);
      return;
    }
    const retry = shareAckRetry;
    const filesToAcknowledge =
      retry?.id === share.id ? [...retry.accepted, ...share.files] : share.files;
    void acknowledgeIncomingShare(share.id, filesToAcknowledge)
      .then((remaining) => {
        setShareAckRetry(null);
        if (remaining.length)
          setIncomingShare({
            id: share.id,
            files: remaining,
            autoImport: false,
          });
        else setIncomingShare(null);
      })
      .catch(() =>
        showStatus('无法清除分享文件，请检查本地存储后重试。', 'error')
      );
  }, [finishNativeShare, shareAckRetry, showStatus]);
  const [isExporting, setIsExporting] = useState(false);
  const exportInFlightRef = useRef(false);
  const exportControllerRef = useRef<AbortController | null>(null);
  const exportCancellableRef = useRef(true);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(
    null
  );
  // Canvas Reference to fetch rendered bitmap
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Ignore the results of an older asynchronous image list change.
  const imageChangeSequenceRef = useRef(0);
  const overlapEditSequenceRef = useRef(0);

  // Reset independently of the bounded undo history.
  const handleResetAll = () => {
    if (!images.length) return;
    if (window.confirm('确定要重置全部裁剪、分割、重合度和标注吗？')) {
      imageChangeSequenceRef.current++;
      pendingOverlapRef.current = null;
      crossShiftPairsRef.current.clear();
      invalidateStitch();
      const resetImages = restoreOriginalImages(images);
      commitState(
        resetImages,
        Array(Math.max(0, resetImages.length - 1)).fill(0),
        []
      );
      setUncertainSeams([]);
      setSelectedTool('select');
    }
  };

  // Keep manually adjusted overlaps only while the same two images remain adjacent.
  // Reorder/removal must not inherit an overlap from a different image pair.
  const handleImagesChange = async (newImgs: StitchedImage[]) => {
    const sequence = ++imageChangeSequenceRef.current;
    const controller = beginStitch(Math.max(0, newImgs.length - 1));
    const initialProject = editorProjectRef.current;
    const overlapEditSequence = overlapEditSequenceRef.current;
    const previousPairs = new Map<
      string,
      { pixels: number; review: boolean }
    >();
    for (let i = 0; i < initialProject.images.length - 1; i++) {
      previousPairs.set(
        `${initialProject.images[i].id}:${initialProject.images[i + 1].id}`,
        {
          pixels: initialProject.overlaps[i] ?? 0,
          review: uncertainSeams.includes(i),
        }
      );
    }

    const newOverlaps: number[] = [];
    const newShifts: CrossAxisShiftEstimate[] = [];
    const newWarnings: number[] = [];
    try {
      const decodedImages = new Map<string, HTMLImageElement>();
      const getDecoded = async (
        img: StitchedImage
      ): Promise<HTMLImageElement> => {
        const cached = decodedImages.get(img.id);
        if (cached) return cached;
        const element = await loadImage(img.src, controller.signal);
        decodedImages.set(img.id, element);
        return element;
      };

      for (let i = 0; i < newImgs.length - 1; i++) {
        reportStitch(controller, i, newImgs.length - 1);
        const pair = `${newImgs[i].id}:${newImgs[i + 1].id}`;
        const previous = previousPairs.get(pair);
        let overlap = previous?.pixels ?? 0;
        let review = previous?.review ?? false;
        let shift: CrossAxisShiftEstimate = {
          shift: 0,
          confidence: 'low',
          response: 0,
        };
        try {
          const [first, second] = await Promise.all([
            getDecoded(newImgs[i]),
            getDecoded(newImgs[i + 1]),
          ]);
          const firstVisible = visibleImageSource(first, newImgs[i]);
          const secondVisible = visibleImageSource(second, newImgs[i + 1]);
          if (!previous) {
            const match = await detectOverlapAsync(
              firstVisible,
              secondVisible,
              undefined,
              direction,
              controller.signal
            );
            overlap = match.overlap;
            review = match.confidence !== 'high';
          }
          if (overlap > 0)
            shift = await detectCrossAxisShiftAsync(
              firstVisible,
              secondVisible,
              overlap,
              direction,
              crossCropOffset(newImgs[i], direction),
              crossCropOffset(newImgs[i + 1], direction),
              sourceSize(newImgs[i]),
              sourceSize(newImgs[i + 1]),
              controller.signal
            );
        } catch (error) {
          if (controller.signal.aborted) throw error;
          console.error('Error calculating overlap', error);
          overlap = previous?.pixels ?? 0;
          review = true;
        }
        newOverlaps.push(overlap);
        newShifts.push(shift);
        if (review || shift.confidence === 'low') newWarnings.push(i);
        reportStitch(controller, i + 1, newImgs.length - 1);
        if (sequence !== imageChangeSequenceRef.current) return false;
      }

      if (sequence !== imageChangeSequenceRef.current) return false;
      const latestProject = editorProjectRef.current;
      let finalOverlaps = newOverlaps;
      if (overlapEditSequenceRef.current !== overlapEditSequence) {
        const latestPairs = new Map<string, number>();
        for (let i = 0; i < latestProject.images.length - 1; i++)
          latestPairs.set(
            `${latestProject.images[i].id}:${latestProject.images[i + 1].id}`,
            latestProject.overlaps[i] ?? 0
          );
        finalOverlaps = newOverlaps.map((detected, index) => {
          const pair = `${newImgs[index].id}:${newImgs[index + 1].id}`;
          const latest = latestPairs.get(pair);
          const previous = previousPairs.get(pair);
          return latest !== undefined &&
            (!previous || latest !== previous.pixels)
            ? latest
            : detected;
        });
      }
      crossShiftPairsRef.current.clear();
      for (let i = 0; i < newShifts.length; i++)
        crossShiftPairsRef.current.set(
          `${newImgs[i].id}:${newImgs[i + 1].id}`,
          newShifts[i]
        );
      const alignedImages =
        newImgs.length > 1
          ? alignCrossAxis(newImgs, newShifts, direction).images
          : newImgs.map(clearPadding);
      commitState(
        alignedImages,
        clampOverlapsToVisibleImages(alignedImages, finalOverlaps, direction),
        latestProject.annotations
      );
      setUncertainSeams(newWarnings);
      // Importing a new batch immediately returns to the finished canvas.
      if (newImgs.length > initialProject.images.length) {
        setActiveTab('stitch');
        setPanelOpen(false);
        setSelectedTool('select');
      }
      return true;
    } catch (error) {
      if (controller.signal.aborted && sequence === imageChangeSequenceRef.current) {
        const fallback = Array.from({ length: newImgs.length - 1 }, (_, index) => {
          const pair = `${newImgs[index].id}:${newImgs[index + 1].id}`;
          return newOverlaps[index] ?? previousPairs.get(pair)?.pixels ?? 0;
        });
        commitState(
          newImgs,
          clampOverlapsToVisibleImages(newImgs, fallback, direction),
          editorProjectRef.current.annotations
        );
        setUncertainSeams(newImgs.slice(1).map((_, index) => index));
        showStatus('已停止自动对齐，导入的图片已保留；可以稍后重新对齐。');
        return true;
      }
      throw error;
    } finally {
      finishStitch(controller);
    }
  };

  // --- Auto Stitching Logic ---
  const handleAutoStitch = async (sourceImages: StitchedImage[] = images) => {
    if (sourceImages.length < 2) return;
    const sequence = ++imageChangeSequenceRef.current;
    const controller = beginStitch(sourceImages.length - 1);

    try {
      const newOverlaps: number[] = [];
      const newShifts: CrossAxisShiftEstimate[] = [];
      const warnings: number[] = [];
      let previousImage: HTMLImageElement | null = null;
      for (let i = 0; i < sourceImages.length - 1; i++) {
        reportStitch(controller, i, sourceImages.length - 1);
        const imgA: HTMLImageElement =
          previousImage ?? (await loadImage(sourceImages[i].src, controller.signal));
        const imgB = await loadImage(sourceImages[i + 1].src, controller.signal);
        const firstVisible = visibleImageSource(imgA, sourceImages[i]);
        const secondVisible = visibleImageSource(imgB, sourceImages[i + 1]);
        const match = await detectOverlapAsync(
          firstVisible,
          secondVisible,
          undefined,
          direction,
          controller.signal
        );
        if (imageChangeSequenceRef.current !== sequence) return;
        const shift =
          match.overlap > 0
            ? await detectCrossAxisShiftAsync(
                firstVisible,
                secondVisible,
                match.overlap,
                direction,
                crossCropOffset(sourceImages[i], direction),
                crossCropOffset(sourceImages[i + 1], direction),
                sourceSize(sourceImages[i]),
                sourceSize(sourceImages[i + 1]),
                controller.signal
              )
            : { shift: 0, confidence: 'low' as const, response: 0 };
        newOverlaps.push(match.overlap);
        newShifts.push(shift);
        if (match.confidence !== 'high' || shift.confidence === 'low')
          warnings.push(i);
        previousImage = imgB;
        reportStitch(controller, i + 1, sourceImages.length - 1);
      }

      if (imageChangeSequenceRef.current !== sequence) return;
      crossShiftPairsRef.current.clear();
      for (let i = 0; i < newShifts.length; i++)
        crossShiftPairsRef.current.set(
          `${sourceImages[i].id}:${sourceImages[i + 1].id}`,
          newShifts[i]
        );
      // Automatic alignment must not unexpectedly erase manual cropping.
      const alignedImages = alignCrossAxis(
        sourceImages,
        newShifts,
        direction
      ).images;
      commitState(
        alignedImages,
        clampOverlapsToVisibleImages(alignedImages, newOverlaps, direction),
        editorProjectRef.current.annotations
      );
      setUncertainSeams(warnings);
      setActiveTab('stitch');
    } catch (err) {
      if (controller.signal.aborted) {
        if (sequence === imageChangeSequenceRef.current)
          showStatus('已停止对齐，当前项目未改动。');
      } else {
        console.error('Error during auto stitching', err);
        showStatus(
          '自动拼接暂时没有完成，图片仍在。可以再次尝试，或点击“检查拼接”手动确认连接处。',
          'warning'
        );
      }
    } finally {
      finishStitch(controller);
    }
  };

  const handleDirectionChange = async (
    nextDirection: 'vertical' | 'horizontal'
  ) => {
    if (nextDirection === direction) return;
    const sequence = ++imageChangeSequenceRef.current;
    const sourceImages = images.map(restoreAlignmentCrops);
    setDirection(nextDirection);
    // Old seam values belong to a different axis; never reuse them.
    commitState(
      sourceImages,
      Array(Math.max(0, sourceImages.length - 1)).fill(0),
      annotations
    );
    setUncertainSeams([]);
    if (sourceImages.length < 2) return;
    const controller = beginStitch(sourceImages.length - 1);
    try {
      const detected: number[] = [];
      const shifts: CrossAxisShiftEstimate[] = [];
      const warnings: number[] = [];
      let previous: HTMLImageElement | null = null;
      for (let i = 0; i < sourceImages.length - 1; i++) {
        reportStitch(controller, i, sourceImages.length - 1);
        const first: HTMLImageElement =
          previous ?? (await loadImage(sourceImages[i].src, controller.signal));
        const second = await loadImage(sourceImages[i + 1].src, controller.signal);
        const firstVisible = visibleImageSource(first, sourceImages[i]);
        const secondVisible = visibleImageSource(second, sourceImages[i + 1]);
        const match = await detectOverlapAsync(
          firstVisible,
          secondVisible,
          undefined,
          nextDirection,
          controller.signal
        );
        if (imageChangeSequenceRef.current !== sequence) return;
        const shift =
          match.overlap > 0
            ? await detectCrossAxisShiftAsync(
                firstVisible,
                secondVisible,
                match.overlap,
                nextDirection,
                crossCropOffset(sourceImages[i], nextDirection),
                crossCropOffset(sourceImages[i + 1], nextDirection),
                sourceSize(sourceImages[i]),
                sourceSize(sourceImages[i + 1]),
                controller.signal
              )
            : { shift: 0, confidence: 'low' as const, response: 0 };
        detected.push(match.overlap);
        shifts.push(shift);
        if (match.confidence !== 'high' || shift.confidence === 'low')
          warnings.push(i);
        previous = second;
        reportStitch(controller, i + 1, sourceImages.length - 1);
      }
      if (imageChangeSequenceRef.current !== sequence) return;
      crossShiftPairsRef.current.clear();
      for (let i = 0; i < shifts.length; i++)
        crossShiftPairsRef.current.set(
          `${sourceImages[i].id}:${sourceImages[i + 1].id}`,
          shifts[i]
        );
      const alignedImages = alignCrossAxis(sourceImages, shifts, nextDirection).images;
      replaceState(
        alignedImages,
        clampOverlapsToVisibleImages(alignedImages, detected, nextDirection),
        editorProjectRef.current.annotations
      );
      setUncertainSeams(warnings);
    } catch (error) {
      if (controller.signal.aborted) {
        if (sequence === imageChangeSequenceRef.current) {
          setUncertainSeams(images.slice(1).map((_, index) => index));
          showStatus('已停止对齐，拼接方向已保留，可稍后重新对齐。');
        }
      } else {
        console.error(
          'Cannot recalculate overlap after switching direction',
          error
        );
        showStatus('切换方向后暂时无法完成对齐，可手动检查连接处。', 'warning');
      }
    } finally {
      finishStitch(controller);
    }
  };

  const detectBars = async () => {
    try {
      const samples = images.slice(0, 4);
      if (samples.length < 2) {
        setBarSuggestion({ top: 0, bottom: 0 });
        return;
      }
      const stripHeight = Math.min(
        240,
        ...samples.map((image) => image.height)
      );
      const topFrames: Uint8ClampedArray[] = [];
      const bottomFrames: Uint8ClampedArray[] = [];
      for (const image of samples) {
        const source = await loadImage(image.src);
        const top = document.createElement('canvas');
        const bottom = document.createElement('canvas');
        top.width = bottom.width = 48;
        top.height = bottom.height = stripHeight;
        top.getContext('2d')!.drawImage(
          source,
          0,
          0,
          image.width,
          stripHeight,
          0,
          0,
          48,
          stripHeight
        );
        bottom.getContext('2d')!.drawImage(
          source,
          0,
          image.height - stripHeight,
          image.width,
          stripHeight,
          0,
          0,
          48,
          stripHeight
        );
        topFrames.push(top.getContext('2d')!.getImageData(0, 0, 48, stripHeight).data);
        bottomFrames.push(
          bottom.getContext('2d')!.getImageData(0, 0, 48, stripHeight).data
        );
        source.src = '';
      }
      setBarSuggestion({
        top: commonEdgeBands(topFrames, 48, stripHeight, 0.9).top,
        bottom: commonEdgeBands(bottomFrames, 48, stripHeight, 0.9).bottom,
      });
    } catch {
      showStatus('无法读取顶栏样本，请手动裁剪', 'warning');
    }
  };
  const applyBars = () => {
    if (!barSuggestion) return;
    const next = images.map((image, index) => ({
      ...image,
      cropTop:
        index === 0
          ? image.cropTop
          : clampCropValue(
              image,
              'cropTop',
              Math.max(
                image.cropTop,
                Math.round(image.height * barSuggestion.top)
              )
            ),
      cropBottom:
        index === images.length - 1
          ? image.cropBottom
          : clampCropValue(
              image,
              'cropBottom',
              Math.max(
                image.cropBottom,
                Math.round(image.height * barSuggestion.bottom)
              )
            ),
    }));
    commitState(
      next,
      clampOverlapsToVisibleImages(next, overlaps, direction),
      annotations
    );
    setUncertainSeams(next.slice(1).map((_, i) => i));
    setBarSuggestion(null);
    void handleAutoStitch(next);
  };

  const rematchSeam = async (index: number) => {
    if (!images[index + 1]) return;
    const sequence = ++imageChangeSequenceRef.current;
    const controller = beginStitch(1);
    try {
      const [a, b] = await Promise.all([
        loadImage(images[index].src, controller.signal),
        loadImage(images[index + 1].src, controller.signal),
      ]);
      const firstVisible = visibleImageSource(a, images[index]);
      const secondVisible = visibleImageSource(b, images[index + 1]);
      const match = await detectOverlapAsync(
        firstVisible,
        secondVisible,
        undefined,
        direction,
        controller.signal
      );
      if (sequence !== imageChangeSequenceRef.current) return;
      const shift =
        match.overlap > 0
          ? await detectCrossAxisShiftAsync(
              firstVisible,
              secondVisible,
              match.overlap,
              direction,
              crossCropOffset(images[index], direction),
              crossCropOffset(images[index + 1], direction),
              sourceSize(images[index]),
              sourceSize(images[index + 1]),
              controller.signal
            )
          : { shift: 0, confidence: 'low' as const, response: 0 };
      crossShiftPairsRef.current.set(
        `${images[index].id}:${images[index + 1].id}`,
        shift
      );
      const shifts = images.slice(1).map((_, seamIndex) => {
        const pair = `${images[seamIndex].id}:${images[seamIndex + 1].id}`;
        return (
          crossShiftPairsRef.current.get(pair) ?? {
            shift: 0,
            confidence: 'low' as const,
            response: 0,
          }
        );
      });
      const alignedImages = alignCrossAxis(images, shifts, direction).images;
      const next = [...overlaps];
      next[index] = match.overlap;
      commitState(
        alignedImages,
        clampOverlapsToVisibleImages(alignedImages, next, direction),
        editorProjectRef.current.annotations
      );
      const confident = match.confidence === 'high' && shift.confidence !== 'low';
      setUncertainSeams((prev) =>
        confident
          ? prev.filter((i) => i !== index)
          : Array.from(new Set([...prev, index]))
      );
      reportStitch(controller, 1, 1);
    } catch (error) {
      if (controller.signal.aborted) {
        if (sequence === imageChangeSequenceRef.current)
          showStatus('已停止匹配，这处连接保持原样。');
      } else {
        console.error('Seam rematch failed', error);
        showStatus('这处接缝无法自动匹配，请手动精调', 'warning');
      }
    } finally {
      finishStitch(controller);
    }
  };

  const inspectSeam = (index: number) => {
    if (index < 0 || index >= images.length - 1) return;
    setPanelOpen(true);
    setAdvancedCutOpen(false);
    setSelectedTool('select');
    setActiveTab('stitch');
    setFocusedSeam({ index, token: ++seamNavigationSequence.current });
  };
  const openTool = (tab: string) => {
    const group = toolGroup(activeTab);
    if (panelOpen && group === tab) {
      setPanelOpen(false);
      setActiveTab('stitch');
      setSelectedTool('select');
      return;
    }
    const targetTab = lastTabByGroupRef.current[tab] ?? tab;
    setActiveTab(targetTab);
    setAdvancedCutOpen(false);
    setPanelOpen(true);
    setSelectedTool(targetTab === 'markup' ? 'pen' : 'select');
  };
  useEffect(() => {
    lastTabByGroupRef.current[toolGroup(activeTab)] = activeTab;
  }, [activeTab]);

  const closePanel = () => {
    setPanelOpen(false);
    setAdvancedCutOpen(false);
    // Leaving annotation mode must not keep the pen active.
    setActiveTab('stitch');
    setSelectedTool('select');
  };

  useEffect(() => {
    if (!panelOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePanel();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [panelOpen]);

  // --- Drawing History / Undo-Redo Stack ---
  const handleAddAnnotation = (anno: Annotation) => {
    const updated = [
      ...annotations,
      ...anchorAnnotation(
        anno,
        getStitchedLayout(images, overlaps, gap, direction).placements
      ),
    ];
    commitState(images, overlaps, updated);
  };

  const handleUndo = () => {
    pendingCropRef.current = null;
    pendingOverlapRef.current = null;
    imageChangeSequenceRef.current++;
    invalidateStitch();
    undo();
    setUncertainSeams([]);
  };

  const handleRedo = () => {
    pendingCropRef.current = null;
    pendingOverlapRef.current = null;
    imageChangeSequenceRef.current++;
    invalidateStitch();
    redo();
    setUncertainSeams([]);
  };

  const keyboardActions = useRef({ undo: handleUndo, redo: handleRedo });
  keyboardActions.current = { undo: handleUndo, redo: handleRedo };
  // Ctrl/Cmd+Z to undo; Ctrl/Cmd+Shift+Z or Ctrl+Y to redo.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest('input, textarea, select, [contenteditable="true"]')
      )
        return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey && historyIndex > 0) {
        event.preventDefault();
        keyboardActions.current.undo();
      } else if (
        ((key === 'z' && event.shiftKey) || key === 'y') &&
        historyIndex < history.length - 1
      ) {
        event.preventDefault();
        keyboardActions.current.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [history, historyIndex]);

  const handleClearAnnotations = () => {
    commitState(images, overlaps, []);
  };

  // --- Drag Adjustment Callbacks ---
  const handleAdjustOverlap = (idx: number, val: number) => {
    overlapEditSequenceRef.current++;
    setUncertainSeams((prev) => prev.filter((index) => index !== idx));
    setOverlaps((prev) => {
      const updated = [...prev];
      updated[idx] = val;
      return clampOverlapsToVisibleImages(images, updated, direction);
    });
  };

  const handleManualOverlapsChange = (newVals: number[]) => {
    overlapEditSequenceRef.current++;
    const safe = clampOverlapsToVisibleImages(images, newVals, direction);
    pendingOverlapRef.current = safe;
    setUncertainSeams((prev) =>
      prev.filter((idx) => overlaps[idx] === safe[idx])
    );
    setOverlaps(safe);
  };
  const handleManualOverlapCommit = () => {
    const accepted = pendingOverlapRef.current;
    if (!accepted) return;
    pendingOverlapRef.current = null;
    commitState(images, accepted, annotations);
  };

  const pendingCropRef = useRef<{
    images: StitchedImage[];
    overlaps: number[];
  } | null>(null);
  const handleAdjustCrop = (
    sliceIndex: number,
    field: 'cropTop' | 'cropBottom' | 'cropLeft' | 'cropRight',
    val: number
  ) => {
    imageChangeSequenceRef.current++;
    invalidateStitch();
    const baseline = pendingCropRef.current?.images ?? images;
    const next = baseline.map((img, idx) =>
      idx === sliceIndex
        ? applyManualCrop(img, field, clampCropValue(img, field, val))
        : img
    );
    const safeOverlaps = clampOverlapsToVisibleImages(
      next,
      pendingCropRef.current?.overlaps ?? overlaps,
      direction
    );
    pendingCropRef.current = { images: next, overlaps: safeOverlaps };
    setImages(next);
    setOverlaps(safeOverlaps);
    setUncertainSeams((prev) =>
      Array.from(
        new Set([
          ...prev,
          ...(sliceIndex > 0 ? [sliceIndex - 1] : []),
          ...(sliceIndex < next.length - 1 ? [sliceIndex] : []),
        ])
      ).sort((a, b) => a - b)
    );
  };

  const handleResetOneCrop = (index: number) => {
    pendingCropRef.current = null;
    imageChangeSequenceRef.current++;
    const next = images.map((img, i) =>
      i === index
        ? {
            ...restoreAlignmentCrops(img),
            cropTop: 0,
            cropBottom: 0,
            cropLeft: 0,
            cropRight: 0,
          }
        : img
    );
    commitState(
      next,
      clampOverlapsToVisibleImages(next, overlaps, direction),
      annotations
    );
    setUncertainSeams((prev) =>
      Array.from(
        new Set([
          ...prev,
          ...(index > 0 ? [index - 1] : []),
          ...(index < images.length - 1 ? [index] : []),
        ])
      ).sort((a, b) => a - b)
    );
  };

  // Drag End pushes state to History
  const handleDragEnd = () => {
    const snapshot = pendingCropRef.current;
    pendingCropRef.current = null;
    commitState(
      snapshot?.images ?? images,
      snapshot?.overlaps ?? overlaps,
      annotations
    );
  };

  // --- Image Slice Split Callback (Cut Line) ---
  const handleSplitImage = (
    sliceIndex: number,
    relativeCoord: number,
    scale: number,
    type: 'horizontal' | 'vertical'
  ) => {
    imageChangeSequenceRef.current++;
    pendingOverlapRef.current = null;
    invalidateStitch();
    const slice = images[sliceIndex];
    const minMargin = 20;

    let sliceA: StitchedImage;
    let sliceB: StitchedImage;

    if (type === 'horizontal') {
      const dyVisible = relativeCoord / scale;
      const splitPixel = Math.round(slice.cropTop + dyVisible);

      if (
        splitPixel <= slice.cropTop + minMargin ||
        splitPixel >= slice.height - slice.cropBottom - minMargin
      ) {
        alert('太靠近边缘了，无法切分！');
        return;
      }

      sliceA = {
        ...slice,
        id: crypto.randomUUID(),
        originalId: slice.originalId ?? slice.id,
        cropBottom: slice.height - splitPixel,
      };

      sliceB = {
        ...slice,
        id: crypto.randomUUID(),
        originalId: slice.originalId ?? slice.id,
        cropTop: splitPixel,
      };
    } else {
      const dxVisible = relativeCoord / scale;
      const splitPixel = Math.round(slice.cropLeft + dxVisible);

      if (
        splitPixel <= slice.cropLeft + minMargin ||
        splitPixel >= slice.width - slice.cropRight - minMargin
      ) {
        alert('太靠近边缘了，无法切分！');
        return;
      }

      sliceA = {
        ...slice,
        id: crypto.randomUUID(),
        originalId: slice.originalId ?? slice.id,
        cropRight: slice.width - splitPixel,
      };

      sliceB = {
        ...slice,
        id: crypto.randomUUID(),
        originalId: slice.originalId ?? slice.id,
        cropLeft: splitPixel,
      };
    }

    const updatedImages = [...images];
    updatedImages.splice(sliceIndex, 1, sliceA, sliceB);

    const updatedOverlaps = [...overlaps];
    updatedOverlaps.splice(sliceIndex, 0, 0); // Insert 0 overlap between the two splits

    commitState(updatedImages, updatedOverlaps, annotations);
    setUncertainSeams([]);
    setSelectedTool('select'); // Set tool back to select so they can drag to crop
  };

  // Reset cropping and collapse split slices without clearing annotations.
  const handleResetCropsAndSplits = () => {
    if (!images.length) return;
    imageChangeSequenceRef.current++;
    pendingOverlapRef.current = null;
    invalidateStitch();
    const resetImages = restoreOriginalImages(images);
    commitState(
      resetImages,
      Array(Math.max(0, resetImages.length - 1)).fill(0),
      annotations
    );
    setUncertainSeams([]);
  };

  // --- Export / Download Actions ---
  // --- Export / Download Actions ---
  const getFormattedDateTime = () => {
    const now = new Date();
    const YYYY = now.getFullYear();
    const MM = String(now.getMonth() + 1).padStart(2, '0');
    const DD = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    return `${YYYY}${MM}${DD}_${hh}${mm}${ss}`;
  };

  const triggerDownload = downloadBlob;

  const canvasToBlob = (
    canvas: HTMLCanvasElement,
    mime: string,
    quality?: number,
    signal?: AbortSignal
  ): Promise<Blob> =>
    new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('操作已取消', 'AbortError'));
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        canvas.toBlob(
          (blob) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (blob) resolve(blob);
            else reject(new Error('图片编码失败'));
          },
          mime,
          quality
        );
      } catch (error) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(error);
        }
      }
    });

  const runExport = async (
    task: (
      signal: AbortSignal,
      report: (progress: ExportProgress) => void
    ) => Promise<void>
  ) => {
    if (exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    const controller = new AbortController();
    exportControllerRef.current = controller;
    exportCancellableRef.current = true;
    setIsExporting(true);
    setExportProgress({ label: '正在准备导出…', cancellable: true });
    setCopyStatus('');
    setCopyStatusTone('info');
    setExportFailed(false);
    const report = (progress: ExportProgress) => {
      if (exportControllerRef.current !== controller || controller.signal.aborted)
        return;
      exportCancellableRef.current = progress.cancellable;
      setExportProgress(progress);
    };
    try {
      await task(controller.signal, report);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setExportFailed(false);
        showStatus('已取消导出，项目未改动。');
      } else {
        console.error('Export error', error);
        setExportFailureAction(
          error instanceof PdfExportError ? 'options' : 'resize'
        );
        setExportFailed(true);
        showStatus(
          error instanceof Error ? error.message : '导出失败，请重试',
          'error'
        );
      }
    } finally {
      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        exportCancellableRef.current = false;
        setExportProgress(null);
      }
      setIsExporting(false);
      exportInFlightRef.current = false;
    }
  };

  const handleDownloadImage = () => {
    if (!images.length) return;
    void runExport(async (signal, report) => {
      report({ label: '正在渲染最终画面…', cancellable: true });
      const canvas = await renderProject(project, undefined, {
        signal,
        onProgress: (done, total) =>
          report({
            label: `正在渲染画面 ${done}/${total}`,
            current: done,
            total,
            cancellable: true,
          }),
      });
      throwIfAborted(signal);
      const mime = exportConfig.format === 'png' ? 'image/png' : 'image/jpeg';
      report({ label: '正在编码图片…', cancellable: true });
      const blob = await canvasToBlob(
        canvas,
        mime,
        exportConfig.quality,
        signal
      );
      throwIfAborted(signal);
      report({
        label: '正在交给系统保存…',
        cancellable: false,
      });
      const result = await triggerDownload(
        blob,
        mime,
        `Picsew_${getFormattedDateTime()}.${exportConfig.format}`
      );
      showStatus(
        `${result} · ${canvas.width} × ${canvas.height} px · ${(blob.size / 1024 / 1024).toFixed(2)} MB`,
        'success'
      );
    });
  };

  const handleCopyImage = async () => {
    if (!images.length) return;
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      showStatus('当前浏览器不支持复制图片，请使用下载功能。', 'warning');
      return;
    }
    void runExport(async (signal, report) => {
      report({ label: '正在渲染复制图片…', cancellable: true });
      const canvas = await renderProject(project, undefined, { signal });
      throwIfAborted(signal);
      report({ label: '正在编码复制图片…', cancellable: true });
      const blob = await canvasToBlob(canvas, 'image/png', undefined, signal);
      throwIfAborted(signal);
      report({ label: '正在写入剪贴板…', cancellable: false });
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob }),
      ]);
      showStatus('已复制 PNG 图片，可直接粘贴。', 'success');
    });
  };

  const handleShareImage = () => {
    if (!images.length) return;
    if (!navigator.share || !navigator.canShare) {
      showStatus('当前浏览器不支持直接分享图片，请先下载。', 'warning');
      return;
    }
    void runExport(async (signal, report) => {
      report({ label: '正在渲染分享图片…', cancellable: true });
      const canvas = await renderProject(project, undefined, { signal });
      throwIfAborted(signal);
      report({ label: '正在编码分享图片…', cancellable: true });
      const blob = await canvasToBlob(canvas, 'image/png', undefined, signal);
      throwIfAborted(signal);
      const file = new File([blob], `Picsew_${getFormattedDateTime()}.png`, {
        type: 'image/png',
      });
      const shareData = { files: [file], title: 'Picsew 长截图' };
      if (!navigator.canShare(shareData)) {
        throw new Error('当前设备不支持分享此图片，请改用下载。');
      }
      report({ label: '正在打开系统分享…', cancellable: false });
      try {
        await navigator.share(shareData);
      } catch (error) {
        // Closing the OS share sheet is a normal operation, not an export error.
        if (error instanceof DOMException && error.name === 'AbortError') {
          showStatus('已取消分享，项目未改动。');
          return;
        }
        throw error;
      }
      showStatus('已交给系统分享。', 'success');
    });
  };

  const handleDownloadPDF = () => {
    if (!images.length) return;
    void runExport(async (signal, report) => {
      report({ label: '正在准备 PDF 画面…', cancellable: true });
      const canvas = await exportSource(project, {
        signal,
        onProgress: (done, total) =>
          report({
            label: `正在渲染画面 ${done}/${total}`,
            current: done,
            total,
            cancellable: true,
          }),
      });
      throwIfAborted(signal);
      const plan = planPdfExport(
        canvas.width,
        canvas.height,
        exportConfig.pdfPageMode,
        exportConfig.pdfPpi
      );
      const automaticPaging = plan.mode !== exportConfig.pdfPageMode;
      report({
        label: `正在准备 ${plan.count} 页 PDF…`,
        current: 0,
        total: plan.count,
        cancellable: true,
      });
      const { jsPDF } = await import('jspdf');
      throwIfAborted(signal);
      const pdf = new jsPDF({
        orientation: plan.widthPt > plan.heightPt ? 'landscape' : 'portrait',
        unit: 'pt',
        format: plan.mode === 'single' ? [plan.widthPt, plan.heightPt] : 'a4',
      });
      for (let i = 0; i < plan.count; i++) {
        throwIfAborted(signal);
        report({
          label: `正在编码第 ${i + 1}/${plan.count} 页…`,
          current: i,
          total: plan.count,
          cancellable: true,
        });
        const offsetY = i * plan.pageHeightPx;
        const height = Math.min(plan.pageHeightPx, canvas.height - offsetY);
        const pageCanvas = await canvas.tile(offsetY, height);
        throwIfAborted(signal);
        const jpeg = await canvasToBlob(
          pageCanvas,
          'image/jpeg',
          0.9,
          signal
        );
        throwIfAborted(signal);
        if (i > 0) pdf.addPage();
        pdf.addImage(
          new Uint8Array(await jpeg.arrayBuffer()),
          'JPEG',
          0,
          0,
          plan.widthPt,
          (height / canvas.width) * plan.widthPt
        );
        pageCanvas.width = pageCanvas.height = 0;
        report({
          label: `正在编码第 ${i + 1}/${plan.count} 页…`,
          current: i + 1,
          total: plan.count,
          cancellable: true,
        });
      }
      throwIfAborted(signal);
      report({ label: '正在生成 PDF 文件…', cancellable: true });
      const blob = pdf.output('blob');
      throwIfAborted(signal);
      report({ label: '正在交给系统保存…', cancellable: false });
      const result = await triggerDownload(
        blob,
        'application/pdf',
        `Picsew_${getFormattedDateTime()}.pdf`
      );
      showStatus(
        `${result} · ${plan.count} 页 · ${canvas.width} × ${canvas.height} px · ${(blob.size / 1024 / 1024).toFixed(2)} MB${automaticPaging ? ' · 已自动改为 A4 分页' : ''}`,
        'success'
      );
    });
  };

  const handleDownloadZip = () => {
    const sliceHeight = Math.floor(exportConfig.scale);
    if (!images.length || sliceHeight <= 0) return;
    void runExport(async (signal, report) => {
      report({ label: '正在准备分段画面…', cancellable: true });
      const canvas = await exportSource(project, {
        signal,
        onProgress: (done, total) =>
          report({
            label: `正在渲染画面 ${done}/${total}`,
            current: done,
            total,
            cancellable: true,
          }),
      });
      throwIfAborted(signal);
      const parts = Math.ceil(canvas.height / sliceHeight);
      if (parts > 160)
        throw new Error(`需要 ${parts} 段切片，请增大高度；最多支持 160 段。`);
      report({
        label: `正在编码 0/${parts} 段…`,
        current: 0,
        total: parts,
        cancellable: true,
      });
      const { default: JSZip } = await import('jszip');
      throwIfAborted(signal);
      const archive = new JSZip();
      const mime = exportConfig.format === 'png' ? 'image/png' : 'image/jpeg';
      for (let i = 0; i < parts; i++) {
        throwIfAborted(signal);
        report({
          label: `正在编码第 ${i + 1}/${parts} 段…`,
          current: i,
          total: parts,
          cancellable: true,
        });
        const height = Math.min(sliceHeight, canvas.height - i * sliceHeight);
        const tempCanvas = await canvas.tile(i * sliceHeight, height);
        throwIfAborted(signal);
        const blob = await canvasToBlob(
          tempCanvas,
          mime,
          exportConfig.quality,
          signal
        );
        throwIfAborted(signal);
        archive.file(
          `slice_${String(i + 1).padStart(3, '0')}.${exportConfig.format}`,
          blob
        );
        tempCanvas.width = tempCanvas.height = 0;
        report({
          label: `正在编码第 ${i + 1}/${parts} 段…`,
          current: i + 1,
          total: parts,
          cancellable: true,
        });
      }
      report({ label: '正在压缩 ZIP 文件…', cancellable: true });
      const blob = await archive.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 3 },
      });
      throwIfAborted(signal);
      report({ label: '正在交给系统保存…', cancellable: false });
      const result = await triggerDownload(
        blob,
        'application/zip',
        `Picsew_slices_${getFormattedDateTime()}.zip`
      );
      showStatus(
        `${result} · ${parts} 段 · ${canvas.width} × ${canvas.height} px · ${(blob.size / 1024 / 1024).toFixed(2)} MB`,
        'success'
      );
    });
  };

  const tryExample = async () => {
    if (images.length || isPreparingExample) return;
    setIsPreparingExample(true);
    try {
      const files = await createExampleFiles();
      setIsExample(true);
      setIncomingShare({ id: '', files, autoImport: true });
      setActiveTab('upload');
      setPanelOpen(true);
    } catch (error) {
      showStatus(
        error instanceof Error
          ? error.message
          : '示例生成失败，请添加自己的截图',
        'error'
      );
    } finally {
      setIsPreparingExample(false);
    }
  };
  const addOwnImages = () => {
    if (isExample) {
      imageChangeSequenceRef.current++;
      commitState([], [], []);
      setIsExample(false);
      setUncertainSeams([]);
      setFocusedSeam(null);
    }
    setActiveTab('upload');
    setPanelOpen(true);
    setSelectedTool('select');
  };
  const goToStep = (stage: 'upload' | 'review' | 'save') => {
    if (stage === 'upload') {
      addOwnImages();
      return;
    }
    if (!images.length) return;
    if (stage === 'review' && uncertainSeams.length) {
      inspectSeam(uncertainSeams[0]);
      return;
    }
    setActiveTab(stage === 'review' ? 'stitch' : 'export');
    setPanelOpen(true);
    setSelectedTool('select');
  };

  const tools = [
    { id: 'upload', label: '素材', ariaLabel: '素材管理', icon: Images },
    { id: 'stitch', label: '拼接', ariaLabel: '拼接与对齐', icon: WandSparkles },
    { id: 'cut', label: '裁剪', ariaLabel: '裁剪与标注', icon: PencilRuler },
    { id: 'mockup', label: '美化', ariaLabel: '外观与水印', icon: Sparkles },
    { id: 'export', label: '导出', ariaLabel: '保存与分享', icon: Download },
  ];
  const currentGroup = toolGroup(activeTab);
  const toolName =
    currentGroup === 'upload'
      ? '素材管理'
      : currentGroup === 'stitch'
        ? '拼接与对齐'
        : currentGroup === 'cut'
          ? '裁剪与标注'
          : currentGroup === 'mockup'
            ? '外观与水印'
            : '保存与分享';
  const subtabs =
    currentGroup === 'cut'
      ? [
          {
            id: 'cut',
            label: '裁剪',
            icon: PencilRuler,
            hint: '调整四边裁剪；需要时也可分割当前截图。',
          },
          {
            id: 'markup',
            label: '标注与打码',
            icon: Type,
            hint: '添加矩形、文字、马赛克或像素化打码。',
          },
        ]
      : currentGroup === 'mockup'
        ? [
            {
              id: 'mockup',
              label: '设备套壳',
              icon: Monitor,
              hint: '添加设备外框和背景，不改变原始截图。',
            },
            {
              id: 'statusbar',
              label: '状态栏',
              icon: Battery,
              hint: '补充手机状态栏，便于展示完整效果。',
            },
            {
              id: 'watermark',
              label: '文字水印',
              icon: Sparkles,
              hint: '添加文字水印，并自动限制在画面范围内。',
            },
          ]
        : [];
  const sourceOutputSize = images.length
    ? getStitchedLayout(images, overlaps, gap, direction)
    : { width: 0, height: 0 };
  const finalOutputSize = images.length
    ? projectOutputSize(project)
    : { width: 0, height: 0 };

  const cropMode = panelOpen && activeTab === 'cut' && !advancedCutOpen;
  const previewCanvas = (
    <PreviewCanvas
      images={images}
      direction={direction}
      gap={gap}
      overlaps={overlaps}
      statusBar={statusBar}
      mockup={mockup}
      watermark={watermark}
      annotations={annotations}
      onAddAnnotation={handleAddAnnotation}
      selectedAnnotationId={selectedAnnotationId}
      onSelectAnnotation={setSelectedAnnotationId}
      onUpdateAnnotation={(anno) =>
        setAnnotations(annotations.map((a) => (a.id === anno.id ? anno : a)))
      }
      selectedTool={selectedTool}
      activeTab={cropMode ? 'view' : panelOpen ? activeTab : 'view'}
      compact={panelOpen}
      focusSliceIndex={
        cropMode
          ? Math.max(
              0,
              images.findIndex((img) => img.id === cropSelectedId)
            )
          : undefined
      }
      focusedSeam={!cropMode ? focusedSeam : null}
      color={color}
      strokeWidth={strokeWidth}
      fontSize={fontSize}
      canvasRef={canvasRef}
      onAdjustOverlap={handleAdjustOverlap}
      onAdjustCrop={handleAdjustCrop}
      onSplitImage={handleSplitImage}
      onDragEnd={handleDragEnd}
      onUndo={handleUndo}
      canUndo={historyIndex > 0}
      onResetAll={handleResetAll}
    />
  );

  const notice = (() => {
    if (isExporting || isStitching) return null;
    if (exportFailed && copyStatus) {
      return (
        <div
          role="alert"
          className="workspace-notice workspace-notice-error"
          aria-label="保存失败"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{copyStatus}</p>
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {exportFailureAction === 'resize' && (
              <button
                type="button"
                className="workspace-notice-action"
                onClick={() => {
                  const layout = getStitchedLayout(
                    images,
                    overlaps,
                    gap,
                    direction
                  );
                  const currentWidth = exportConfig.width || layout.width;
                  const safeWidth = Math.min(
                    currentWidth,
                    maximumExportWidthForProject(project)
                  );
                  if (safeWidth < 1 || safeWidth >= currentWidth) {
                    setExportFailureAction('options');
                    setCopyStatus(
                      '当前尺寸无法通过限制，请在更多选项中选择分段导出或检查导出设置。'
                    );
                    return;
                  }
                  setExportConfig({
                    ...exportConfig,
                    width: safeWidth,
                  });
                  setActiveTab('export');
                  setPanelOpen(true);
                  setCopyStatus(
                    `已调整为 ${safeWidth} px 宽度，请再次点击快速保存。`
                  );
                  setExportFailed(false);
                }}
              >
                减小尺寸再保存
              </button>
            )}
            <button
              type="button"
              className="workspace-notice-action"
              onClick={() => goToStep('save')}
            >
              打开保存选项
            </button>
          </div>
        </div>
      );
    }
    if (shareAckRetry || (incomingShare && !incomingShare.autoImport)) {
      return (
        <aside
          className="workspace-notice workspace-notice-warning"
          aria-live="polite"
          aria-label={shareAckRetry ? '分享状态同步失败' : '分享文件待处理'}
        >
          {shareAckRetry && <p>分享图片已导入，但本机待处理状态尚未同步。</p>}
          {incomingShare && !incomingShare.autoImport && (
            <p>
              有 {incomingShare.files.length} 张分享文件尚未导入，仍保留在本机。
              可以重试，或忽略这些文件。
              {incomingShare.notice ? ` ${incomingShare.notice}` : ''}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {shareAckRetry && (
              <button
                type="button"
                className="workspace-notice-action"
                onClick={retryShareAcknowledgement}
              >
                重试同步
              </button>
            )}
            {incomingShare && !incomingShare.autoImport && (
              <>
                <button
                  type="button"
                  className="workspace-notice-action"
                  onClick={retryIncomingShare}
                >
                  重试失败文件
                </button>
                <button
                  type="button"
                  className="workspace-notice-action workspace-notice-action-quiet"
                  onClick={ignoreIncomingShare}
                >
                  忽略失败文件
                </button>
              </>
            )}
          </div>
        </aside>
      );
    }
    if (pendingNativeSave) {
      return (
        <aside
          className="workspace-notice workspace-notice-warning"
          aria-live="polite"
          aria-label="未完成的系统保存"
        >
          <p>
            检测到未完成的系统保存：{pendingNativeSave.name}
            。可放弃旧任务后重新导出。
          </p>
          <button
            type="button"
            className="workspace-notice-action mt-2"
            onClick={discardPendingNativeSave}
          >
            放弃未完成保存
          </button>
        </aside>
      );
    }
    if (draft.pending) {
      return (
        <div
          role="status"
          className="workspace-notice workspace-notice-info"
          aria-label="发现本机草稿"
        >
          <span>发现本机草稿 · {draft.pending.project.images.length} 张图片</span>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              className="workspace-notice-action workspace-notice-action-primary"
              onClick={draft.restore}
            >
              恢复草稿
            </button>
            <button
              className="workspace-notice-action"
              onClick={() =>
                void draft
                  .discard()
                  .catch(() =>
                    showStatus('无法清除草稿，请检查本地存储', 'error')
                  )
              }
            >
              新建并替换草稿
            </button>
          </div>
        </div>
      );
    }
    if (appUpdate.available) {
      return (
        <aside
          className="workspace-notice workspace-notice-info"
          aria-label="应用更新"
          aria-live="polite"
        >
          <p>
            {isExample
              ? '发现新版本。更新会重新打开应用，示例可以再次体验。'
              : images.length
                ? '发现新版本。更新前会保存本机草稿，重新打开后可恢复编辑。'
                : '发现新版本，更新后会重新打开应用。'}
            {appUpdate.error && (
              <span className="block font-semibold text-red-700">
                {appUpdate.error}
              </span>
            )}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              className="workspace-notice-action workspace-notice-action-primary"
              disabled={
                isStitching ||
                isExporting ||
                isPreparingExample ||
                isImporting
              }
              onClick={() => void appUpdate.update()}
            >
              更新并重新打开
            </button>
            <button
              type="button"
              className="workspace-notice-action"
              onClick={appUpdate.dismiss}
            >
              稍后
            </button>
          </div>
        </aside>
      );
    }
    if (images.length > 0 && uncertainSeams.length > 0 && !panelOpen) {
      return (
        <aside
          className="workspace-notice workspace-notice-warning"
          aria-live="polite"
          aria-label="拼接检查提示"
        >
          <p>
            有 {uncertainSeams.length}{' '}
            处连接需要看一眼。确认文字没有重复或缺失即可，无需先理解像素参数。
          </p>
          <button
            type="button"
            className="workspace-notice-action mt-2"
            onClick={() => inspectSeam(uncertainSeams[0])}
          >
            检查第一处
          </button>
        </aside>
      );
    }
    if (images.length > 0 && isExample) {
      return (
        <aside
          className="workspace-notice workspace-notice-info"
          aria-live="polite"
          aria-label="示例模式"
        >
          <p>
            你正在体验示例，原图和拼接结果都可以查看。准备好后，换成自己的截图。
          </p>
          <button
            type="button"
            className="workspace-notice-action mt-2"
            onClick={addOwnImages}
          >
            换成我的截图
          </button>
        </aside>
      );
    }
    if (copyStatus) {
      const StatusIcon =
        copyStatusTone === 'success'
          ? CheckCircle2
          : copyStatusTone === 'warning' || copyStatusTone === 'error'
            ? AlertTriangle
            : Info;
      return (
        <div
          role={copyStatusTone === 'error' ? 'alert' : 'status'}
          className={`workspace-notice workspace-notice-${copyStatusTone}`}
          aria-label={
            copyStatusTone === 'success'
              ? '操作成功'
              : copyStatusTone === 'warning'
                ? '操作提醒'
                : copyStatusTone === 'error'
                  ? '操作失败'
                  : '操作提示'
          }
        >
          <div className="flex items-start gap-2">
            <StatusIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{copyStatus}</p>
          </div>
        </div>
      );
    }
    return null;
  })();

  const processing = isStitching
    ? {
        label: stitchProgress?.total
          ? `正在分析接缝 ${stitchProgress.done}/${stitchProgress.total}`
          : '正在准备智能对齐…',
        current: stitchProgress?.done,
        total: stitchProgress?.total,
        cancellable: true,
        cancelLabel: '取消对齐',
      }
    : isExporting && exportProgress
      ? {
          label: exportProgress.label,
          current: exportProgress.current,
          total: exportProgress.total,
          cancellable: exportProgress.cancellable,
          cancelLabel: '取消导出',
        }
      : null;
  const processingPercent =
    processing?.current !== undefined && processing?.total
      ? Math.min(100, Math.max(0, (processing.current / processing.total) * 100))
      : undefined;

  return (
    <div
      className="workspace-app flex h-dvh w-screen flex-col overflow-hidden text-slate-800"
      inert={appUpdate.busy || showHelp}
    >
      <header className="workspace-header relative z-20 flex h-16 shrink-0 items-center justify-between gap-2 px-3 md:gap-3 md:px-7">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="workspace-brand flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-white md:h-10 md:w-10">
            <Smartphone className="h-5 w-5" />
          </div>
          <div className="hidden min-w-0 min-[380px]:block">
            <h1 className="m-0 whitespace-nowrap text-[14px] font-bold tracking-tight text-slate-900 sm:text-[16px]">
              <span className="sm:hidden">Picsew</span>
              <span className="hidden sm:inline">Picsew Web</span>
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            className="workspace-icon-button flex h-11 w-11 items-center justify-center rounded-xl"
            aria-expanded={showHelp}
            onClick={() => setShowHelp((value) => !value)}
            aria-label="使用帮助"
            title="使用帮助"
          >
            <CircleHelp className="h-5 w-5" />
          </button>
          {uncertainSeams.length > 0 && (
            <button
              type="button"
              onClick={() => inspectSeam(uncertainSeams[0])}
              className="workspace-icon-button flex h-11 w-11 items-center justify-center rounded-xl sm:w-auto sm:px-2.5"
              aria-label={`${uncertainSeams.length} 处连接待检查`}
              title="打开拼接面板，检查无法自动对齐的连接位置"
            >
              <AlertTriangle className="h-4 w-4" />
              <span className="hidden text-xs font-semibold sm:inline">
                {uncertainSeams.length} 处待检查
              </span>
            </button>
          )}
          {images.length > 0 && (
            <span className="workspace-count hidden items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold lg:flex">
              <Check className="h-3.5 w-3.5 text-emerald-600" />
              {images.length} 张图片
            </span>
          )}
          <button
            type="button"
            onClick={addOwnImages}
            aria-label="添加图片"
            title="添加图片"
            className="workspace-top-button flex h-11 w-11 items-center justify-center gap-1.5 rounded-xl sm:w-auto sm:px-3"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden text-sm font-medium sm:inline">添加图片</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadImage}
            aria-label="快速保存图片"
            title={`快速保存 ${exportConfig.format.toUpperCase()} · 最终宽度 ${finalOutputSize.width} px · 与导出面板使用同一设置`}
            disabled={
              !images.length || isExporting || isStitching || isPreparingExample
            }
            className="workspace-primary flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3 text-sm font-semibold text-white disabled:opacity-40 sm:px-3.5"
          >
            <Download className="h-4 w-4" />{' '}
            <span>{isExporting ? '保存中…' : '快速保存'}</span>
          </button>
        </div>
      </header>

      <QuickStart
        hasImages={images.length > 0}
        stage={
          !images.length || (panelOpen && activeTab === 'upload')
            ? 'upload'
            : panelOpen && activeTab === 'export'
              ? 'save'
              : 'review'
        }
        onStep={goToStep}
      />
      <div className="workspace-notice-region" aria-live="polite" aria-atomic="true">
        {notice}
      </div>
      {showHelp &&
        createPortal(
          <div
            className="help-backdrop fixed inset-0 z-[90] flex items-end justify-center bg-slate-900/35 p-3 sm:items-center sm:p-6"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setShowHelp(false);
            }}
          >
            <div
              ref={helpDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="help-title"
              className="help-dialog max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-[26px] bg-white p-5 text-sm text-slate-700 shadow-2xl sm:p-6"
            >
              <div className="mb-4 flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold tracking-[0.16em] text-blue-600">
                    三步完成
                  </p>
                  <h2
                    id="help-title"
                    className="mt-1 text-xl font-bold text-slate-900"
                  >
                    新手使用说明
                  </h2>
                </div>
                <button
                  ref={helpCloseRef}
                  type="button"
                  onClick={() => setShowHelp(false)}
                  className="workspace-icon-button flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                  aria-label="关闭使用说明"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-3 leading-6">
                <p>
                  <strong className="text-slate-900">1 添加：</strong>
                  按阅读顺序选截图，相邻截图保留一部分重复内容，系统才能自动找到连接位置。
                </p>
                <p>
                  <strong className="text-slate-900">2 检查：</strong>
                  看看文字有没有重复或缺失。需要时点“裁剪”去掉多余边缘；标注和打码也在里面。
                </p>
                <p>
                  <strong className="text-slate-900">3 保存：</strong>
                  直接点“快速保存”即可，它使用当前导出设置。PDF、压缩画质和分段保存在“更多保存选项”里。
                </p>
                <p className="rounded-2xl bg-blue-50 p-3 text-blue-900">
                  图片在本机处理。手机通常可在“文件 / 下载”找到成品，保存到相册的方式取决于系统。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="mt-5 min-h-11 w-full rounded-xl bg-blue-600 px-4 py-2 font-semibold text-white"
              >
                知道了
              </button>
            </div>
          </div>,
          document.body
        )}
      <main
        className={`workspace-main relative flex min-h-0 flex-1 flex-col ${panelOpen ? 'with-inspector' : ''}`}
      >
        {images.length === 0 ? (
          <section className="workspace-welcome mx-auto flex min-h-0 w-full max-w-[680px] flex-1 flex-col items-center justify-center px-5 pb-25 text-center">
            <div className="workspace-welcome-icon mb-5 flex h-17 w-17 items-center justify-center rounded-[24px]">
              <Images className="h-8 w-8 text-blue-600" />
            </div>
            <h2 className="mb-3 text-2xl font-bold tracking-tight text-slate-900 md:text-4xl">
              多张截图，一张长图
            </h2>
            <div className="workspace-import-card w-full max-w-[450px] rounded-[26px] p-4 text-left">
              {!panelOpen && (
                <ImageUploader
                  images={images}
                  onImagesChange={handleImagesChange}
                  onAutoStitchTrigger={handleAutoStitch}
                  incomingFiles={incomingShare?.files}
                  incomingAutoImport={incomingShare?.autoImport ?? true}
                  externalImporting={isImporting}
                  onIncomingImportResult={handleIncomingImportResult}
                  onImportingChange={setIsImporting}
                  onImportMessage={showImportMessage}
                />
              )}
            </div>
            {!panelOpen && (
              <div className="mt-4 flex items-center justify-center gap-3 text-xs">
                <button
                  type="button"
                  disabled={isPreparingExample}
                  className="rounded-xl border border-blue-200 bg-white px-4 py-2.5 font-semibold text-blue-700"
                  onClick={() => void tryExample()}
                >
                  {isPreparingExample ? '正在准备示例…' : '先用示例试试看'}
                </button>
                <button
                  type="button"
                  className="text-slate-600 underline"
                  onClick={() => setShowHelp((value) => !value)}
                >
                  第一次使用？看操作说明
                </button>
              </div>
            )}
          </section>
        ) : (
          <>
            <section
              className="workspace-canvas min-h-0 flex-1 px-2 pb-25 pt-2 md:px-6 md:pb-25"
              aria-label="始终可见的拼接画布"
            >
              {previewCanvas}
            </section>
          </>
        )}

        {processing && (
          <div
            className="workspace-processing absolute inset-0 z-60 flex items-center justify-center p-4"
            role="status"
            aria-live="polite"
            aria-label="正在处理"
          >
            <div className="workspace-processing-card w-full max-w-sm rounded-2xl border border-blue-100 bg-white/95 p-5 text-center shadow-xl">
              <RefreshCw className="mx-auto h-7 w-7 animate-spin text-blue-600" />
              <p className="mt-3 text-sm font-semibold text-slate-700">
                {processing.label}
              </p>
              <div
                className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"
                role="progressbar"
                aria-label="任务进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={processingPercent}
              >
                <div
                  className="h-full rounded-full bg-blue-600 transition-[width]"
                  style={{
                    width: processingPercent === undefined ? '35%' : `${processingPercent}%`,
                    animation:
                      processingPercent === undefined ? 'processing-pulse 1.2s ease-in-out infinite' : undefined,
                  }}
                />
              </div>
              <button
                type="button"
                className="workspace-notice-action mt-4 w-full"
                disabled={!processing.cancellable}
                onClick={() => {
                  if (isStitching) stitchControllerRef.current?.abort();
                  else if (exportCancellableRef.current)
                    exportControllerRef.current?.abort();
                }}
              >
                {processing.cancelLabel}
              </button>
            </div>
          </div>
        )}

        {panelOpen && (
          <>
            <aside
              className="workspace-sheet absolute z-40 flex flex-col overflow-hidden"
              aria-label={toolName}
            >
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200/60 px-5 py-4">
                <div>
                  <h2 className="text-[17px] font-bold text-slate-900">
                    {advancedCutOpen ? '高级图片分割' : toolName}
                  </h2>
                  {advancedCutOpen && (
                    <button
                      type="button"
                      onClick={() => setAdvancedCutOpen(false)}
                      className="mt-1 text-xs font-semibold text-blue-600"
                    >
                      ← 返回四边裁剪
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="关闭面板"
                  onClick={closePanel}
                  className="workspace-icon-button rounded-xl p-2"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {subtabs.length > 0 && (
                <div className="mx-4 mt-3 shrink-0">
                  <div className="workspace-subtabs flex gap-1 rounded-xl p-1">
                    {subtabs.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={activeTab === item.id}
                          onClick={() => {
                            setActiveTab(item.id);
                            setSelectedTool(
                              item.id === 'markup' ? 'pen' : 'select'
                            );
                          }}
                          className={
                            activeTab === item.id
                              ? 'workspace-subtab active'
                              : 'workspace-subtab'
                          }
                        >
                          <Icon className="h-4 w-4" />
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-hidden">
                {cropMode ? (
                  <div className="h-full overflow-y-auto">
                    <ImageCropEditor
                      images={images}
                      selectedId={cropSelectedId}
                      onSelect={setCropSelectedId}
                      onChange={handleAdjustCrop}
                      onCommit={handleDragEnd}
                      onReset={handleResetOneCrop}
                      onApplyAll={(index) => {
                        const source = images[index];
                        const next = images.map((img) => {
                          let result = { ...img };
                          for (const key of [
                            'cropTop',
                            'cropBottom',
                            'cropLeft',
                            'cropRight',
                          ] as const) {
                            const vertical =
                              key === 'cropTop' || key === 'cropBottom';
                            result = {
                              ...result,
                              [key]: clampCropValue(
                                result,
                                key,
                                source[key] *
                                  (vertical
                                    ? img.height / source.height
                                    : img.width / source.width)
                              ),
                            };
                          }
                          return result;
                        });
                        commitState(
                          next,
                          clampOverlapsToVisibleImages(
                            next,
                            overlaps,
                            direction
                          ),
                          annotations
                        );
                        setUncertainSeams(next.slice(1).map((_, i) => i));
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => setAdvancedCutOpen(true)}
                      className="mx-4 mb-5 w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-500 hover:bg-slate-50"
                    >
                      高级：分割当前截图
                    </button>
                  </div>
                ) : (
                  <ControlPanel
                    hideTabNavigation
                    activeTab={activeTab}
                    setActiveTab={setActiveTab}
                    direction={direction}
                    setDirection={handleDirectionChange}
                    gap={gap}
                    setGap={setGap}
                    overlaps={overlaps}
                    setOverlaps={handleManualOverlapsChange}
                    onOverlapCommit={handleManualOverlapCommit}
                    uncertainSeams={uncertainSeams}
                    focusedSeamIndex={focusedSeam?.index ?? null}
                    onInspectSeam={inspectSeam}
                    onRematchSeam={rematchSeam}
                    onAcceptSeam={(index) => {
                      const remaining = uncertainSeams.filter(
                        (i) => i !== index
                      );
                      setUncertainSeams(remaining);
                      if (remaining.length) inspectSeam(remaining[0]);
                      else showStatus('连接检查完成，现在可以快速保存。', 'success');
                    }}
                    onDetectBars={detectBars}
                    barSuggestion={barSuggestion}
                    onApplyBars={applyBars}
                    imageNames={images.map((img) => img.name)}
                    selectedTool={selectedTool}
                    setSelectedTool={setSelectedTool}
                    color={color}
                    setColor={setColor}
                    strokeWidth={strokeWidth}
                    setStrokeWidth={setStrokeWidth}
                    fontSize={fontSize}
                    setFontSize={setFontSize}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    onClearAnnotations={handleClearAnnotations}
                    selectedAnnotation={annotations.find(
                      (a) => a.id === selectedAnnotationId
                    )}
                    onEditAnnotation={(anno) =>
                      commitState(
                        images,
                        overlaps,
                        annotations.map((a) => (a.id === anno.id ? anno : a))
                      )
                    }
                    onDeleteAnnotation={() => {
                      commitState(
                        images,
                        overlaps,
                        annotations.filter((a) => a.id !== selectedAnnotationId)
                      );
                      setSelectedAnnotationId(null);
                    }}
                    canUndo={historyIndex > 0}
                    canRedo={historyIndex < history.length - 1}
                    statusBar={statusBar}
                    setStatusBar={setStatusBar}
                    mockup={mockup}
                    setMockup={setMockup}
                    watermark={watermark}
                    setWatermark={setWatermark}
                    exportConfig={exportConfig}
                    setExportConfig={setExportConfig}
                    onDownloadImage={handleDownloadImage}
                    onCopyImage={handleCopyImage}
                    onShareImage={handleShareImage}
                    onDownloadPDF={handleDownloadPDF}
                    onDownloadZip={handleDownloadZip}
                    sourceOutputSize={sourceOutputSize}
                    outputSize={finalOutputSize}
                    exportBusy={isExporting || isStitching}
                    hasImages={images.length > 0}
                    onResetCropsAndSplits={handleResetCropsAndSplits}
                    isMobile={isMobile}
                    images={images}
                    onImagesChange={handleImagesChange}
                    onAutoStitchTrigger={handleAutoStitch}
                    incomingFiles={incomingShare?.files}
                    incomingAutoImport={incomingShare?.autoImport ?? true}
                    externalImporting={isImporting}
                    onIncomingImportResult={handleIncomingImportResult}
                    onImportingChange={setIsImporting}
                    onImportMessage={showImportMessage}
                  />
                )}
              </div>
            </aside>
          </>
        )}

        <nav
          className="workspace-dock absolute bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-[22px] p-1.5"
          aria-label="主要工具"
        >
          {tools.map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => openTool(tool.id)}
                aria-pressed={panelOpen && currentGroup === tool.id}
                title={tool.ariaLabel}
                className={
                  panelOpen && currentGroup === tool.id
                    ? 'workspace-dock-item active'
                    : 'workspace-dock-item'
                }
              >
                <Icon className="h-[19px] w-[19px]" />
                <span>{tool.label}</span>
              </button>
            );
          })}
        </nav>
      </main>
      {appUpdate.busy &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/30 px-6"
            role="status"
            aria-live="polite"
          >
            <p className="rounded-2xl bg-white px-6 py-4 text-sm font-semibold text-slate-800 shadow-xl">
              正在准备更新，请稍候…
            </p>
          </div>,
          document.body
        )}
    </div>
  );
}

export default App;
