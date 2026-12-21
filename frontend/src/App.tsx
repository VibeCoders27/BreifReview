import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  analyzeRequest, requestQuoteRange, REQUEST_LIMIT, SAMPLE_REQUEST,
} from './brief';
import type { AnalysisResult, Point, PointStatus } from './brief';

const STATUS_GROUPS: { status: PointStatus; label: string; symbol: string; description: string }[] = [
  { status: 'confirmed', label: 'Confirmed', symbol: '✓', description: 'Supported by the request' },
  { status: 'unclear', label: 'Unclear', symbol: '?', description: 'Needs clarification' },
  { status: 'missing', label: 'Missing', symbol: '–', description: 'Details still needed' },
];

function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
      <span>Brief<span className="brand-accent">Ready</span></span>
    </div>
  );
}

function PointRow({ point, selected, onSelect }: {
  point: Point;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`point-row${selected ? ' is-selected' : ''}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="point-content">
        <span className="point-top">
          <span className="point-title">{point.title}</span>
          {point.isVagueTerm && <span className="vague-label">Vague term</span>}
          {point.editedByUser && <span className="vague-label">Edited by you</span>}
        </span>
        <span className="point-value">{point.value}</span>
        <span className="point-quote">
          {point.quote !== null ? <>“{point.quote}”</> : 'No quote in the request'}
        </span>
      </span>
      {point.quoteSource === 'request' && point.quote !== null &&
        <span className="source-arrow" aria-hidden="true">↖</span>}
    </button>
  );
}

function Results({ result, onBack }: { result: AnalysisResult; onBack: () => void }) {
  const { brief } = result;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const markRef = useRef<HTMLElement>(null);
  const sourceRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const selected = brief.points.find((point) => point.id === selectedId);
  const range = requestQuoteRange(brief.originalRequest, selected);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (selectedId && window.matchMedia('(max-width: 760px)').matches) {
      (markRef.current ?? sourceRef.current)?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [selectedId]);

  const sourceStatus = !selected
    ? 'Select a point to see its evidence.'
    : range
      ? `Showing evidence for ${selected.title}.`
      : `No quote in the original request for ${selected.title}.`;

  return (
    <main className="results page-shell">
      <button type="button" className="back-button" onClick={onBack}>← Back to request</button>
      <div className="results-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>Your brief, in focus.</h1>
          <p>Review each point and trace the details back to the client's words.</p>
        </div>
        <span className="total-points">{brief.points.length} points</span>
      </div>

      {result.isSample && (
        <div className="sample-notice" role="status">
          <strong>Sample data</strong>
          <span>This preview uses the bakery example for every request.</span>
        </div>
      )}

      <div className="results-grid">
        <aside className="source-panel" ref={sourceRef} aria-labelledby="source-heading">
          <div className="source-header">
            <h2 id="source-heading">Original request</h2>
            <span>Client's words</span>
          </div>
          <div className="source-paper">
            <span className="quotation-mark" aria-hidden="true">“</span>
            <p className="original-text">
              {range ? <>{range.before}<mark ref={markRef}>{range.quote}</mark>{range.after}</>
                : brief.originalRequest}
            </p>
          </div>
          <p className="source-hint" aria-live="polite">
            <span aria-hidden="true">↳</span> {sourceStatus}
          </p>
        </aside>

        <section className="points-panel" aria-label="Brief points">
          {STATUS_GROUPS.map((group) => {
            const points = brief.points.filter((point) => point.status === group.status);
            return (
              <section className={`point-group ${group.status}`} key={group.status}
                aria-labelledby={`${group.status}-heading`}>
                <header className="group-header">
                  <span className="status-symbol" aria-hidden="true">{group.symbol}</span>
                  <div>
                    <h2 id={`${group.status}-heading`}>{group.label}</h2>
                    <p>{group.description}</p>
                  </div>
                  <span className="group-count">{points.length}</span>
                </header>
                {points.length === 0 ? <p className="empty-group">No points in this group.</p>
                  : points.map((point) => (
                    <PointRow key={point.id} point={point} selected={selectedId === point.id}
                      onSelect={() => setSelectedId(point.id)} />
                  ))}
              </section>
            );
          })}
        </section>
      </div>
    </main>
  );
}

export default function App() {
  const [request, setRequest] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const count = Array.from(request).length;

  async function runAnalysis(text: string) {
    setBusy(true);
    setError('');
    try {
      setResult(await analyzeRequest(text));
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not analyze the request. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runAnalysis(request);
  }

  return (
    <>
      <header className="site-header">
        <div className="page-shell header-inner">
          <Brand />
          <span className="header-note"><span className="preview-dot" /> Preview mode</span>
        </div>
      </header>

      {result ? <Results result={result} onBack={() => setResult(null)} /> : (
        <main className="intake page-shell">
          <div className="intro">
            <div className="intro-rule" aria-hidden="true" />
            <h1>From client request<br className="wide-break" /> to <em>clear brief.</em></h1>
            <p>Paste your client's message to see what's confirmed, what needs clarification, and what's still missing.</p>
            <ul className="status-key" aria-label="Brief point statuses">
              {STATUS_GROUPS.map((group) => (
                <li key={group.status} className={group.status}>
                  <span className="key-symbol" aria-hidden="true">{group.symbol}</span>
                  {group.label}
                </li>
              ))}
            </ul>
          </div>

          <form className="request-form" onSubmit={handleSubmit}>
            <div className="form-heading">
              <label htmlFor="request">Client request</label>
            </div>
            <div className="textarea-frame">
              <textarea id="request" value={request}
                placeholder="Paste the client's project request here…"
                aria-describedby="request-count sample-info"
                onChange={(event) => setRequest(Array.from(event.target.value).slice(0, REQUEST_LIMIT).join(''))}
                rows={8} />
              <div className="textarea-footer">
                <span id="request-count" className={count === REQUEST_LIMIT ? 'at-limit' : ''}>
                  {count.toLocaleString('en-US')} / 5,000 characters
                </span>
              </div>
            </div>
            {error && <p className="error-message" role="alert">{error}</p>}
            <div className="form-actions">
              <button className="primary-button" type="submit" disabled={!request.trim() || busy}>
                {busy ? 'Analyzing…' : 'Analyze'} <span aria-hidden="true">→</span>
              </button>
              <button type="button" className="sample-button" disabled={busy}
                onClick={() => { setRequest(SAMPLE_REQUEST); void runAnalysis(SAMPLE_REQUEST); }}>
                Try a sample <span aria-hidden="true">↗</span>
              </button>
            </div>
            <p className="preview-info" id="sample-info">Preview mode uses sample data for every analysis.</p>
          </form>
        </main>
      )}
    </>
  );
}
