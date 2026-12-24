import {useEffect, useRef, useState} from 'react';

const ANCHOR_X = 176;
const ANCHOR_Y = 102;
const REST_X = 176;
const REST_Y = 154;

const SPRING_K = 0.085;
const DAMPING = 0.82;
const GRAVITY = 0.35;
const PULL_TRIGGER_THRESHOLD = 22;

export default function App() {
  const [lightIntensity, setLightIntensity] = useState(0);
  const isOn = lightIntensity > 0;
  const [isDragging, setIsDragging] = useState(false);
  const [isWobbling, setIsWobbling] = useState(false);
  const wobbleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pullGroupRef = useRef<SVGGElement>(null);
  const grabTargetRef = useRef<SVGCircleElement>(null);
  const stringPathRef = useRef<SVGPathElement>(null);
  const beadCircleRef = useRef<SVGCircleElement>(null);

  const physicsRef = useRef({
    currentX: REST_X,
    currentY: REST_Y,
    vx: 0,
    vy: 0,
    isDragging: false,
    pointerId: null as number | null,
    animFrameId: null as number | null,
  });

  function playClickSound() {
    try {
      const AudioContextClass = window.AudioContext;
      if (!AudioContextClass) return;
      const audio = new AudioContextClass();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(880, audio.currentTime);
      oscillator.frequency.exponentialRampToValueAtTime(520, audio.currentTime + 0.045);
      gain.gain.setValueAtTime(0.0001, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, audio.currentTime + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.07);
      oscillator.connect(gain);
      gain.connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.075);
      oscillator.onended = () => void audio.close();
    } catch {
      // Audio is optional; the lamp interaction still works if sound is unavailable.
    }
  }

  function toggleLamp() {
    setLightIntensity((prev) => (prev > 0 ? 0 : 1));
    playClickSound();
    setIsWobbling(false);
    if (wobbleTimeoutRef.current) clearTimeout(wobbleTimeoutRef.current);
    requestAnimationFrame(() => setIsWobbling(true));
    wobbleTimeoutRef.current = setTimeout(() => setIsWobbling(false), 620);
  }

  useEffect(() => {
    document.body.classList.toggle('on', isOn);
    document.body.style.setProperty('--light-intensity', String(lightIntensity));
    return () => {
      document.body.classList.remove('on');
    };
  }, [isOn, lightIntensity]);

  useEffect(() => {
    const state = physicsRef.current;

    function updateString(x: number, y: number) {
      const midX = (ANCHOR_X + x) / 2;
      const midY = (ANCHOR_Y + y) / 2;
      const dx = x - ANCHOR_X;
      const ctrlX = midX + dx * 0.15;
      const ctrlY = midY;

      stringPathRef.current?.setAttribute(
        'd',
        `M ${ANCHOR_X} ${ANCHOR_Y} Q ${ctrlX.toFixed(2)} ${ctrlY.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)}`,
      );
      beadCircleRef.current?.setAttribute('cx', x.toFixed(2));
      beadCircleRef.current?.setAttribute('cy', y.toFixed(2));
      grabTargetRef.current?.setAttribute('cx', x.toFixed(2));
      grabTargetRef.current?.setAttribute('cy', y.toFixed(2));
    }

    function stepPhysics() {
      if (!state.isDragging) {
        const fx = (REST_X - state.currentX) * SPRING_K;
        const fy = (REST_Y - state.currentY) * (SPRING_K * 1.2) + GRAVITY;

        state.vx = (state.vx + fx) * DAMPING;
        state.vy = (state.vy + fy) * DAMPING;

        state.currentX += state.vx;
        state.currentY += state.vy;

        if (
          Math.abs(state.currentX - REST_X) < 0.05 &&
          Math.abs(state.currentY - REST_Y) < 0.05 &&
          Math.abs(state.vx) < 0.05 &&
          Math.abs(state.vy) < 0.05
        ) {
          state.currentX = REST_X;
          state.currentY = REST_Y;
          state.vx = 0;
          state.vy = 0;
          updateString(REST_X, REST_Y);
          state.animFrameId = null;
          return;
        }
      }

      updateString(state.currentX, state.currentY);
      state.animFrameId = requestAnimationFrame(stepPhysics);
    }

    function ensurePhysicsLoop() {
      if (state.animFrameId === null) {
        state.animFrameId = requestAnimationFrame(stepPhysics);
      }
    }

    function getSvgPoint(e: PointerEvent) {
      const grabTarget = grabTargetRef.current;
      const svg = grabTarget?.ownerSVGElement;
      if (!svg) return {x: REST_X, y: REST_Y};
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const ctm = svg.getScreenCTM();
      if (ctm) {
        const inverse = ctm.inverse();
        return pt.matrixTransform(inverse);
      }
      return {x: REST_X, y: REST_Y};
    }

    let pullTriggered = false;
    let pointerStartY = REST_Y;

    function onPointerDown(e: PointerEvent) {
      if (e.button !== undefined && e.button !== 0) return;

      pullTriggered = false;
      pointerStartY = getSvgPoint(e).y;
      state.isDragging = true;
      state.pointerId = e.pointerId;
      setIsDragging(true);

      try {
        grabTargetRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors on unsupported devices
      }

      e.preventDefault();
      ensurePhysicsLoop();
    }

    function onPointerMove(e: PointerEvent) {
      if (!state.isDragging || (state.pointerId !== null && e.pointerId !== state.pointerId)) {
        return;
      }
      e.preventDefault();

      const pt = getSvgPoint(e);
      const rawDx = pt.x - ANCHOR_X;

      const pullDown = Math.max(0, pt.y - REST_Y);
      const pullUpResistance = Math.min(0, pt.y - REST_Y) * 0.2;
      const elasticDown = pullDown > 0 ? pullDown / (1 + pullDown * 0.015) : pullUpResistance;
      const targetY = REST_Y + elasticDown;

      let targetX = REST_X + rawDx * 0.45;
      targetX = Math.max(140, Math.min(212, targetX));

      const downwardMovement = pt.y - pointerStartY;

      // Trigger only after the pointer moves DOWN from where this pull began.
      // Upward movement must never toggle the lamp, even if the bead starts low.
      if (!pullTriggered && downwardMovement >= PULL_TRIGGER_THRESHOLD) {
        pullTriggered = true;
        toggleLamp();
        state.vy = 2;
      }

      state.currentX = targetX;
      state.currentY = targetY;
    }

    function onPointerUp(e: PointerEvent) {
      if (!state.isDragging || (state.pointerId !== null && e.pointerId !== state.pointerId)) {
        return;
      }
      state.isDragging = false;
      setIsDragging(false);

      try {
        if (state.pointerId !== null) {
          grabTargetRef.current?.releasePointerCapture(state.pointerId);
        }
      } catch {
        // Ignore pointer capture release errors
      }
      state.pointerId = null;

      const dx = state.currentX - REST_X;
      const dy = state.currentY - REST_Y;
      state.vx = -dx * 0.25;
      state.vy = -dy * 0.35;

      ensurePhysicsLoop();
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        state.vy = 16;
        state.currentY = REST_Y + 18;
        toggleLamp();
        ensurePhysicsLoop();
      }
    }

    const grabTarget = grabTargetRef.current;
    const pullGroup = pullGroupRef.current;

    grabTarget?.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, {passive: false});
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    pullGroup?.addEventListener('keydown', onKeyDown);

    updateString(REST_X, REST_Y);

    return () => {
      grabTarget?.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      pullGroup?.removeEventListener('keydown', onKeyDown);
      if (state.animFrameId !== null) {
        cancelAnimationFrame(state.animFrameId);
        state.animFrameId = null;
      }
    };
  }, []);

  return (
    <>
      <div className="ambient-glow" />
      <div className={`stage${isWobbling ? ' lamp-wobble' : ''}`}>
        <div className="lamp">
          <div aria-hidden="true" className="floor-reflection" />
          <svg aria-label="Desk lamp" role="img" viewBox="0 0 200 240">
            <defs>
              <radialGradient cx="152" cy="108" gradientUnits="userSpaceOnUse" id="bulbAura" r="28">
                <stop offset="0%" stopColor="#e7f7ff" stopOpacity="0.9" />
                <stop offset="35%" stopColor="#55baff" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#168bff" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="spotCone" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#dff4ff" stopOpacity="0.55" />
                <stop offset="25%" stopColor="#55baff" stopOpacity="0.32" />
                <stop offset="65%" stopColor="#168bff" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#1266c7" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="beadGrad" x1="0" x2="1" y1="0" y2="1">
                <stop offset="0%" stopColor="#fae29c" />
                <stop offset="45%" stopColor="#dcb048" />
                <stop offset="100%" stopColor="#8c6c22" />
              </linearGradient>
              <filter height="140%" id="softGlow" width="140%" x="-20%" y="-20%">
                <feGaussianBlur result="blur" stdDeviation="3" />
                <feComposite in="SourceGraphic" in2="blur" operator="over" />
              </filter>
            </defs>

            <g className="cone">
              <path d="M124 104 L180 104 L290 320 L14 320 Z" fill="url(#spotCone)" />
              <path d="M136 104 L168 104 L235 300 L69 300 Z" fill="url(#spotCone)" opacity="0.6" />
              <g className="light-particles" aria-hidden="true">
                <circle className="light-particle particle-one" cx="112" cy="145" r="1.8" />
                <circle className="light-particle particle-two" cx="151" cy="166" r="1.5" />
                <circle className="light-particle particle-three" cx="88" cy="188" r="1.4" />
                <circle className="light-particle particle-four" cx="128" cy="211" r="1.7" />
                <circle className="light-particle particle-five" cx="166" cy="226" r="1.3" />
                <circle className="light-particle particle-six" cx="103" cy="250" r="1.5" />
              </g>
              <circle className="bulb-halo" cx="152" cy="108" fill="url(#bulbAura)" r="26" />
            </g>

            <ellipse cx="100" cy="228" fill="#040508" opacity="0.85" rx="46" ry="7" />
            <ellipse cx="100" cy="222" fill="#181714" rx="44" ry="8" stroke="#c9a84c" strokeWidth="1.3" />
            <ellipse cx="100" cy="221" fill="#22201b" rx="36" ry="5.5" stroke="#7e6629" strokeWidth="0.8" />

            <line stroke="#c9a84c" strokeLinecap="round" strokeWidth="4.2" x1="100" x2="100" y1="220" y2="158" />
            <circle cx="100" cy="158" fill="#c9a84c" r="6" stroke="#6b551c" strokeWidth="0.8" />
            <line stroke="#c9a84c" strokeLinecap="round" strokeWidth="3.8" x1="100" x2="150" y1="158" y2="96" />
            <circle cx="150" cy="96" fill="#c9a84c" r="5" stroke="#6b551c" strokeWidth="0.8" />

            <g className="head">
              <path
                d="M112 102 C112 66 132 46 152 46 C172 46 192 66 192 102 Z"
                fill="#18181d"
                stroke="#c9a84c"
                strokeWidth="1.3"
              />
              <path
                d="M122 98 C122 74 136 58 152 56 C146 66 143 82 143 98 Z"
                fill="#ffffff"
                opacity="0.06"
              />
              <rect className="rim-in" height="4.5" rx="2" width="80" x="112" y="100" />
              <circle className="bulb" cx="152" cy="108" r="5.5" />
            </g>

            <g
              aria-label="Pull the bead once to toggle the blue light"
              aria-pressed={isOn}
              className={`pull-group${isDragging ? ' dragging' : ''}`}
              id="pullGroup"
              ref={pullGroupRef}
              role="button"
              tabIndex={0}
            >
              <path className="pull-string" d="M 176 102 Q 176.00 129.72 176.00 157.43" id="stringPath" ref={stringPathRef} />
              <circle className="bead" cx="176.00" cy="157.43" id="beadCircle" r="5.5" ref={beadCircleRef} />
              <circle className="grab-target" cx="176.00" cy="157.43" id="grabTarget" r="22" ref={grabTargetRef} />
            </g>
          </svg>

          <div className="hint" id="hint">
            <div className="hint-line-1">اسحب الخيط</div>
            <div className="hint-line-2">
              واكتشف عالم <span className="hint-tab">TAB</span>
            </div>
          </div>
        </div>

        <main className="container" id="content" inert={!isOn}>
          <div className="avatar reveal-item reveal-logo" id="avatar">
            <img alt="Tab Software" id="avatarImg" src="/assets/tab-logo.png" />
          </div>

          <h1 className="name reveal-item reveal-title">Tab Software</h1>

          <div className="tagline reveal-item reveal-tagline">TAB | Learn. Explore. Create.</div>

          <p className="bio reveal-item reveal-bio">Programming · Technology · Creative Animation</p>

          <nav aria-label="Social links" className="links reveal-item reveal-links">
            <a
              aria-label="TikTok"
              className="btn btn-tk"
              href="https://www.tiktok.com/@tabsoftware"
              rel="noopener noreferrer"
              target="_blank"
            >
              <div className="icon tk">
                <svg viewBox="0 0 24 24">
                  <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.33 6.33 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15.3 6.34 6.34 0 0 0 9.49 21.6a6.34 6.34 0 0 0 6.34-6.34V9.07a8.17 8.17 0 0 0 4.78 1.52V7.14a4.85 4.85 0 0 1-1.02-.45z" />
                </svg>
              </div>
            </a>

            <a
              aria-label="Facebook"
              className="btn btn-fb"
              href="https://www.facebook.com/profile.php?id=61596495839315"
              rel="noopener noreferrer"
              target="_blank"
            >
              <div className="icon fb">
                <svg viewBox="0 0 24 24">
                  <path d="M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.41c0-3.025 1.792-4.697 4.533-4.697 1.312 0 2.686.235 2.686.235v2.97h-1.513c-1.491 0-1.956.93-1.956 1.886v2.27h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z" />
                </svg>
              </div>
            </a>

            <a
              aria-label="YouTube"
              className="btn btn-yt"
              href="https://youtube.com/@tab-software"
              rel="noopener noreferrer"
              target="_blank"
            >
              <div className="icon yt">
                <svg viewBox="0 0 24 24">
                  <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
                </svg>
              </div>
            </a>

            <a
              aria-label="Instagram"
              className="btn btn-ig"
              href="https://www.instagram.com/tab__software?lqvp=MXQ1YWN6MjRvczA2Zw=="
              rel="noopener noreferrer"
              target="_blank"
            >
              <div className="icon ig">
                <svg viewBox="0 0 24 24">
                  <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zM12 0C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z" />
                </svg>
              </div>
            </a>
          </nav>

          <div className="footer reveal-item reveal-footer">tab.software</div>
        </main>
      </div>
    </>
  );
}
