import letter from "../assets/moving-letter.svg?raw";
import sitting from "../assets/moving-sitting.svg?raw";
import "./mascot.css";

/** `shy` shuts its eyes, for while a passphrase is typed. `loading` looks from side to side. */
export type Mood = "idle" | "shy" | "loading";

interface Props {
  /** `letter` is the logo. `sitting` holds on to the top edge of the card around it. */
  pose: "letter" | "sitting";
  mood?: Mood;
}

/** The logo, inline so its parts can move. Decoration only: say what is happening in text. */
export function Mascot({ pose, mood = "idle" }: Props) {
  return (
    <span
      className={`mascot mascot-${pose} is-${mood}`}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: pose === "letter" ? letter : sitting }}
    />
  );
}

/** Fills the window while the session is checked. */
export function LoadingScreen() {
  return (
    <div className="loading-screen" role="status">
      <Mascot pose="letter" mood="loading" />
      <span className="loading-track" aria-hidden="true"><i /></span>
      Loading…
    </div>
  );
}
