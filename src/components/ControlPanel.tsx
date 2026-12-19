import React from 'react';
import {
  Scissors,
  Type,
  Battery,
  ShieldAlert,
  Monitor,
  Download,
  Copy,
  Share2,
  FileText,
  Split,
  Undo,
  Redo,
  Trash2,
  Check,
  Layers,
  FolderOpen,
} from 'lucide-react';
import type {
  AnnotationType,
  StatusBarConfig,
  MockupConfig,
  WatermarkConfig,
  ExportConfig,
  StitchedImage,
} from '../types';
import { AnnotationInspector } from './AnnotationInspector';
import type { Annotation } from '../types';
import { SeamInspector } from './SeamInspector';
import { ImageUploader } from './ImageUploader';
import { clampOverlapsToVisibleImages } from '../utils/imageState';
import { planPdfExport } from '../utils/pdfExport';
import type { FileImportResult } from '../utils/importResult';

interface ControlPanelProps {
  onImportMessage?: (message: string) => void;
  incomingFiles?: File[];
  incomingAutoImport?: boolean;
  externalImporting?: boolean;
  onIncomingImportResult?: (result: FileImportResult) => void;
  onImportingChange?: (importing: boolean) => void;
  hideTabNavigation?: boolean;
  activeTab: string;
  setActiveTab: (tab: string) => void;

  // Stitching
  direction: 'vertical' | 'horizontal';
  setDirection: (dir: 'vertical' | 'horizontal') => void;
  gap: number;
  setGap: (gap: number) => void;
  overlaps: number[];
  setOverlaps: (overlaps: number[]) => void;
  onOverlapCommit?: () => void;
  uncertainSeams?: number[];
  focusedSeamIndex?: number | null;
  onDetectBars: () => void;
  barSuggestion: { top: number; bottom: number } | null;
  onApplyBars: () => void;
  onAcceptSeam: (index: number) => void;
  onRematchSeam?: (index: number) => void;
  onInspectSeam?: (index: number) => void;
  imageNames: string[];

  // Markup
  selectedTool: AnnotationType | 'select' | 'cut-horizontal' | 'cut-vertical';
  setSelectedTool: (tool: any) => void;
  color: string;
  setColor: (color: string) => void;
  strokeWidth: number;
  setStrokeWidth: (width: number) => void;
  fontSize: number;
  setFontSize: (size: number) => void;
  onUndo: () => void;
  onRedo: () => void;
  selectedAnnotation?: Annotation;
  onEditAnnotation: (anno: Annotation) => void;
  onDeleteAnnotation: () => void;
  onClearAnnotations: () => void;
  canUndo: boolean;
  canRedo: boolean;

  // Status Bar
  statusBar: StatusBarConfig;
  setStatusBar: (config: StatusBarConfig) => void;

  // Mockups
  mockup: MockupConfig;
  setMockup: (config: MockupConfig) => void;
  watermark: WatermarkConfig;
  setWatermark: (config: WatermarkConfig) => void;

  // Export
  exportConfig: ExportConfig;
  setExportConfig: (config: ExportConfig) => void;
  onDownloadImage: () => void;
  onCopyImage: () => void;
  onShareImage: () => void;
  onDownloadPDF: () => void;
  onDownloadZip: () => void;

  sourceOutputSize?: { width: number; height: number };
  outputSize?: { width: number; height: number };
  exportBusy?: boolean;
  hasImages: boolean;
  onResetCropsAndSplits?: () => void;

  // Mobile responsiveness addition
  isMobile?: boolean;
  images?: StitchedImage[];
  onImagesChange?: (
    imgs: StitchedImage[]
  ) => void | boolean | Promise<void | boolean>;
  onAutoStitchTrigger?: () => void;
}

