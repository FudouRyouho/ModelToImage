import { flushSync } from 'react-dom';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import type { customConfig } from '~/config/customConfig';
import { selectConfig } from '~/store/configSlince';
import { addNotification } from '~/store/NotificationsSlice';
import {
  createPreviewSessionOwner,
  previewStatusLabel,
  updateWorkflowErrors,
  type PreviewSession,
  type PreviewStatus,
} from '~/utils/previewSession';
import type { RenderModelJobResult } from '~/utils/renderModelJob';
import {
  describeProgress,
  type GenerationProgress,
} from '~/utils/generationProgress';
import {
  RENDER_RENDERER_MESSAGE,
  RendererCreationError,
  type CameraViewSnapshot,
} from '~/utils/SceneManager';
import { findRangeError } from '~/config/configRanges';
import Settings from './Layout/Settings/Settings';
import { ModelProcessor } from './ModelProcessor';
import { ModelPreview, type ModelPreviewHandle } from './ModelPreview';
import { VIEWER_SHORTCUTS, VIEWER_SHORTCUTS_ID } from '~/utils/viewerControls';

export default function SingleModelWorkflow() {
  const dispatch = useDispatch();
  const config = useSelector(selectConfig);
  const [owner] = useState(() => createPreviewSessionOwner());
  const [file, setFile] = useState<File | null>(null);
  const [session, setSession] = useState<PreviewSession | null>(null);
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('empty');
  const selection = useRef(0);
  const generateButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<GenerationProgress>({
    phase: 'loading',
  });
  const [errors, updateErrors] = useReducer(updateWorkflowErrors, {
    preview: null,
    render: null,
  });
  const [rendererFailed, setRendererFailed] = useState(false);
  const error = errors.preview ?? errors.render;
  const previewFailedInRenderer = !!errors.preview && rendererFailed;
  const renderFailedInRenderer =
    !errors.preview && errors.render === RENDER_RENDERER_MESSAGE;
  const [result, setResult] = useState<RenderModelJobResult | null>(null);
  const [mode, setMode] = useState<'gif' | 'model'>('model');
  const [tab, setTab] = useState<'input' | 'output' | 'scene'>('input');
  const tabs = ['scene', 'input', 'output'] as const;
  const [job, setJob] = useState<{
    id: number;
    session: PreviewSession;
    config: customConfig;
    view: CameraViewSnapshot | null;
  } | null>(null);
  const preview = useRef<ModelPreviewHandle>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) return;
    let active = true;
    const selected = selection.current;
    void owner
      .replace(file)
      .then((next) => {
        if (active && selected === selection.current && next) setSession(next);
      })
      .catch((cause: unknown) => {
        if (!active || selected !== selection.current) return;
        setPreviewStatus('error');
        updateErrors({
          type: 'preview-error',
          message:
            cause instanceof Error ? cause.message : 'Unable to process ZIP',
        });
      });
    return () => {
      active = false;
      owner.close();
    };
  }, [file, owner]);

  const onSettled = useCallback(
    (next: RenderModelJobResult | null, failure?: string) => {
      setBusy(false);
      setResult(next);
      updateErrors({ type: 'render-error', message: failure ?? null });
      dispatch(
        addNotification({
          type: failure ? 'error' : 'success',
          message: failure ?? 'PNG and GIF are ready to download.',
        }),
      );
    },
    [dispatch],
  );
  const onProgress = useCallback(
    (next: GenerationProgress) => setProgress(next),
    [],
  );
  const onPreviewError = useCallback((cause: unknown) => {
    setRendererFailed(
      cause instanceof RendererCreationError && cause.target === 'preview',
    );
    setPreviewStatus('error');
    updateErrors({
      type: 'preview-error',
      message: cause instanceof Error ? cause.message : 'Unable to process ZIP',
    });
  }, []);
  const onPreviewLoading = useCallback(() => {
    setPreviewStatus('loading');
  }, []);
  const onPreviewReady = useCallback(() => {
    setRendererFailed(false);
    setPreviewStatus('ready');
    updateErrors({ type: 'preview-ready' });
  }, []);

  // Unmounting ModelProcessor aborts its job and releases what it holds.
  const cancel = () => {
    setJob(null);
    setBusy(false);
    generateButton.current?.focus();
    dispatch(
      addNotification({ type: 'info', message: 'Generation cancelled' }),
    );
  };

  const start = () => {
    if (!session || busy || previewStatus !== 'ready') return;
    const view = preview.current?.snapshotView();
    if (!view) return;
    if (
      !Number.isSafeInteger(config.animation.totalFrames) ||
      config.animation.totalFrames < 2 ||
      !Number.isFinite(config.animation.fps) ||
      config.animation.fps <= 0 ||
      !Number.isSafeInteger(config.output.width) ||
      config.output.width < 1 ||
      !Number.isSafeInteger(config.output.height) ||
      config.output.height < 1
    ) {
      dispatch(
        addNotification({
          type: 'error',
          message:
            'Use at least 2 whole frames, positive FPS and positive whole output dimensions.',
        }),
      );
      return;
    }
    const rangeError = findRangeError(config);
    if (rangeError) {
      dispatch(addNotification({ type: 'error', message: rangeError }));
      return;
    }
    setResult(null);
    setMode('model');
    updateErrors({ type: 'render-error', message: null });
    setProgress({ phase: 'loading' });
    setBusy(true);
    const jobConfig = structuredClone(config);
    setJob((previous) => ({
      id: (previous?.id ?? 0) + 1,
      session,
      config: jobConfig,
      view,
    }));
  };
  const name = result?.model.name.replace(/\.obj$/i, '') ?? 'model';
  const generation = describeProgress(progress);
  return (
    <main className="mti-app">
      <header className="mti-topbar">
        <h1>ModelToImage</h1>
        <p>
          One local OBJ ZIP → PNG and animated GIF. Files are processed in your
          browser, not uploaded.
        </p>
        <button
          type="button"
          className="mti-button"
          disabled={busy}
          onClick={() => {
            flushSync(() => setTab('input'));
            input.current?.click();
          }}
        >
          Choose ZIP
        </button>
        <button
          ref={generateButton}
          type="button"
          className="mti-button mti-button--primary"
          disabled={!session || previewStatus !== 'ready'}
          // Not `disabled`: that drops the focus. `start` ignores repeats.
          aria-disabled={busy || undefined}
          aria-describedby={
            file && previewStatus !== 'ready'
              ? 'preview-generation-help'
              : undefined
          }
          onClick={start}
        >
          {busy ? 'Processing…' : 'Generate PNG + GIF'}
        </button>
        {file && previewStatus !== 'ready' && (
          <p id="preview-generation-help" role="status">
            {previewFailedInRenderer
              ? 'The preview could not start, so generation is unavailable. Reload the page or try again.'
              : previewStatus === 'error'
                ? 'The ZIP could not be previewed, so generation is unavailable. Choose another ZIP.'
                : 'Wait for the preview to be ready before generating.'}
          </p>
        )}
      </header>
      <div className="mti-workbench">
        <aside
          className="mti-panel mti-source"
          aria-label="Model ZIP and results"
        >
          <div className="mti-panel-heading">
            <h2>Workspace</h2>
            <span className="mti-tag">Local</span>
          </div>
          <div
            className="mti-tabs"
            role="tablist"
            aria-label="Workspace panels"
          >
            {tabs.map((item, index) => (
              <button
                key={item}
                type="button"
                role="tab"
                id={`tab-${item}`}
                aria-controls={`panel-${item}`}
                aria-selected={tab === item}
                tabIndex={tab === item ? 0 : -1}
                onClick={() => setTab(item)}
                onKeyDown={(event) => {
                  let next = index;
                  if (event.key === 'ArrowRight')
                    next = (index + 1) % tabs.length;
                  else if (event.key === 'ArrowLeft')
                    next = (index + tabs.length - 1) % tabs.length;
                  else if (event.key === 'Home') next = 0;
                  else if (event.key === 'End') next = tabs.length - 1;
                  else return;
                  event.preventDefault();
                  const nextTab = tabs[next];
                  if (!nextTab) return;
                  setTab(nextTab);
                  document.getElementById(`tab-${nextTab}`)?.focus();
                }}
              >
                {item.charAt(0).toUpperCase() + item.slice(1)}
              </button>
            ))}
          </div>
          <section
            role="tabpanel"
            id="panel-scene"
            aria-labelledby="tab-scene"
            tabIndex={0}
            hidden={tab !== 'scene'}
          >
            <h3>Scene</h3>
            <p className="mti-note">Scene hierarchy is not available yet.</p>
          </section>
          <section
            role="tabpanel"
            id="panel-input"
            aria-labelledby="tab-input"
            tabIndex={0}
            hidden={tab !== 'input'}
          >
            <div className="mti-file-card">
              <label htmlFor="model-zip">
                {file ? 'Selected ZIP' : 'No ZIP selected'}
              </label>
              <input
                ref={input}
                id="model-zip"
                className="mti-file-input"
                type="file"
                accept=".zip,application/zip"
                disabled={busy}
                onChange={(event) => {
                  if (busy) return;
                  const next = event.target.files?.[0] ?? null;
                  selection.current++;
                  owner.close();
                  setPreviewStatus(next ? 'loading' : 'empty');
                  setSession(null);
                  setFile(next);
                  setJob(null);
                  setResult(null);
                  setMode('model');
                  updateErrors({ type: 'reset' });
                  setRendererFailed(false);
                  event.target.value = '';
                }}
              />
              {file && <p>{file.name}</p>}
            </div>
            <details className="mti-disclosure">
              <summary>ZIP requirements</summary>
              <p>
                Include exactly one OBJ, optionally one MTL and its PNG/JPEG/TGA
                textures. ZIP limit: 64 MiB, 128 entries, 64 MiB per entry, 128
                MiB expanded.
              </p>
            </details>
          </section>
          <section
            role="tabpanel"
            id="panel-output"
            aria-labelledby="tab-output"
            tabIndex={0}
            hidden={tab !== 'output'}
          >
            {!result && <p className="mti-note">No results yet.</p>}
            {result && (
              <section className="mti-results" aria-label="Generated files">
                <h3>Generated files</h3>
                <img
                  className="mti-result-png"
                  src={result.pngUrl}
                  alt={`${name} PNG render`}
                />
                <p>
                  <a
                    className="mti-link"
                    href={result.pngUrl}
                    download={`${name}.png`}
                  >
                    Download PNG
                  </a>
                </p>
                <p>
                  <a
                    className="mti-link"
                    href={result.gifUrl}
                    download={`${name}.gif`}
                  >
                    Download GIF
                  </a>
                </p>
              </section>
            )}
            <p className="mti-note">
              Download both results before selecting another ZIP or starting
              again.
            </p>
          </section>
        </aside>
        <section className="mti-viewport" aria-label="Model and GIF preview">
          <div className="mti-view-head">
            <div
              className="mti-segmented"
              role="group"
              aria-label="Preview mode"
            >
              <button
                type="button"
                aria-pressed={mode === 'model'}
                disabled={!session}
                onClick={() => setMode('model')}
              >
                Model
              </button>
              <button
                type="button"
                aria-pressed={mode === 'gif'}
                disabled={!result || busy}
                onClick={() => setMode('gif')}
              >
                GIF preview
              </button>
            </div>
            <span className="mti-tag">
              {previewFailedInRenderer && !busy
                ? 'Preview unavailable'
                : renderFailedInRenderer && !busy
                  ? 'Generation failed'
                  : previewStatusLabel(
                      error ? 'error' : previewStatus,
                      busy,
                      !!result,
                    )}
            </span>
          </div>
          <div className="mti-stage">
            {session && (
              <div className="mti-preview" hidden={mode !== 'model'}>
                <ModelPreview
                  ref={preview}
                  session={session}
                  config={config}
                  onError={onPreviewError}
                  onLoading={onPreviewLoading}
                  onReady={onPreviewReady}
                />
              </div>
            )}
            {mode === 'gif' && result && (
              <img
                className="mti-gif"
                src={result.gifUrl}
                alt={`${name} animated GIF render`}
              />
            )}
            {!file && (
              <div className="mti-empty">
                <h2>Preview your OBJ</h2>
                <p>Choose a model ZIP to load a local preview.</p>
              </div>
            )}
            {error && (
              <div className="mti-alert" role="alert">
                <h2>
                  {previewFailedInRenderer
                    ? 'Unable to start preview'
                    : renderFailedInRenderer
                      ? 'Unable to generate files'
                      : 'Unable to process ZIP'}
                </h2>
                <p>{error}</p>
              </div>
            )}
            {busy && (
              <div className="mti-stage-status">
                <div className="mti-status">
                  <span className="mti-status__spinner" aria-hidden="true" />
                  <span className="sr-only" role="status">
                    {generation.name}
                  </span>
                  <span aria-hidden="true">{generation.label}</span>
                  <progress
                    className="mti-progress"
                    aria-label="Generation progress"
                    aria-valuetext={generation.label}
                    max={100}
                    value={generation.percent}
                  />
                </div>
                <button type="button" className="mti-button" onClick={cancel}>
                  Cancel
                </button>
              </div>
            )}
            {session && mode === 'model' && (
              <div className="mti-controls">
                <span id={VIEWER_SHORTCUTS_ID}>{VIEWER_SHORTCUTS}</span>
                <div>
                  <button
                    type="button"
                    className="mti-button"
                    onClick={() => preview.current?.resetView()}
                  >
                    Reset view
                  </button>
                  <button
                    type="button"
                    className="mti-button"
                    aria-label="Zoom out"
                    onClick={() => preview.current?.zoomOut()}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="mti-button"
                    aria-label="Zoom in"
                    onClick={() => preview.current?.zoomIn()}
                  >
                    +
                  </button>
                </div>
              </div>
            )}
          </div>
          <p className="mti-caption">
            {mode === 'gif'
              ? 'Previewing the generated GIF in this viewport.'
              : 'GIF preview is available after generation.'}
          </p>
          {job && (
            <ModelProcessor
              key={job.id}
              session={job.session}
              config={job.config}
              view={job.view}
              onProgress={onProgress}
              onSettled={onSettled}
            />
          )}
        </section>
        <aside className="mti-panel mti-settings" aria-label="Render settings">
          <div className="mti-panel-heading">
            <div>
              <p className="mti-eyebrow">Inspector</p>
              <h2>Render settings</h2>
            </div>
            <span className="mti-tag">Next run</span>
          </div>
          <p>PNG + GIF are generated on every run.</p>
          <fieldset disabled={busy}>
            <Settings />
          </fieldset>
        </aside>
      </div>
      <footer className="mti-footer">
        Keep this tab open until processing finishes. Files are processed in
        your browser, not uploaded.
      </footer>
    </main>
  );
}
