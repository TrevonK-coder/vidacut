import React, { useState } from 'react';
import { Settings, Sparkles, Scissors, ChevronRight } from 'lucide-react';
import MediaSelector from './components/MediaSelector/MediaSelector';
import { BriefStep, PlanStep } from './components/AutoEdit/AutoEdit';
import AILoading from './components/AILoading/AILoading';
import EditorPanel from './components/EditorPanel/EditorPanel';
import TimelineEditor from './components/TimelineEditor/TimelineEditor';
import AccountBar from './components/AccountBar/AccountBar';
import PreProdHub from './components/PreProdHub/PreProdHub';
import ScriptBrief from './components/ScriptBrief/ScriptBrief';
import VisualLogistics from './components/VisualLogistics/VisualLogistics';
import SettingsPanel from './components/SettingsPanel/SettingsPanel';
import GTBHub from './components/GTBHub/GTBHub';
import StudioJob from './components/StudioJob/StudioJob';
import SendCut from './components/StudioJob/SendCut';
import { readJobLink, STUDIO } from './lib/studio/studio';
import { PlanProvider } from './context/PlanContext';
import { getKit, getFormat, QUALITIES } from './lib/autoedit/kits';
import { inspectClip, findBeats } from './lib/autoedit/media';
import { makePlan } from './lib/autoedit/planner';
import { fromPlan } from './lib/timeline/timeline';
import { renderPlan } from './lib/autoedit/renderer';
import { DEFAULT_SETTINGS } from './lib/editing/effectsProcessor';
import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';
import './index.css';
import './App.css';

