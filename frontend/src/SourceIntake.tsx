import { useLanguage } from './language';
import { useRef, useState } from 'react';
import { SAMPLE_UPLOAD_ID, SOURCE_KINDS, SOURCE_LIMIT, SOURCE_TEXT_LIMIT, TOTAL_TEXT_LIMIT } from './brief';
import type { Source } from './brief';
import type { Notice } from './i18n';

export function SourceIntake({ sources, counts, total, reading, disabled, errors, paste, onPaste, onRead, onAdd,
  onRename, onRemove }: {
  sources: Source[];
  counts: number[];
  total: number;
  reading: boolean;
  disabled: boolean;
  errors: { name?: string; notice: Notice }[];
  paste: string;
  onPaste: (value: string) => void;
  onRead: (files: File[]) => void;
  onAdd: (source: Omit<Source, 'id'>) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
}) {
  const { t } = useLanguage();
  const fileInput = useRef<HTMLInputElement>(null);
  const pasteInput = useRef<HTMLTextAreaElement>(null);
  const [showPaste, setShowPaste] = useState(!!paste);
  const [pasteKind, setPasteKind] = useState<'pasted' | 'email'>('pasted');
  const [dragging, setDragging] = useState(false);
  const full = sources.length >= SOURCE_LIMIT;
  const unavailable = disabled || full;
  const pasteCount = Array.from(paste).length;
  const pasteTooLong = pasteCount > SOURCE_TEXT_LIMIT;

  return <section className="source-intake" aria-labelledby="add-source-heading">
    <div className="source-intake-heading">
      <h2 id="add-source-heading">{t("Add a source")}</h2>
      <span>{t('{count} / {limit} sources', { count: sources.length, limit: SOURCE_LIMIT })}</span>
    </div>
    <div className={`source-drop${dragging ? ' is-dragging' : ''}`}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = unavailable ? 'none' : 'copy';
        setDragging(!unavailable);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}
      onDrop={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(false);
        if (!unavailable) onRead(Array.from(event.dataTransfer.files));
      }}>
      <span className="upload-symbol" aria-hidden="true">↑</span>
      <div>
        <strong>{t("Drop files here")}</strong>
        <p>{t("PDF, .docx, .eml or .txt · Up to 10 MB each")}</p>
      </div>
      <div className="source-intake-actions">
        <button type="button" className="small-button" disabled={unavailable}
          onClick={() => fileInput.current?.click()}>{t("Upload files")}</button>
        <button type="button" className="small-button" disabled={disabled || (full && !showPaste)}
          aria-expanded={showPaste} aria-controls="paste-source" onClick={() => setShowPaste(open => !open)}>{t("Paste text")}</button>
        <input ref={fileInput} type="file" hidden multiple accept=".pdf,.docx,.eml,.txt" disabled={unavailable}
          onChange={event => {
            onRead(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }} />
      </div>
    </div>
    <p className="source-privacy">{t("Documents are read in your browser. Only their text is sent for AI analysis and stored with your project if you save it. Avoid uploading confidential documents. Email attachments are ignored, and scanned PDFs are unsupported.")}</p>
    {reading && <p className="form-note" role="status">{t("Reading your documents…")}</p>}
    {full && <p className="form-note">{t("All 5 source slots are in use. Remove a source to add another.")}</p>}
    {errors.length > 0 && <ul className="source-errors" role="alert">{errors.map(({ name, notice }, i) =>
      <li key={i}>{name ? `${name} — ` : ''}{t(notice)}</li>)}</ul>}
    <div className="source-paste" id="paste-source" hidden={!showPaste}>
      <label htmlFor="source-paste-kind">{t("Source type")}</label>
      <select id="source-paste-kind" value={pasteKind} disabled={disabled}
        onChange={event => setPasteKind(event.target.value === 'email' ? 'email' : 'pasted')}>
        <option value="pasted">{t("Pasted text")}</option>
        <option value="email">{t("Email")}</option>
      </select>
      <label htmlFor="source-paste-text">{t("Source text")}</label>
      <div className="textarea-frame">
        <textarea id="source-paste-text" ref={pasteInput} value={paste} rows={4} disabled={disabled}
          aria-describedby="source-paste-count" aria-invalid={pasteTooLong || undefined}
          onChange={event => onPaste(event.target.value)} placeholder={t("Paste the text from this source…")} />
        <div className="textarea-footer">
          <span id="source-paste-count" className={`source-paste-count${pasteTooLong ? ' source-limit' : ''}`}>
            {t('{count} / {limit} characters', { count: pasteCount, limit: SOURCE_TEXT_LIMIT })}{pasteTooLong && ` · ${t('Too long')}`}
          </span>
        </div>
      </div>
      <button type="button" className="small-button" disabled={unavailable || pasteTooLong || !paste.trim()} onClick={() => {
        onAdd({ kind: pasteKind, name: t(pasteKind === 'email' ? 'Pasted email' : 'Pasted source'), text: paste });
        pasteInput.current?.focus();
      }}>{t("Add pasted source")}</button>
      <button type="button" className="text-button" disabled={disabled} onClick={() => {
        onPaste('');
        setShowPaste(false);
      }}>{t("Cancel paste")}</button>
    </div>
    {sources.length > 0 && <ul className="source-list" aria-label={t("Added sources")}>
      {sources.map((source, i) => {
        const sampleUpload = source.id === SAMPLE_UPLOAD_ID && source.name === 'Uploaded file';
        const name = sampleUpload ? t('Uploaded file') : source.name;
        return <li className="source-item" key={source.id}>
        <div className="source-item-details">
          <label htmlFor={`name-${source.id}`}>{t('Source {number} name', { number: i + 1 })}</label>
          <input id={`name-${source.id}`} type="text" value={name} disabled={disabled || sampleUpload}
            aria-invalid={!source.name.trim() || undefined}
            onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
            onChange={event => onRename(source.id, event.target.value)} />
          <span className={counts[i] > SOURCE_TEXT_LIMIT ? 'source-limit' : undefined}>
            {t(SOURCE_KINDS[source.kind])} · {t('{count} / {limit} characters', { count: counts[i], limit: SOURCE_TEXT_LIMIT })}
            {counts[i] > SOURCE_TEXT_LIMIT && ` · ${t('Too long')}`}
          </span>
          {!source.name.trim() && <span className="source-limit">{t("Enter a name for this source.")}</span>}
        </div>
        <button type="button" className="text-button" aria-label={t('Remove {name}', { name: name || t('Source {number}', { number: i + 1 }) })}
          disabled={disabled} onClick={() => onRemove(source.id)}>{t("Remove")}</button>
      </li>;
      })}
    </ul>}
    <p className={`source-total${total > TOTAL_TEXT_LIMIT ? ' source-limit' : ''}`} id="combined-count" aria-live="polite">
      {t('{count} / {limit} characters combined', { count: total, limit: TOTAL_TEXT_LIMIT })}{total > TOTAL_TEXT_LIMIT && ` · ${t('Too long')}`}
    </p>
  </section>;
}