export const ControlPanel: React.FC<ControlPanelProps> = ({
  hideTabNavigation = false,
  incomingFiles,
  incomingAutoImport = true,
  externalImporting = false,
  onIncomingImportResult,
  onImportingChange,
  onImportMessage,
  activeTab,
  setActiveTab,
  direction,
  setDirection,
  gap,
  setGap,
  overlaps,
  setOverlaps,
  onOverlapCommit,
  uncertainSeams = [],
  focusedSeamIndex = null,
  onInspectSeam,
  onRematchSeam,
  onAcceptSeam,
  onDetectBars,
  barSuggestion,
  onApplyBars,
  imageNames,
  selectedTool,
  setSelectedTool,
  color,
  setColor,
  strokeWidth,
  setStrokeWidth,
  fontSize,
  setFontSize,
  onUndo,
  onRedo,
  onClearAnnotations,
  selectedAnnotation,
  onEditAnnotation,
  onDeleteAnnotation,
  canUndo,
  canRedo,
  statusBar,
  setStatusBar,
  mockup,
  setMockup,
  watermark,
  setWatermark,
  exportConfig,
  setExportConfig,
  onDownloadImage,
  onCopyImage,
  onShareImage,
  onDownloadPDF,
  onDownloadZip,
  hasImages,
  sourceOutputSize,
  outputSize,
  exportBusy = false,
  onResetCropsAndSplits,
  isMobile = false,
  images,
  onImagesChange,
  onAutoStitchTrigger,
}) => {
  const tabs = [
    ...(isMobile ? [{ id: 'upload', label: '素材', icon: FolderOpen }] : []),
    { id: 'stitch', label: '拼接', icon: Layers },
    { id: 'cut', label: '裁剪', icon: Scissors },
    { id: 'markup', label: '标注', icon: Type },
    { id: 'statusbar', label: '状态栏', icon: Battery },
    { id: 'mockup', label: '套壳', icon: Monitor },
    { id: 'watermark', label: '水印', icon: Type },
    { id: 'export', label: '导出', icon: Download },
  ];

  const colors = [
    { value: '#ff3b30', name: '红色' },
    { value: '#34c759', name: '绿色' },
    { value: '#007aff', name: '蓝色' },
    { value: '#ffcc00', name: '黄色' },
    { value: '#af52de', name: '紫色' },
    { value: '#ffffff', name: '白色' },
    { value: '#000000', name: '黑色' },
  ];
  const selectedColorName =
    colors.find((item) => item.value === color)?.name ?? color;

  // A stable physical maximum is essential: max={value+200} makes a range
  // thumb chase its moving endpoint and prevents precise positioning.
  const maxOverlapFor = (index: number): number => {
    if (!images || images.length < index + 2)
      return Math.max(500, overlaps[index] || 0);
    return clampOverlapsToVisibleImages(
      images,
      Array(images.length - 1).fill(Number.MAX_SAFE_INTEGER),
      direction
    )[index];
  };
  const updateOverlap = (index: number, val: number) => {
    const updated = [...overlaps];
    updated[index] = val;
    setOverlaps(updated);
  };
  let pdfPlan: ReturnType<typeof planPdfExport> | null = null;
  let pdfPlanError = '';
  if (outputSize) {
    try {
      pdfPlan = planPdfExport(
        outputSize.width,
        outputSize.height,
        exportConfig.pdfPageMode,
        exportConfig.pdfPpi
      );
    } catch (error) {
      pdfPlanError = error instanceof Error ? error.message : 'PDF 设置无效';
    }
  }
  const zipParts =
    outputSize && exportConfig.scale > 0
      ? Math.ceil(outputSize.height / Math.floor(exportConfig.scale))
      : 0;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Navigation tabs: hidden in the streamlined workspace; dock controls them. */}
      {!hideTabNavigation && (
        <div
          role="tablist"
          aria-label="控制面板标签"
          className="flex border-b border-slate-200 p-1 bg-slate-50 shrink-0 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                aria-controls={`panel-${tab.id}`}
                id={`tab-${tab.id}`}
                onClick={() => {
                  setActiveTab(tab.id);
                  if (
                    tab.id !== 'cut' &&
                    (selectedTool === 'cut-horizontal' ||
                      selectedTool === 'cut-vertical')
                  ) {
                    setSelectedTool('select');
                  }
                  if (tab.id === 'markup' && selectedTool === 'select') {
                    setSelectedTool('pen');
                  }
                }}
                className={`flex-1 flex flex-col items-center justify-center py-2 px-1.5 min-w-[50px] text-[10px] font-semibold rounded-lg transition-all focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                  isActive
                    ? 'bg-primary-500/15 text-blue-600 border border-primary-500/30'
                    : 'text-slate-600 hover:text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5 mb-1" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Tab Panels */}
      <div
        role="tabpanel"
        id={`panel-${activeTab}`}
        aria-labelledby={hideTabNavigation ? undefined : `tab-${activeTab}`}
        aria-label={hideTabNavigation ? '当前工具设置' : undefined}
        className="flex-1 overflow-y-auto p-4 space-y-5"
      >
        {!hasImages && activeTab !== 'upload' && (
          <div className="flex flex-col items-center justify-center h-full text-center text-slate-500 text-xs py-10">
            <ShieldAlert className="w-8 h-8 text-slate-400 mb-2" />
            <p>
              {isMobile
                ? '请先切换到“素材”卡片上传截图'
                : '请先在素材页添加截图'}
            </p>
          </div>
        )}

        {/* 0. Upload Tab (Mobile Only) */}
        {activeTab === 'upload' && images && onImagesChange && (
          <div className="h-full flex flex-col min-h-0">
            <ImageUploader
              images={images}
              incomingFiles={incomingFiles}
              incomingAutoImport={incomingAutoImport}
              externalImporting={externalImporting}
              onIncomingImportResult={onIncomingImportResult}
              onImportingChange={onImportingChange}
              onImportMessage={onImportMessage}
              onImagesChange={onImagesChange}
              onAutoStitchTrigger={onAutoStitchTrigger || (() => {})}
            />
          </div>
        )}

        {hasImages && (
          <>
            {/* 1. Stitch Tab */}
            {activeTab === 'stitch' && (
              <div className="space-y-4">
                {/* Direction */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-600">
                    拼接方向
                  </label>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setDirection('vertical')}
                      aria-pressed={direction === 'vertical'}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                        direction === 'vertical'
                          ? 'bg-primary-600 text-white'
                          : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      垂直拼接
                    </button>
                    <button
                      onClick={() => setDirection('horizontal')}
                      aria-pressed={direction === 'horizontal'}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                        direction === 'horizontal'
                          ? 'bg-primary-600 text-white'
                          : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      水平拼接
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className="w-full rounded-lg border px-3 py-2 text-xs text-blue-700"
                  onClick={onDetectBars}
                >
                  识别重复顶栏 / 底栏
                </button>
                {barSuggestion && (
                  <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
                    {barSuggestion.top || barSuggestion.bottom ? (
                      <>
                        <p>
                          建议去除顶部 {(barSuggestion.top * 100).toFixed(1)}
                          %、底部 {(barSuggestion.bottom * 100).toFixed(1)}
                          %。请先确认这些区域没有正文。
                        </p>
                        <button
                          type="button"
                          onClick={onApplyBars}
                          className="mt-2 rounded-lg border px-3 py-2"
                        >
                          确认并应用到全部
                        </button>
                      </>
                    ) : (
                      <p>没有找到可靠的重复边栏，请使用逐图裁剪。</p>
                    )}
                  </div>
                )}
                {/* Gap */}
                <div className="space-y-2">
                  <div className="flex justify-between items-center text-xs font-bold text-slate-600">
                    <label htmlFor="stitch-gap" className="cursor-pointer">
                      接缝间距
                    </label>
                    <span className="text-blue-600 font-mono">{gap} px</span>
                  </div>
                  <input
                    id="stitch-gap"
                    type="range"
                    min="0"
                    max="60"
                    value={gap}
                    onChange={(e) => setGap(parseInt(e.target.value))}
                    className="w-full h-1.5 bg-slate-50 rounded-lg appearance-none cursor-pointer accent-primary-500"
                  />
                </div>

                {/* Auto Align Trigger */}
                {images && images.length > 1 && (
                  <div className="pt-2 pb-1">
                    <button
                      onClick={onAutoStitchTrigger}
                      className="w-full bg-linear-to-r from-primary-600 to-primary-400 hover:from-primary-700 hover:to-primary-500 text-white font-medium py-2 px-3 rounded-lg shadow-sm transition-all duration-200 text-xs flex items-center justify-center gap-1"
                    >
                      ✨ 重新智能对齐
                    </button>
                  </div>
                )}

                {/* Only surface seams where alignment confidence is insufficient. */}
                {uncertainSeams.length > 0 && (
                  <details className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <summary className="cursor-pointer font-semibold">
                      {uncertainSeams.length} 处匹配不确定 · 展开查看
                    </summary>
                    <p className="font-bold">
                      有 {uncertainSeams.length} 处接缝需要检查
                    </p>
                    <p className="mt-1 leading-5">
                      这些图片的内容相似或无法找到可靠的重叠位置。请检查对应连接点并手动微调，其他接缝无需操作。
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {uncertainSeams.map((idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => onInspectSeam?.(idx)}
                          className="rounded-lg border border-amber-300 bg-white px-2 py-1 font-semibold"
                        >
                          接缝 {idx + 1}
                        </button>
                      ))}
                    </div>
                  </details>
                )}

                {/* Manual overlaps */}
                {overlaps.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <label className="text-xs font-bold text-slate-600 block border-b border-slate-200 pb-1">
                      连接点精调
                    </label>
                    <div className="overlap-list space-y-3.5 max-h-[300px] overflow-y-auto pr-1">
                      {overlaps.map((val, idx) => (
                        <div
                          key={idx}
                          data-overlap-card={idx}
                          className={`space-y-2 rounded-xl border p-3 transition-colors ${
                            focusedSeamIndex === idx
                              ? 'border-blue-400 bg-blue-50 shadow-sm'
                              : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex justify-between items-center text-[11px]">
                            <label
                              htmlFor={`overlap-${idx}`}
                              className="text-slate-600 font-medium truncate max-w-[170px] cursor-pointer"
                            >
                              连接点 {idx + 1}: {imageNames[idx]}{' '}
                              {direction === 'vertical' ? '↓' : '→'}{' '}
                              {imageNames[idx + 1]}
                            </label>
                            <button
                              type="button"
                              onClick={() => onInspectSeam?.(idx)}
                              aria-label={`在画布定位接缝 ${idx + 1}`}
                              className="flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 font-semibold text-blue-700 hover:bg-blue-100"
                            >
                              {uncertainSeams.includes(idx) && (
                                <span className="text-amber-600">需检查 ·</span>
                              )}
                              定位 ↗ <span className="font-mono">{val} px</span>
                            </button>
                          </div>
                          {focusedSeamIndex === idx && images && (
                            <SeamInspector
                              images={images}
                              overlaps={overlaps}
                              direction={direction}
                              gap={gap}
                              index={idx}
                              max={maxOverlapFor(idx)}
                              onChange={(value) => updateOverlap(idx, value)}
                              onCommit={() => onOverlapCommit?.()}
                              onRematch={() => onRematchSeam?.(idx)}
                              onAccept={() => onAcceptSeam(idx)}
                            />
                          )}
                          <input
                            id={`overlap-${idx}`}
                            type="range"
                            min="0"
                            max={maxOverlapFor(idx)}
                            value={val}
                            onChange={(e) =>
                              updateOverlap(idx, parseInt(e.target.value))
                            }
                            onPointerUp={onOverlapCommit}
                            onPointerCancel={onOverlapCommit}
                            onKeyUp={onOverlapCommit}
                            onBlur={onOverlapCommit}
                            className="w-full h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 2. Cut Tab */}
            {activeTab === 'cut' && (
              <div className="space-y-4">
                <details
                  open
                  className="rounded-xl border border-slate-200 bg-slate-50 p-3"
                >
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600">
                    图片分割操作
                  </summary>
                  <div className="mt-3 space-y-4">
                    <div className="bg-primary-500/10 border border-primary-500/20 p-3 rounded-xl text-xs text-blue-600 space-y-2">
                      <p className="font-semibold">使用指南：</p>
                      <ol className="list-decimal list-inside text-slate-600 leading-relaxed space-y-1.5">
                        <li>
                          点击下方 <b>“放置水平/垂直分割线”</b>。
                        </li>
                        <li>
                          在图片需要切开的相对位置<b>点击一次</b>
                          ，画面将被切开。
                        </li>
                        <li>
                          结束分割线模式后，在图片边缘附近<b>按住左键拖拽</b>：
                          <ul className="list-disc list-inside pl-4 text-slate-500 mt-1">
                            <li>
                              <b>靠近上/下边缘拖拽</b>：进行上下裁剪
                            </li>
                            <li>
                              <b>靠近左/右边缘拖拽</b>：进行左右裁剪
                            </li>
                          </ul>
                        </li>
                      </ol>
                    </div>

                    {/* Split Action Select */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-600">
                        选择裁剪线工具
                      </label>
                      <div className="flex flex-col gap-2">
                        <button
                          onClick={() => setSelectedTool('cut-horizontal')}
                          aria-pressed={selectedTool === 'cut-horizontal'}
                          className={`w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 border transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                            selectedTool === 'cut-horizontal'
                              ? 'bg-red-600 border-red-500 text-white shadow-md'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Split className="w-3.5 h-3.5 rotate-90" />
                          水平分割
                        </button>

                        <button
                          onClick={() => setSelectedTool('cut-vertical')}
                          aria-pressed={selectedTool === 'cut-vertical'}
                          className={`w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 border transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                            selectedTool === 'cut-vertical'
                              ? 'bg-blue-600 border-blue-500 text-white shadow-md'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Split className="w-3.5 h-3.5" />
                          垂直分割
                        </button>

                        <button
                          onClick={() => setSelectedTool('select')}
                          aria-pressed={selectedTool === 'select'}
                          className={`w-full py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 border transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                            selectedTool === 'select'
                              ? 'bg-primary-600 border-primary-500 text-white shadow-md'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          结束分割，进入拖拽裁剪模式
                        </button>
                      </div>
                    </div>

                    {/* Reset button */}
                    {onResetCropsAndSplits && (
                      <button
                        onClick={() => {
                          if (window.confirm('确定要重置裁剪与分割吗？')) {
                            onResetCropsAndSplits();
                          }
                        }}
                        className="w-full flex items-center justify-center gap-1.5 py-2 bg-red-950/20 hover:bg-red-950/40 text-red-400 border border-red-900/30 text-xs font-semibold rounded-lg transition mt-4"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        重置所有裁剪与分割
                      </button>
                    )}
                  </div>
                </details>
              </div>
            )}

            {/* 3. Markup Tab */}
            {activeTab === 'markup' && (
              <div className="space-y-4">
                {selectedAnnotation && (
                  <AnnotationInspector
                    annotation={selectedAnnotation}
                    onChange={onEditAnnotation}
                    onDelete={onDeleteAnnotation}
                  />
                )}
                {/* Tools */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-600">
                    标注工具
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        'select',
                        'pen',
                        'arrow',
                        'rect',
                        'text',
                        'blur',
                      ] as const
                    ).map((t) => (
                      <button
                        key={t}
                        onClick={() => setSelectedTool(t)}
                        aria-pressed={selectedTool === t}
                        className={`py-2 px-1 rounded-lg text-xs font-semibold border capitalize transition focus-visible:ring-2 focus-visible:ring-primary-500 focus:outline-none ${
                          selectedTool === t
                            ? 'bg-primary-600 border-primary-500 text-white shadow-md'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {t === 'select'
                          ? '选择模式'
                          : t === 'pen'
                            ? '自由画笔'
                            : t === 'rect'
                              ? '矩形框'
                              : t === 'arrow'
                                ? '箭头'
                                : t === 'text'
                                  ? '添加文字'
                                  : '模糊马赛克'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Colors */}
                {selectedTool !== 'select' && selectedTool !== 'blur' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-bold text-slate-600 block">
                        边框/字体颜色
                      </label>
                      <span className="text-[11px] text-slate-500">
                        当前：{selectedColorName}
                      </span>
                    </div>
                    <div className="flex gap-2.5 flex-wrap">
                      {colors.map((item) => (
                        <button
                          key={item.value}
                          onClick={() => setColor(item.value)}
                          style={{ backgroundColor: item.value }}
                          aria-label={`选择颜色 ${item.name}（${item.value}）`}
                          title={`${item.name} ${item.value}`}
                          aria-pressed={color === item.value}
                          className={`touch-color w-6 h-6 rounded-full border flex items-center justify-center shadow-inner transition hover:scale-110 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:ring-offset-dark-900 focus:outline-none ${
                            color === item.value
                              ? 'border-primary-300 scale-105'
                              : 'border-slate-200'
                          }`}
                        >
                          {color === item.value && (
                            <Check
                              className={`w-3.5 h-3.5 ${item.value === '#ffffff' || item.value === '#ffcc00' ? 'text-black' : 'text-white'}`}
                            />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Size Controls */}
                {selectedTool !== 'select' &&
                  selectedTool !== 'cut-horizontal' &&
                  selectedTool !== 'cut-vertical' && (
                    <div className="space-y-3">
                      {selectedTool !== 'text' ? (
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs text-slate-600 font-semibold">
                            <label
                              htmlFor="stroke-width"
                              className="cursor-pointer"
                            >
                              线条粗细
                            </label>
                            <span>{strokeWidth} px</span>
                          </div>
                          <input
                            id="stroke-width"
                            type="range"
                            min="2"
                            max="20"
                            value={strokeWidth}
                            onChange={(e) =>
                              setStrokeWidth(parseInt(e.target.value))
                            }
                            className="w-full h-1 bg-slate-50 rounded accent-primary-500 cursor-pointer"
                          />
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-xs text-slate-600 font-semibold">
                            <label
                              htmlFor="font-size"
                              className="cursor-pointer"
                            >
                              字号大小
                            </label>
                            <span>{fontSize} px</span>
                          </div>
                          <input
                            id="font-size"
                            type="range"
                            min="12"
                            max="72"
                            value={fontSize}
                            onChange={(e) =>
                              setFontSize(parseInt(e.target.value))
                            }
                            className="w-full h-1 bg-slate-50 rounded accent-primary-500 cursor-pointer"
                          />
                        </div>
                      )}
                    </div>
                  )}

                {/* History Action Buttons */}
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="flex gap-2">
                    <button
                      onClick={onUndo}
                      disabled={!canUndo}
                      title={canUndo ? '撤销' : '没有可撤销的操作'}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 disabled:text-slate-400 disabled:hover:bg-slate-100 text-xs font-semibold rounded-lg border border-slate-200 transition"
                    >
                      <Undo className="w-3.5 h-3.5" />
                      撤销
                    </button>
                    <button
                      onClick={onRedo}
                      disabled={!canRedo}
                      title={canRedo ? '重做' : '没有可重做的操作'}
                      className="flex-1 flex items-center justify-center gap-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 disabled:text-slate-400 disabled:hover:bg-slate-100 text-xs font-semibold rounded-lg border border-slate-200 transition"
                    >
                      <Redo className="w-3.5 h-3.5" />
                      重做
                    </button>
                  </div>
                  <button
                    onClick={() => {
                      if (window.confirm('确定要清除所有标注吗？')) {
                        onClearAnnotations();
                      }
                    }}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-red-950/20 hover:bg-red-950/40 text-red-400 border border-red-900/30 text-xs font-semibold rounded-lg transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    清除所有标注
                  </button>
                </div>
              </div>
            )}

            {/* 4. Status Bar Tab */}
            {activeTab === 'statusbar' && (
              <div className="space-y-4">
                {/* Toggle Enable */}
                <div className="flex justify-between items-center bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                  <label
                    htmlFor="statusbar-toggle"
                    className="text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    叠加状态栏
                  </label>
                  <input
                    id="statusbar-toggle"
                    type="checkbox"
                    checked={statusBar.enabled}
                    onChange={(e) =>
                      setStatusBar({ ...statusBar, enabled: e.target.checked })
                    }
                    className="w-4 h-4 rounded text-primary-500 bg-slate-50 border-slate-200 focus:ring-primary-500 accent-primary-500 cursor-pointer"
                  />
                </div>

                {statusBar.enabled && (
                  <div className="space-y-4 animate-fade-in">
                    {/* Time Input */}
                    <div className="space-y-1.5">
                      <label
                        htmlFor="statusbar-time"
                        className="text-xs font-bold text-slate-600 cursor-pointer"
                      >
                        时间文本
                      </label>
                      <input
                        id="statusbar-time"
                        type="text"
                        maxLength={10}
                        value={statusBar.time}
                        onChange={(e) =>
                          setStatusBar({ ...statusBar, time: e.target.value })
                        }
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg py-1.5 px-3 text-xs text-slate-700 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-hidden font-mono"
                        placeholder="9:41"
                      />
                    </div>

                    {/* Battery Slider */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-600 font-bold">
                        <label
                          htmlFor="statusbar-battery"
                          className="cursor-pointer"
                        >
                          电量比例
                        </label>
                        <span className="text-blue-600 font-mono">
                          {statusBar.battery}%
                        </span>
                      </div>
                      <input
                        id="statusbar-battery"
                        type="range"
                        min="0"
                        max="100"
                        value={statusBar.battery}
                        onChange={(e) =>
                          setStatusBar({
                            ...statusBar,
                            battery: parseInt(e.target.value),
                          })
                        }
                        className="w-full h-1 bg-slate-50 rounded accent-primary-500 cursor-pointer"
                      />
                    </div>

                    {/* Signal Network */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-600">
                        网络连接
                      </label>
                      <div className="flex gap-2">
                        {(['wifi', 'cellular', 'none'] as const).map((net) => (
                          <button
                            key={net}
                            onClick={() =>
                              setStatusBar({ ...statusBar, wifi: net })
                            }
                            className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                              statusBar.wifi === net
                                ? 'bg-primary-600 text-white'
                                : 'bg-slate-50 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {net === 'wifi'
                              ? 'Wi-Fi'
                              : net === 'cellular'
                                ? '蜂窝网'
                                : '无'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Status bar text style */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-600">
                        图标与文字颜色
                      </label>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            setStatusBar({ ...statusBar, style: 'light' })
                          }
                          className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                            statusBar.style === 'light'
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200'
                          }`}
                        >
                          白色 (深背景用)
                        </button>
                        <button
                          onClick={() =>
                            setStatusBar({ ...statusBar, style: 'dark' })
                          }
                          className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition ${
                            statusBar.style === 'dark'
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200'
                          }`}
                        >
                          黑色 (浅背景用)
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 5. Mockups Tab */}
            {activeTab === 'mockup' && (
              <div className="space-y-4">
                {/* Select Device */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">
                    套壳机型
                  </label>
                  <select
                    value={mockup.device}
                    onChange={(e) =>
                      setMockup({ ...mockup, device: e.target.value as any })
                    }
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg py-1.5 px-3 text-xs text-slate-700 focus:border-primary-500 outline-hidden"
                  >
                    <option value="none">无套壳</option>
                    <option value="iphone16pro">iPhone 16 Pro</option>
                    <option value="android">Android（居中镜头）</option>
                    <option value="iphone15">iPhone 15 Pro (灵动岛)</option>
                    <option value="iphone14">iPhone 14 (刘海屏)</option>
                    <option value="ipad">iPad Pro (平板边框)</option>
                  </select>
                </div>

                {mockup.device !== 'none' && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <label>
                      旋转
                      <select
                        aria-label="设备内容旋转"
                        value={mockup.rotation || 0}
                        onChange={(e) =>
                          setMockup({
                            ...mockup,
                            rotation: Number(e.target.value) as
                              | 0
                              | 90
                              | 180
                              | 270,
                          })
                        }
                        className="w-full"
                      >
                        {[0, 90, 180, 270].map((n) => (
                          <option key={n} value={n}>
                            {n}°
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      外框颜色
                      <input
                        type="color"
                        aria-label="外框颜色"
                        value={mockup.frameColor || '#1c1d22'}
                        onChange={(e) =>
                          setMockup({ ...mockup, frameColor: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      边框宽度
                      <input
                        aria-label="设备边框宽度"
                        type="number"
                        min={0}
                        max={80}
                        value={mockup.borderWidth ?? 18}
                        onChange={(e) =>
                          setMockup({
                            ...mockup,
                            borderWidth: Math.max(
                              0,
                              Math.min(80, Number(e.target.value))
                            ),
                          })
                        }
                        className="w-full"
                      />
                    </label>
                  </div>
                )}
                {mockup.device !== 'none' && (
                  <div className="space-y-4 animate-fade-in">
                    {/* Extend Bottom Mode */}
                    <div className="space-y-2">
                      <label className="text-xs font-bold text-slate-600">
                        套壳布局模式
                      </label>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            setMockup({ ...mockup, extendBottom: true })
                          }
                          className={`flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold leading-4 transition ${
                            mockup.extendBottom
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          无限延伸 ( scrolling 长图适用 )
                        </button>
                        <button
                          onClick={() =>
                            setMockup({ ...mockup, extendBottom: false })
                          }
                          className={`flex-1 py-2 px-2.5 rounded-lg text-xs font-semibold leading-4 transition ${
                            !mockup.extendBottom
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          标准裁剪 ( 裁至标准手机比例 )
                        </button>
                      </div>
                    </div>

                    {/* Background Type */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-600">
                        套壳背景样式
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        {(['gradient', 'solid', 'blur'] as const).map((bg) => (
                          <button
                            key={bg}
                            onClick={() =>
                              setMockup({ ...mockup, bgColorType: bg })
                            }
                            className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                              mockup.bgColorType === bg
                                ? 'bg-primary-600 text-white'
                                : 'bg-slate-50 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {bg === 'gradient'
                              ? '多彩渐变'
                              : bg === 'solid'
                                ? '纯色'
                                : '截图毛玻璃'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Background settings based on type */}
                    {mockup.bgColorType === 'solid' && (
                      <div className="space-y-1.5 bg-slate-50 p-2 rounded-lg border border-slate-200">
                        <label
                          htmlFor="mockup-bg-solid"
                          className="text-[11px] text-slate-600 font-semibold block cursor-pointer"
                        >
                          选择背景纯色
                        </label>
                        <input
                          id="mockup-bg-solid"
                          type="color"
                          value={mockup.bgSolid}
                          onChange={(e) =>
                            setMockup({ ...mockup, bgSolid: e.target.value })
                          }
                          className="w-full h-8 bg-transparent border-0 rounded cursor-pointer mt-1"
                        />
                      </div>
                    )}

                    {mockup.bgColorType === 'gradient' && (
                      <div className="grid grid-cols-2 gap-2 bg-slate-50 p-2 rounded-lg border border-slate-200">
                        <div>
                          <label
                            htmlFor="mockup-bg-grad-start"
                            className="text-[11px] text-slate-600 font-semibold cursor-pointer"
                          >
                            渐变起点
                          </label>
                          <input
                            id="mockup-bg-grad-start"
                            type="color"
                            value={mockup.bgGradientStart}
                            onChange={(e) =>
                              setMockup({
                                ...mockup,
                                bgGradientStart: e.target.value,
                              })
                            }
                            className="w-full h-8 bg-transparent border-0 rounded cursor-pointer mt-1"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="mockup-bg-grad-end"
                            className="text-[11px] text-slate-600 font-semibold cursor-pointer"
                          >
                            渐变终点
                          </label>
                          <input
                            id="mockup-bg-grad-end"
                            type="color"
                            value={mockup.bgGradientEnd}
                            onChange={(e) =>
                              setMockup({
                                ...mockup,
                                bgGradientEnd: e.target.value,
                              })
                            }
                            className="w-full h-8 bg-transparent border-0 rounded cursor-pointer mt-1"
                          />
                        </div>
                      </div>
                    )}

                    {/* Padding slider */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-600 font-bold">
                        <label
                          htmlFor="mockup-padding"
                          className="cursor-pointer"
                        >
                          设备边距
                        </label>
                        <span className="text-blue-600 font-mono">
                          {mockup.padding} px
                        </span>
                      </div>
                      <input
                        id="mockup-padding"
                        type="range"
                        min="0"
                        max="120"
                        value={mockup.padding}
                        onChange={(e) =>
                          setMockup({
                            ...mockup,
                            padding: parseInt(e.target.value),
                          })
                        }
                        className="w-full h-1 bg-slate-50 rounded accent-primary-500 cursor-pointer"
                      />
                    </div>

                    {/* Shadow toggle */}
                    <div className="flex justify-between items-center bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                      <label
                        htmlFor="mockup-shadow"
                        className="text-xs font-bold text-slate-700 cursor-pointer"
                      >
                        立体设备阴影
                      </label>
                      <input
                        id="mockup-shadow"
                        type="checkbox"
                        checked={mockup.shadow}
                        onChange={(e) =>
                          setMockup({ ...mockup, shadow: e.target.checked })
                        }
                        className="w-4 h-4 rounded accent-primary-500 cursor-pointer"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Watermark: advanced option inside the Beautify group. */}
            {activeTab === 'watermark' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <label
                    htmlFor="watermark-enabled"
                    className="text-sm font-semibold text-slate-700"
                  >
                    添加文字水印
                  </label>
                  <input
                    id="watermark-enabled"
                    type="checkbox"
                    checked={watermark.enabled}
                    onChange={(e) =>
                      setWatermark({ ...watermark, enabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-primary-500"
                  />
                </div>
                {watermark.enabled && (
                  <>
                    <div className="space-y-2">
                      <label
                        htmlFor="watermark-text"
                        className="text-xs font-semibold text-slate-600"
                      >
                        水印内容
                      </label>
                      <input
                        id="watermark-text"
                        value={watermark.text}
                        maxLength={100}
                        onChange={(e) =>
                          setWatermark({ ...watermark, text: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-primary-500"
                        placeholder="输入自己的水印文字"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-semibold text-slate-600">
                        <label htmlFor="watermark-opacity">透明度</label>
                        <span>{Math.round(watermark.opacity * 100)}%</span>
                      </div>
                      <input
                        id="watermark-opacity"
                        type="range"
                        min="0.05"
                        max="0.8"
                        step="0.05"
                        value={watermark.opacity}
                        onChange={(e) =>
                          setWatermark({
                            ...watermark,
                            opacity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-primary-500"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-semibold text-slate-600">
                        <label htmlFor="watermark-size">文字大小</label>
                        <span>{watermark.size} px</span>
                      </div>
                      <input
                        id="watermark-size"
                        type="range"
                        min="12"
                        max="100"
                        step="2"
                        value={watermark.size}
                        onChange={(e) =>
                          setWatermark({
                            ...watermark,
                            size: Number(e.target.value),
                          })
                        }
                        className="w-full accent-primary-500"
                      />
                    </div>
                    <div className="space-y-2">
                      <div className="flex justify-between text-xs font-semibold text-slate-600">
                        <label htmlFor="watermark-angle">倾斜角度</label>
                        <span>{watermark.angle}°</span>
                      </div>
                      <input
                        id="watermark-angle"
                        type="range"
                        min="-60"
                        max="60"
                        step="5"
                        value={watermark.angle}
                        onChange={(e) =>
                          setWatermark({
                            ...watermark,
                            angle: Number(e.target.value),
                          })
                        }
                        className="w-full accent-primary-500"
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <label
                        htmlFor="watermark-repeat"
                        className="text-xs font-semibold text-slate-700"
                      >
                        重复铺满画面
                      </label>
                      <input
                        id="watermark-repeat"
                        type="checkbox"
                        checked={watermark.repeat}
                        onChange={(e) =>
                          setWatermark({
                            ...watermark,
                            repeat: e.target.checked,
                          })
                        }
                        className="h-4 w-4 accent-primary-500"
                      />
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <label
                        htmlFor="watermark-color"
                        className="text-xs font-semibold text-slate-700"
                      >
                        文字颜色
                      </label>
                      <input
                        id="watermark-color"
                        type="color"
                        value={watermark.color}
                        onChange={(e) =>
                          setWatermark({ ...watermark, color: e.target.value })
                        }
                        className="h-8 w-12 cursor-pointer rounded-lg border border-slate-200"
                      />
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 6. Export Tab */}
            {activeTab === 'export' && (
              <div className="space-y-4">
                <div
                  className="rounded-xl bg-blue-50 p-3 text-xs text-blue-900"
                  aria-label="导出规格"
                >
                  <p>
                    原始内容：{sourceOutputSize?.width} × {sourceOutputSize?.height} px
                  </p>
                  <p className="mt-1 font-semibold">
                    最终输出：{outputSize?.width} × {outputSize?.height} px
                  </p>
                  <p className="mt-1">
                    {exportConfig.format.toUpperCase()} ·{' '}
                    {exportConfig.width
                      ? `输出宽度 ${exportConfig.width} px`
                      : '保留原始宽度'}
                    {mockup.device !== 'none' ? ' · 包含设备外框' : ''}
                  </p>
                  <p className="mt-1 text-blue-700">
                    顶部“快速保存”和下方“导出并下载”使用同一格式、宽度、套壳和水印设置。
                  </p>
                  <p className="mt-1 text-blue-700">
                    PNG 为无损；JPEG 体积取决于画面和画质。文件大小在编码后显示。
                  </p>
                </div>
                {/* Format selection */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-600">
                    导出格式
                  </label>
                  <div className="flex gap-2">
                    {(['png', 'jpeg'] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        aria-pressed={exportConfig.format === fmt}
                        onClick={() =>
                          setExportConfig({ ...exportConfig, format: fmt })
                        }
                        className={`flex-1 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                          exportConfig.format === fmt
                            ? 'bg-primary-600 text-white'
                            : 'bg-slate-50 text-slate-600 border border-slate-200'
                        }`}
                      >
                        {fmt === 'png' ? 'PNG · 清晰推荐' : 'JPEG · 文件较小'}
                      </button>
                    ))}
                  </div>
                </div>

                <details
                  className="rounded-xl border border-slate-200 bg-white p-3"
                  data-save-options
                >
                  <summary className="cursor-pointer text-xs font-semibold text-slate-600">
                    更多保存选项（画质、PDF、分段）
                  </summary>
                  <div className="mt-3 space-y-4">
                    <label className="block text-xs font-semibold">
                      拼接内容宽度（0 保留原尺寸）
                      <input
                        type="number"
                        aria-label="导出宽度"
                        min={0}
                        max={sourceOutputSize?.width ?? 30000}
                        value={exportConfig.width || 0}
                        onChange={(e) =>
                          setExportConfig({
                            ...exportConfig,
                            width: Math.max(
                              0,
                              Math.min(
                                sourceOutputSize?.width ?? 30000,
                                Number(e.target.value)
                              )
                            ),
                          })
                        }
                        className="mt-2 w-full"
                      />
                    </label>
                    {/* Quality control for JPEG */}
                    {exportConfig.format === 'jpeg' && (
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-xs text-slate-600 font-bold">
                          <label
                            htmlFor="export-quality"
                            className="cursor-pointer"
                          >
                            JPEG 压缩质量
                          </label>
                          <span className="text-blue-600 font-mono">
                            {Math.round(exportConfig.quality * 100)}%
                          </span>
                        </div>
                        <input
                          id="export-quality"
                          type="range"
                          min="0.4"
                          max="1.0"
                          step="0.05"
                          value={exportConfig.quality}
                          onChange={(e) =>
                            setExportConfig({
                              ...exportConfig,
                              quality: parseFloat(e.target.value),
                            })
                          }
                          className="w-full h-1 bg-slate-50 rounded accent-primary-500 cursor-pointer"
                        />
                      </div>
                    )}

                    {/* Slicing options */}
                    <div className="space-y-2 border-t border-slate-200 pt-3">
                      <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                        <Split className="w-3.5 h-3.5 text-blue-600" />
                        长图分割切片 (Slicing)
                      </label>
                      <div className="space-y-1.5 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                        <div className="flex justify-between text-[11px] text-slate-600">
                          <label
                            htmlFor="export-scale"
                            className="cursor-pointer"
                          >
                            等高切片（0 表示关闭）
                          </label>
                          <span className="text-blue-600 font-mono">
                            {exportConfig.scale === 0
                              ? '不切'
                              : `${exportConfig.scale} px`}
                          </span>
                        </div>
                        <input
                          id="export-scale"
                          type="number"
                          value={exportConfig.scale}
                          onChange={(e) =>
                            setExportConfig({
                              ...exportConfig,
                              scale: Math.max(0, parseInt(e.target.value) || 0),
                            })
                          }
                          className="w-full bg-slate-50 border border-slate-200 rounded-md py-1.5 px-2.5 text-xs text-slate-700 mt-1 focus:border-primary-500 outline-hidden font-mono"
                          placeholder="例如 1200"
                        />
                      </div>
                    </div>

                    {/* PDF settings */}
                    <div className="space-y-2 border-t border-slate-200 pt-3">
                      <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-blue-600" />
                        PDF 文档设置
                      </label>
                      <label className="block text-xs">
                        单页 PDF PPI（0 按 A4 宽度）
                        <input
                          type="number"
                          aria-label="PDF PPI"
                          min={0}
                          max={600}
                          value={exportConfig.pdfPpi || 0}
                          onChange={(e) =>
                            setExportConfig({
                              ...exportConfig,
                              pdfPpi: Math.max(
                                0,
                                Math.min(600, Number(e.target.value))
                              ),
                            })
                          }
                          className="mt-1 w-full"
                        />
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          aria-pressed={exportConfig.pdfPageMode === 'single'}
                          onClick={() =>
                            setExportConfig({
                              ...exportConfig,
                              pdfPageMode: 'single',
                            })
                          }
                          className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold leading-4 transition ${
                            exportConfig.pdfPageMode === 'single'
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200'
                          }`}
                        >
                          单页长图 PDF
                        </button>
                        <button
                          type="button"
                          aria-pressed={exportConfig.pdfPageMode === 'multi'}
                          onClick={() =>
                            setExportConfig({
                              ...exportConfig,
                              pdfPageMode: 'multi',
                            })
                          }
                          className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold leading-4 transition ${
                            exportConfig.pdfPageMode === 'multi'
                              ? 'bg-primary-600 text-white'
                              : 'bg-slate-50 text-slate-600 border border-slate-200'
                          }`}
                        >
                          自动分页 (A4 比例)
                        </button>
                      </div>
                    </div>

                      <p className="text-[11px] leading-5 text-slate-500">
                        {pdfPlan
                          ? `预计 ${pdfPlan.count} 页${pdfPlan.mode !== exportConfig.pdfPageMode ? '（单页过长，将自动按 A4 分页）' : ''}`
                          : pdfPlanError}
                      </p>
                      <button
                        type="button"
                        onClick={onDownloadPDF}
                        disabled={exportBusy || !pdfPlan}
                        className="w-full flex items-center justify-center gap-2 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium py-2 px-4 rounded-xl border border-slate-200 transition duration-200 text-sm disabled:opacity-40"
                      >
                        <FileText className="w-4 h-4 text-orange-400" />
                        导出 PDF 电子书
                      </button>

                    {exportConfig.scale > 0 && (
                      <>
                        <p className="text-[11px] leading-5 text-slate-500">
                          {zipParts > 160
                            ? `预计 ${zipParts} 段，超过 160 段上限，请增大切片高度。`
                            : `预计 ${zipParts} 段，打包为一个 ZIP 文件。`}
                        </p>
                        <button
                          type="button"
                          onClick={onDownloadZip}
                          disabled={exportBusy || zipParts > 160}
                          className="w-full flex items-center justify-center gap-2 bg-slate-50 hover:bg-slate-100 text-slate-700 font-medium py-2 px-4 rounded-xl border border-slate-200 transition duration-200 text-sm disabled:opacity-40"
                        >
                          <Split className="w-4 h-4 text-green-400" />
                          打包下载分段切片 (.zip)
                        </button>
                      </>
                    )}
                  </div>
                </details>
                {/* Main downloads */}
                <div className="space-y-2.5 pt-4 border-t border-slate-200">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={onDownloadImage}
                      disabled={exportBusy}
                      className="flex-1 flex items-center justify-center gap-2 bg-linear-to-r from-primary-600 to-primary-500 hover:from-primary-700 hover:to-primary-600 text-white font-medium py-2 px-4 rounded-xl shadow-lg transition duration-200 text-sm disabled:opacity-40"
                    >
                      <Download className="w-4 h-4" />
                      导出并下载
                    </button>
                    <button
                      type="button"
                      onClick={onCopyImage}
                      disabled={exportBusy}
                      aria-label="复制 PNG 图片"
                      title="复制 PNG 图片"
                      className="px-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors disabled:opacity-40"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={onShareImage}
                      disabled={exportBusy}
                      aria-label="系统分享 PNG 图片"
                      title="通过系统分享"
                      className="px-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 transition-colors disabled:opacity-40"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