// ─── Start Mode Modal ─────────────────────────────────────────────────────────
function StartModal({ onChoose }) {
  return (
    <div className="start-modal-overlay">
      <div className="start-modal glass-panel">
        <div className="start-modal-header">
          <h2 className="gradient-text">How would you like to start?</h2>
          <p className="text-muted">Choose your editing experience below</p>
        </div>
        <div className="start-modal-cards">
          {/* AI Assisted */}
          <button className="start-card start-card-ai" onClick={() => onChoose('ai')}>
            <div className="start-card-icon"><Sparkles size={32} /></div>
            <div>
              <h3>✨ AI Assisted</h3>
              <p>Upload clips and say what the video is for. AI writes the hook and captions, picks the order, cuts on the beat and styles it.</p>
              <ul>
                <li>✍️ Hook, captions and end card written for you</li>
                <li>🎵 Cuts land on the music's beats</li>
                <li>🎨 Pro style kits: fonts, colour, pacing</li>
              </ul>
            </div>
            <span className="start-card-cta">Start with AI <ChevronRight size={16} /></span>
          </button>

          {/* Manual Edit */}
          <button className="start-card start-card-manual" onClick={() => onChoose('manual')}>
            <div className="start-card-icon"><Scissors size={32} /></div>
            <div>
              <h3>✂️ Timeline Editor</h3>
              <p>Cut it yourself on a real timeline. What you see in the preview is exactly what exports.</p>
              <ul>
                <li>🎞 Trim, split and reorder clips, undo anything</li>
                <li>💬 Captions in the kit fonts, music under clip sound</li>
                <li>💾 Saves on your device as you go</li>
              </ul>
            </div>
            <span className="start-card-cta">Open Editor <ChevronRight size={16} /></span>
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────
// ?brief=… (from the GTB intranet or another Glad To Build site) opens the Script Room with that brief.
const openScriptRoom = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('brief');

function AppInner() {
  const [activeMode, setActiveMode] = useState(() => (openScriptRoom() ? 'preproduction' : 'editor'));
  const [preProdSection, setPreProdSection] = useState(() => (openScriptRoom() ? 'script-brief' : null));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [gtbHubOpen, setGtbHubOpen] = useState(false);

  // Start choice: null = show modal; 'ai' = AI wizard; 'manual' = pro editor
  const [editorMode, setEditorMode] = useState(null);
  // A factory reel opened from TrendSync (?job=…&mode=…), and the job once it is loaded.
  const [jobLink, setJobLink] = useState(() => readJobLink());
  const [studioJob, setStudioJob] = useState(null);
  const [manualCut, setManualCut] = useState(null); // export from the manual editor, offered to the job
  const [timelineStart, setTimelineStart] = useState(null); // an AI plan opened on the timeline: { project, files }

  // AI wizard state
  const [currentStep, setCurrentStep] = useState(1);
  const [videos, setVideos] = useState([]);
  const [audio, setAudio] = useState(null);
  const [brief, setBrief] = useState('');
  const [kitId, setKitId] = useState('punchy');
  const [formatId, setFormatId] = useState('9:16');
  const [length, setLength] = useState(20);
  const [quality, setQuality] = useState(() => (window.matchMedia?.('(max-width: 700px)').matches ? 'fast' : 'hd'));
  const [plan, setPlan] = useState(null);
  const [planVersion, setPlanVersion] = useState(0);
  const [planning, setPlanning] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [loadingStatus, setLoadingStatus] = useState('Initializing...');
  const [outputVideoUrl, setOutputVideoUrl] = useState(null);
  const [error, setError] = useState(null);
  const [editorSettings, setEditorSettings] = useState(null);
  const [clipInfos, setClipInfos] = useState([]);   // inspectClip results, kept so the plan can open on the timeline
  const [musicInfo, setMusicInfo] = useState(null);

  // --- Guided Tour Logic ---
  React.useEffect(() => {
    if (editorMode === 'ai' && currentStep === 1) {
      const hasSeenTour = localStorage.getItem('vidacut_ai_tour_seen');
      if (!hasSeenTour) {
        setTimeout(() => {
          const driverObj = driver({
            showProgress: true,
            animate: true,
            steps: [
              { element: '.step-indicator', popover: { title: 'Welcome to the AI Wizard! ✨', description: 'Generating a stunning video is broken down into 3 simple steps.', side: "bottom", align: 'start' } },
              { element: '.upload-section:first-child', popover: { title: '1. Add Videos 🎥', description: 'Upload all the raw video clips you want the AI to analyze and cut together.', side: "top", align: 'start' } },
              { element: '.upload-section.mt-l', popover: { title: '2. Audio Track 🎵', description: 'Upload a music track here! The AI algorithm will automatically detect the beats and cut your videos to match the rhythm.', side: "top", align: 'start' } },
              { element: '.btn-primary', popover: { title: 'Next Step ➔', description: 'Once you select your media, click here to give the AI creative direction and start rendering! Have fun! 🎉', side: "top", align: 'start' } },
            ],
            onDestroyStarted: () => {
              if (driverObj.hasNextStep() || !driverObj.hasNextStep()) {
                driverObj.destroy();
                localStorage.setItem('vidacut_ai_tour_seen', 'true');
              }
            }
          });
          driverObj.drive();
        }, 500); // Wait for animations/renders
      }
    }
  }, [editorMode, currentStep]);

  const handleModeSwitch = (mode) => {
    setActiveMode(mode);
    if (mode === 'preproduction') setPreProdSection(null);
    if (mode === 'editor') setEditorMode(null); // re-show choice modal
  };

  const handlePlan = async () => {
    setPlanning(true);
    setError(null);
    try {
      const clips = [];
      for (const f of videos) clips.push(await inspectClip(f));
      const music = audio ? await findBeats(audio) : null;
      setClipInfos(clips); setMusicInfo(music);
      const p = await makePlan({ brief, kit: getKit(kitId), clips, music, length });
      setPlan(p);
      setPlanVersion(v => v + 1);
      setCurrentStep(3);
    } catch (err) {
      setError(err.message || 'Could not plan this edit.');
    } finally {
      setPlanning(false);
    }
  };

  const handleGenerate = async (usePlan = plan) => {
    if (!usePlan) return;
    setCurrentStep(4);
    setIsGenerating(true);
    setRenderProgress(0);
    if (outputVideoUrl) URL.revokeObjectURL(outputVideoUrl);
    setOutputVideoUrl(null);
    setError(null);
    try {
      // Effects-panel changes override the kit's grade on a re-render; untouched panel keeps the kit look.
      const touched = editorSettings?.settings && JSON.stringify(editorSettings.settings) !== JSON.stringify(DEFAULT_SETTINGS);
      const url = await renderPlan({
        plan: usePlan, kit: getKit(kitId), format: getFormat(formatId),
        scale: (QUALITIES.find(q => q.id === quality) || QUALITIES[0]).scale,
        files: videos, music: audio, grade: touched ? editorSettings.settings : null,
        onProgress: setRenderProgress, onStatus: setLoadingStatus,
      });
      setOutputVideoUrl(url);
    } catch (err) {
      setError(err.message || 'An unknown error occurred during rendering.');
    } finally {
      setIsGenerating(false);
    }
  };

  // The AI's cut, opened on the timeline to fine-tune by hand (same clips, same words, same look).
  const openOnTimeline = (usePlan = plan) => {
    if (!usePlan) return;
    const project = fromPlan(usePlan, { files: videos, infos: clipInfos, kitId, formatId, music: audio, musicInfo,
      look: editorSettings?.settings && JSON.stringify(editorSettings.settings) !== JSON.stringify(DEFAULT_SETTINGS) ? editorSettings.settings : {} });
    const files = Object.fromEntries(videos.map((f, i) => [`m${i}`, f]));
    if (audio) files.music = audio;
    setTimelineStart({ project, files });
    setEditorMode('manual');
  };

  const handleDownload = () => {
    if (!outputVideoUrl) return;
    const a = document.createElement('a');
    a.href = outputVideoUrl;
    a.download = 'vidacut_output.mp4';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleStartOver = () => {
    if (outputVideoUrl) URL.revokeObjectURL(outputVideoUrl);
    setOutputVideoUrl(null);
    setRenderProgress(0);
    setError(null);
    setCurrentStep(1);
    setEditorMode(null); // back to start modal
  };

  // Timeline editor: full-screen
  if (activeMode === 'editor' && editorMode === 'manual') {
    return (
      <>
        <TimelineEditor
          key={timelineStart ? 'plan' : 'files'}
          onBack={() => { setTimelineStart(null); setEditorMode(timelineStart ? 'ai' : null); }}
          initial={timelineStart}
          initialFiles={timelineStart ? [] : videos}
          jobId={studioJob?.id || null}
          jobTitle={studioJob ? `${studioJob.title} · ${studioJob.page}` : ''}
          onExported={studioJob ? setManualCut : undefined}
        />
        {studioJob && manualCut && (
          <div className="sj-overlay"><SendCut job={studioJob} videoUrl={manualCut} onClose={() => setManualCut(null)} /></div>
        )}
      </>
    );
  }

  return (
    <div className="app-container">
      {settingsOpen && <SettingsPanel onClose={() => setSettingsOpen(false)} />}
      <GTBHub open={gtbHubOpen} onClose={() => setGtbHubOpen(false)} />

      <header className="app-header">
        <div className="header-top">
          <div className="logo">
            <span className="gradient-text">Vidacut</span> AI
          </div>
          <div className="header-controls">
            <AccountBar />
            <div className="mode-toggle">
              <button
                className={`mode-btn ${activeMode === 'editor' ? 'active' : ''}`}
                onClick={() => handleModeSwitch('editor')}
              >🎬 Video Editor</button>
              <button
                className={`mode-btn ${activeMode === 'preproduction' ? 'active' : ''}`}
                onClick={() => handleModeSwitch('preproduction')}
              >🎭 Pre-Production</button>
            </div>
            <button className="settings-gear" onClick={() => setSettingsOpen(true)} title="Settings">
              <Settings size={18} />
            </button>
          </div>
        </div>

        {activeMode === 'editor' && editorMode === 'ai' && (
          <div className="step-indicator">
            <div className={`step ${currentStep >= 1 ? 'active' : ''}`}>1. Media</div>
            <div className="step-divider" />
            <div className={`step ${currentStep >= 2 ? 'active' : ''}`}>2. Brief</div>
            <div className="step-divider" />
            <div className={`step ${currentStep >= 3 ? 'active' : ''}`}>3. Plan</div>
            <div className="step-divider" />
            <div className={`step ${currentStep >= 4 ? 'active' : ''}`}>4. Render</div>
          </div>
        )}
      </header>

      <main className="wizard-content">
        {studioJob && activeMode === 'editor' && (
          <div className="studio-banner" role="note">
            <b>Factory reel:</b> {studioJob.title} · {studioJob.page}
            <span className="text-muted">When it is rendered, send it to Trev from here.</span>
            <a href={STUDIO}>Back to TrendSync</a>
          </div>
        )}
        {/* ─── Editor Mode ─── */}
        {activeMode === 'editor' && (
          <>
            {/* Start Modal */}
            {!editorMode && jobLink && (
              <StudioJob link={jobLink}
                onCancel={() => { setJobLink(null); window.history.replaceState(null, '', window.location.pathname); }}
                onReady={({ mode, files, brief: words, kitId: kit, job }) => {
                  setVideos(files); setBrief(words); setKitId(kit); setFormatId('9:16');
                  setStudioJob(job); setJobLink(null);
                  setEditorMode(mode); setCurrentStep(mode === 'ai' ? 2 : 1);
                }} />
            )}
            {!editorMode && !jobLink && (
              <StartModal onChoose={(choice) => {
                setEditorMode(choice);
                if (choice === 'ai') setCurrentStep(1);
              }} />
            )}

            {/* AI Wizard */}
            {editorMode === 'ai' && (
              <>
                {currentStep === 1 && (
                  <div className="wizard-step glass-panel">
                    <h2>Select Your Media</h2>
                    <p className="text-muted mb-md">Upload video clips and an optional audio track for the AI to use.</p>
                    <MediaSelector videos={videos} setVideos={setVideos} audio={audio} setAudio={setAudio} />
                    <div className="btn-group mt-l">
                      <button className="btn-secondary" onClick={() => setEditorMode(null)}>← Back</button>
                      <button className="btn-primary" onClick={() => setCurrentStep(2)} disabled={videos.length === 0}>
                        Continue
                      </button>
                    </div>
                  </div>
                )}
                {currentStep === 2 && (
                  <div className="wizard-step glass-panel">
                    <BriefStep brief={brief} setBrief={setBrief} kitId={kitId} setKitId={setKitId}
                      formatId={formatId} setFormatId={setFormatId} length={length} setLength={setLength}
                      quality={quality} setQuality={setQuality} planning={planning}
                      onBack={() => setCurrentStep(1)} onPlan={handlePlan} />
                    {error && <p className="error-detail mt-md" role="alert">{error}</p>}
                  </div>
                )}
                {currentStep === 3 && plan && (
                  <div className="wizard-step glass-panel">
                    <PlanStep key={planVersion} plan={plan} setPlan={setPlan} kitId={kitId} hasMusic={!!audio}
                      planning={planning} onBack={() => setCurrentStep(2)} onReplan={handlePlan} onRender={handleGenerate}
                      onTimeline={openOnTimeline} />
                  </div>
                )}
                {currentStep === 4 && (
                  <div className="wizard-step glass-panel">
                    {isGenerating && <AILoading isGenerating={isGenerating} renderProgress={renderProgress} statusText={loadingStatus} />}
                    {!isGenerating && error && (
                      <div className="render-error text-center">
                        <h2 className="error-title">Render Failed</h2>
                        <p className="text-muted mt-md mb-l error-detail">{error}</p>
                        <div className="btn-group justify-center">
                          <button className="btn-secondary" onClick={() => setCurrentStep(3)}>Back to plan</button>
                          <button className="btn-secondary" onClick={handleStartOver}>Start Over</button>
                        </div>
                      </div>
                    )}
                    {!isGenerating && !error && outputVideoUrl && (
                      <div className="render-complete text-center">
                        <h2 className="gradient-text">Video Complete! 🎬</h2>
                        <p className="text-muted mt-md mb-l">Preview your edit below. Use the editor panel to adjust color, effects, and transitions — then re-render.</p>
                        <video className="output-video" src={outputVideoUrl} controls autoPlay />
                        <EditorPanel videoUrl={outputVideoUrl} onSettingsChange={setEditorSettings} />
                        <div className="btn-group justify-center mt-l">
                          <button className="btn-secondary" onClick={handleStartOver}>Start Over</button>
                          <button className="btn-secondary" onClick={() => setCurrentStep(3)}>✏️ Change words</button>
                          <button className="btn-secondary" onClick={() => handleGenerate()}>🔄 Re-Render with Effects</button>
                          <button className="btn-secondary" onClick={() => openOnTimeline()}>✂️ Fine-tune on the timeline</button>
                          <button className="btn-primary" onClick={handleDownload}>⬇ Download MP4</button>
                        </div>
                        {studioJob && <SendCut job={studioJob} videoUrl={outputVideoUrl} />}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* ─── Pre-Production ─── */}
        {activeMode === 'preproduction' && (
          <>
            {!preProdSection && <PreProdHub onSelect={setPreProdSection} />}
            {preProdSection === 'script-brief' && (
              <ScriptBrief
                onBack={() => setPreProdSection(null)}
                onUseInEdit={({ brief: words, kitId: kit, lengthS }) => {
                  // The skeleton's words and look go straight into the AI edit; add the clips and render.
                  setBrief(words); setKitId(kit); setFormatId('9:16'); setLength(lengthS);
                  setActiveMode('editor'); setEditorMode('ai'); setCurrentStep(1);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }} />
            )}
            {preProdSection === 'visual-logistics' && <VisualLogistics onBack={() => setPreProdSection(null)} />}
          </>
        )}
      </main>

      {/* ─── Partner Footer ─── */}
      <footer className="partner-footer">
        <div className="partner-footer-inner">
          <span className="partner-label">Partner in Development</span>
          <button
            className="partner-logo-wrap partner-logo-btn"
            onClick={() => setGtbHubOpen(true)}
            title="Open GTB Collective Hub"
            aria-label="Open GTB Collective Hub"
          >
            <img
              src={`${import.meta.env.BASE_URL}partner-logo.png`}
              alt="GTB Logo"
              className="partner-logo-img"
              onError={e => { e.currentTarget.style.display = 'none'; }}
            />
            <span className="partner-tap-hint">Tap to explore ↑</span>
          </button>
        </div>
      </footer>

      {/* ─── Floating Watermark ─── */}
      <div className="watermark-wrap" aria-hidden="true">
        <img
          src={`${import.meta.env.BASE_URL}partner-logo.png`}
          alt=""
          className="watermark-img"
          onError={e => { e.currentTarget.style.display = 'none'; }}
        />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <PlanProvider>
      <AppInner />
    </PlanProvider>
  );
}
