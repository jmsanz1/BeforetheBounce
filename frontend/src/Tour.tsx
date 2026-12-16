import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

export type TourView = "real" | "designer" | "shotmap";

export type TourStep = {
  /** CSS selector of the element lit up; the first visible match wins. */
  target: string;
  /** The lab view the step needs on screen. */
  view: TourView;
  title: string;
  body: string;
};

// The lab in ten stops, one per control, in the order a coach meets them: pick a play, read
// the courts and what the plan is worth, run it, choose who crashes, move players, then draw any shot.
export const LAB_TOUR: TourStep[] = [
  {
    target: ".lab-play-picker",
    view: "real",
    title: "Pick a play",
    body: "Filter by shot type and by who got the rebound, then pick a game and a miss. It opens on threes the defense rebounded. Every play is real tracking data from the moment of release.",
  },
  {
    target: ".real-play-pair",
    view: "real",
    title: "Two courts, one play",
    body: "Left: what the players really did, never changed. Right: the model's plan for the same shot. Above each court, the team odds: Offense and Defense. The numbered steps between them jump both courts to the same moment; Player routes shows every route at once, and changing the plan redraws it there. Each player's tag is their share of the rebound.",
  },
  {
    target: ".real-play-summary",
    view: "real",
    title: "What the plan is worth",
    body: "Each number reads real play → plan: offensive rebound chance, points conceded in transition and net points per 100 misses, landing area covered, and how similar the real spots were to the plan. The line below names who most likely gets the rebound in the plan, and why. Defenders always do at least what they really did: the plan wins with better spots and more bodies, never by taking defenders out.",
  },
  {
    target: ".real-play-shared-controls",
    view: "real",
    title: "Play the comparison",
    body: "▶ Play comparison runs both courts together. Restart, change the speed or go full screen. Pause on any step and ▶ carries on from there.",
  },
  {
    target: ".lab-count",
    view: "real",
    title: "How many go to the rebound",
    body: "Each button is a plan: net points per 100 misses, then the offensive rebound chance. The model picks the most net points, and the note below says why it does not send more. Click another number to see that plan.",
  },
  {
    target: ".role-roster",
    view: "real",
    title: "Who does what",
    body: "Crash, Long rebound or Get back for each player, the most aggressive first. Change a role and the plan on the right is rebuilt; a role a player cannot reach in time is greyed out, and hovering it says why. Click a name to draw that player's route on both courts.",
  },
  {
    target: ".plan-actions",
    view: "real",
    title: "Edit positions",
    body: "✎ Edit positions freezes the courts so you can move players yourself. Once you change a role or a spot, ↺ Back to recommendation brings back the model's own plan.",
  },
  {
    target: ".recommended-panel",
    view: "designer",
    title: "Edit: move them yourself",
    body: "Press a player on the right court and drag them anywhere in the shaded area they reach in time: round defenders, never through them. The spot sets the role: Crash within 4m of the rim, Long rebound 4m to 6.75m, Get back beyond. Rebounders stay 1.5m apart and the defender answers. The role buttons send a player to the best spot for that role. ▶ Play your plan runs it, and the ball goes to the most likely rebounder where it lands.",
  },
  {
    target: ".shotmap-panel",
    view: "shotmap",
    title: "Whiteboard: your setup",
    body: "No real play behind it. Choose who has the ball, how many go to the rim and what each player does. A role a player cannot complete in time is marked ⚠: they still run as far as they can, and hovering it says how much closer their start would need to be. The model recommends a count the same way as in Real play.",
  },
  {
    target: ".shotmap-main",
    view: "shotmap",
    title: "Whiteboard: the courts",
    body: "Left, your setup at the shot: click to move the shot, drag any player; the dots are the real misses the heat is built from. Right, the ideal positioning when the ball reaches the rim, over where the miss is likely to land. The cards on top price it; + How it is modeled explains the rules.",
  },
];

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 6;
const CARD_W = 320;

