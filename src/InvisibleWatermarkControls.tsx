import { FlaskConical } from 'lucide-react';
import { reductionModes } from './watermarkReduction.ts';
import type { ReductionMode } from './watermarkReduction.ts';

export function InvisibleWatermarkControls({ mode, setMode, disabled, running, progress, hasSelection, hasPreview, onPreview, onCancel }: {
  mode: ReductionMode; setMode: (mode: ReductionMode) => void; disabled: boolean; running: boolean; progress: number;
  hasSelection: boolean; hasPreview: boolean; onPreview: () => void; onCancel: () => void;
}) {
  return <section className="retouch-experiment" aria-label="Invisible watermark experiment">
    <span className="retouch-experiment-badge"><FlaskConical size={14}/> EXPERIMENTAL</span>
    <h3>Invisible watermark reduction</h3>
    <p className="retouch-small">Try disrupting hidden pixel signals. This changes the whole photo; it is separate from metadata removal.</p>
    <fieldset disabled={disabled || hasPreview} className="retouch-presets"><legend>Processing method</legend>{reductionModes.map(item => <label key={item.id}><input type="radio" name="watermark-reduction" value={item.id} checked={mode === item.id} onChange={() => setMode(item.id)}/><span><strong>{item.label}</strong><small>{item.detail}</small></span></label>)}</fieldset>
    {running ? <div className="retouch-progress" role="status"><progress aria-label="Experimental processing progress" max={1} value={progress}/><strong>Rebuilding pixels… {Math.round(progress * 100)}%</strong><button className="secondary-button" onClick={onCancel}>Cancel processing</button></div> : <button className="secondary-button full" disabled={disabled || hasSelection || hasPreview} onClick={onPreview}><FlaskConical size={16}/>Preview reduction</button>}
    {hasSelection && <p className="retouch-small">Heal or clear your brush selection first.</p>}
    <p className="retouch-small">Targeted is designed for the published legacy DWT-DCT scheme. Balanced and Stronger add broader processing. Stronger processing can damage detail without defeating a watermark.</p>
    <p className="retouch-experiment-note"><strong>Removal is not verified.</strong> No SynthID or other vendor detector runs here. Watermarks and AI-detector signals may remain.</p>
  </section>;
}
