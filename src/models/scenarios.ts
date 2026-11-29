
/** Piazza-scale estimate calibrated on the video (6 alberi + 20% permeabile ≈ −2/−4 °C). */
/**
 * The piazza's cooling (°C of perceived heat at full heat): trees, aiuole e ciottoli, shade and misters — each mister
 * a pole that sprays a fine mist over about 40 m², cooling the air around it by evaporation (0,15 °C on the piazza's
 * average each, a few degrees right under it).
 */
export const MISTER_COOLING = 0.15;
/** A sprinkler («innaffiatoio») wets the aiuole and the ground round it, which then cool the air a little as they dry
 *  (0,05 °C on the piazza's average each, more on a hot dry afternoon right beside it). */
export const SPRINKLER_COOLING = 0.05;
export function piazzaEstimate(trees: number, depave: number, shade: number, misters = 0, sprinklers = 0) {
  const dT = Math.min(5.2, trees * 0.25 + depave * 0.04 + shade * 0.03 + misters * MISTER_COOLING + sprinklers * SPRINKLER_COOLING);
  return { dT, lo: dT * 0.7, hi: Math.min(5.5, dT * 1.3) };
}

export const vineZones = [
  { z: "Zona 1", temp: 34, moist: 30, wind: 8, attn: false },
  { z: "Zona 2", temp: 36, moist: 24, wind: 6, attn: false },
  { z: "Zona 3", temp: 38, moist: 17, wind: 4, attn: true },
];

export type PrototypeLevel = {
  id: "zero" | "mvp" | "roadmap";
  s: string;
  dt: string;
  def: string;
  cost: string;
  prec: string;
  time: string;
  test: { urban: string; vineyard: string };
  chosen?: boolean;
};

/** Three prototyping levels framed with Design Thinking terminology. */
export const comparison: PrototypeLevel[] = [
  {
    id: "zero", s: "Interventi leggeri", dt: "Con i dati che ci sono già",
    def: "Dati aperti, meteo e osservazioni a mano: si capisce subito se l’idea serve, prima di comprare strumenti.",
    cost: "0 €", prec: "Bassa (±3 °C)", time: "Subito",
    test: {
      urban: "L’informazione è davvero utile al tecnico comunale per scegliere dove intervenire?",
      vineyard: "L’agricoltore capisce e usa l’allerta per decidere quale zona irrigare?",
    },
  },
  {
    id: "mvp", s: "Interventi medi", dt: "Una prova sul posto", chosen: true,
    def: "Pochi sensori messi nei punti giusti: si impara molto spendendo poco, in poche settimane.",
    cost: "€€", prec: "Media (±1 °C)", time: "Settimane",
    test: {
      urban: "Alberi, suolo permeabile e ombra riducono davvero di −2/−4 °C la piazza misurata?",
      vineyard: "Umidità e temperatura per zona anticipano lo stress delle viti in invaiatura?",
    },
  },
  {
    id: "roadmap", s: "Progetto completo", dt: "Su tutta la città o il territorio",
    def: "Misure continue, droni e modello 3D: da fare solo dopo che la prova con pochi sensori ha funzionato.",
    cost: "€€€€", prec: "Alta (±0,3 °C)", time: "Mesi / anni",
    test: {
      urban: "Il modello validato regge su più luoghi della città e nella gestione continua?",
      vineyard: "Il modello si estende a più vigneti e cooperative del territorio?",
    },
  },
];

export type PrototypeId = PrototypeLevel["id"];

/** Cost semantics with app tokens: green = free, turquoise = chosen MVP, orange = sustained budget. */
export const levelTone: Record<PrototypeId, { border: string; sel: string; dot: string; value: string }> = {
  zero: { border: "border-ok/60", sel: "bg-ok/10 ring-1 ring-ok/40", dot: "bg-ok", value: "text-ok" },
  mvp: { border: "border-brand-turquoise/70", sel: "bg-brand-turquoise/10 ring-1 ring-brand-turquoise/40", dot: "bg-brand-turquoise", value: "text-brand-turquoise" },
  roadmap: { border: "border-warn/60", sel: "bg-warn/10 ring-1 ring-warn/40", dot: "bg-warn", value: "text-warn" },
};

/** The prototyping card currently in evidence, so the panels show the same numbers as Confronta. */
export function prototypeLevel(id: PrototypeId): PrototypeLevel {
  return comparison.find((l) => l.id === id) ?? comparison[1]!;
}

export const prototypeChoice =
  "Conviene partire con pochi sensori: si verifica sul posto che gli interventi funzionano, con spese contenute e in poco tempo, e poi si può crescere.";

export const nextPhase = "Prossimo passo: la prova sul posto a Campobasso e nelle vigne, con chi userà l’app.";

export type AreaKind = "albero" | "permeabile" | "ombra" | "parcella";