function findTarget(selector: string): HTMLElement | null {
  const nodes = Array.from(document.querySelectorAll<HTMLElement>(selector));
  return nodes.find(node => node.getClientRects().length > 0) ?? null;
}

/** A guided walk through the lab: the screen dims, one control is lit, and a card says what it does. */
export function Tour({ steps, onView, onClose }: { steps: TourStep[]; onView: (view: TourView) => void; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const step = steps[index];

  useEffect(() => { onView(step.view); }, [step, onView]);

  // The view may still be rendering after a switch: keep measuring for a moment.
  useLayoutEffect(() => {
    let frame = 0;
    let tries = 0;
    let scrolled = false;
    const measure = () => {
      const node = findTarget(step.target);
      if (node) {
        if (!scrolled) { node.scrollIntoView({ block: "nearest" }); scrolled = true; }
        const box = node.getBoundingClientRect();
        setRect({ top: box.top - PAD, left: box.left - PAD, width: box.width + 2 * PAD, height: box.height + 2 * PAD });
      } else setRect(null);
      if (++tries < 40) frame = requestAnimationFrame(measure);
    };
    measure();
    const onResize = () => { tries = 0; measure(); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", onResize); };
  }, [step]);

  const next = useCallback(() => (index < steps.length - 1 ? setIndex(index + 1) : onClose()), [index, steps.length, onClose]);
  const back = useCallback(() => setIndex(Math.max(index - 1, 0)), [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight" || event.key === "Enter") next();
      else if (event.key === "ArrowLeft") back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, back, onClose]);

  useEffect(() => { cardRef.current?.querySelector<HTMLButtonElement>(".tour-next")?.focus(); }, [index]);

  // The card sits beside the lit area: to its left or right if there is room, else below or above.
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardH = cardRef.current?.offsetHeight ?? 190;
  let cardStyle: CSSProperties = { left: (vw - CARD_W) / 2, top: (vh - cardH) / 2 };
  if (rect) {
    const clampTop = (top: number) => Math.min(Math.max(top, 12), vh - cardH - 12);
    const clampLeft = (left: number) => Math.min(Math.max(left, 12), vw - CARD_W - 12);
    if (rect.left - CARD_W - 16 >= 12) cardStyle = { left: rect.left - CARD_W - 16, top: clampTop(rect.top) };
    else if (rect.left + rect.width + CARD_W + 16 <= vw - 12) cardStyle = { left: rect.left + rect.width + 16, top: clampTop(rect.top) };
    else if (rect.top + rect.height + cardH + 16 <= vh - 12) cardStyle = { left: clampLeft(rect.left + rect.width / 2 - CARD_W / 2), top: rect.top + rect.height + 16 };
    else if (rect.top - cardH - 16 >= 12) cardStyle = { left: clampLeft(rect.left + rect.width / 2 - CARD_W / 2), top: rect.top - cardH - 16 };
    else cardStyle = { left: clampLeft(rect.left + rect.width - CARD_W - 12), top: clampTop(rect.top + rect.height - cardH - 12) };
  }

  return <div className="tour" role="dialog" aria-modal="true" aria-label="How to use the decision lab">
    <div className="tour-catcher" onClick={next} />
    {rect ? <div className="tour-spot" style={rect} /> : <div className="tour-dim" />}
    <div className="tour-card" ref={cardRef} style={{ ...cardStyle, width: CARD_W }}>
      <span className="eyebrow">How to use · {index + 1} of {steps.length}</span>
      <h3>{step.title}</h3>
      <p>{step.body}</p>
      <div className="tour-dots" aria-hidden="true">{steps.map((_, i) => <i key={i} className={i === index ? "is-on" : ""} />)}</div>
      <div className="tour-actions">
        <button type="button" className="tour-skip" onClick={onClose}>Skip</button>
        <span>
          {index > 0 && <button type="button" onClick={back}>Back</button>}
          <button type="button" className="tour-next primary-button" onClick={next}>{index < steps.length - 1 ? "Next" : "Done"}</button>
        </span>
      </div>
    </div>
  </div>;
}
