import { Check } from 'lucide-react';
type Stage = 'upload' | 'review' | 'save';
const steps: { id: Stage; label: string; short: string; hint: string }[] = [
  {
    id: 'upload',
    label: '添加截图',
    short: '添加',
    hint: '按阅读顺序选择截图，保留相邻截图的重复内容',
  },
  {
    id: 'review',
    label: '检查拼接',
    short: '检查',
    hint: '先看长图是否完整，需要时再裁剪或微调连接处',
  },
  {
    id: 'save',
    label: '快速保存',
    short: '保存',
    hint: '顶部快速保存使用当前设置；PDF 和分段在更多保存选项里',
  },
];
export function QuickStart({
  stage,
  hasImages,
  onStep,
}: {
  stage: Stage;
  hasImages: boolean;
  onStep: (stage: Stage) => void;
}) {
  const active = steps.findIndex((step) => step.id === stage);
  const activeStep = steps[active] ?? steps[0];
  return (
    <div className="quick-start-wrap">
      <nav aria-label="三步完成长图" className="quick-start">
        {steps.map((step, index) => (
          <button
            key={step.id}
            type="button"
            disabled={!hasImages && index > 0}
            aria-current={index === active ? 'step' : undefined}
            aria-label={step.label}
            aria-describedby="quick-start-hint"
            title={step.hint}
            onClick={() => onStep(step.id)}
            className={index === active ? 'quick-step active' : 'quick-step'}
          >
            <span className="quick-step-number">
              {index < active ? <Check className="h-3.5 w-3.5" /> : index + 1}
            </span>
            <span className="hidden sm:inline">{step.label}</span>
            <span className="sm:hidden">{step.short}</span>
          </button>
        ))}
      </nav>
      <p id="quick-start-hint" className="quick-start-hint">
        {activeStep.hint}
      </p>
    </div>
  );
}
