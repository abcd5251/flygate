export type Cabin = "economy" | "premium" | "business";
/** An offer's cabin: a mandate's three, or First, which no mandate allows (the gate blocks it). */
export type OfferCabin = Cabin | "first";

export type Place = {
  code: string;
  city: string;
  airportName: string;
  airports: string[];
};

/** What the user authorizes the agent to do. Every field becomes an on-chain or gate rule. */
export type Mandate = {
  origin: Place;
  destination: Place;
  departFrom: string; // YYYY-MM-DD
  departTo: string; // YYYY-MM-DD
  cabin: Cabin;
  refundableOnly: boolean;
  directOnly: boolean;
  maxFareUsd: number;
  maxTickets: number;
  passengers: number;
  expiresAt: string; // ISO with offset
};

/** The traveler as the owner types it. Sealed to the merchant's ML-KEM-1024 key before it leaves the page. */
export type PassengerInput = {
  surname: string;
  givenName: string;
  passportNo: string;
  nationality: string;
  /** YYYY-MM-DD; Duffel needs it to hold a seat. */
  bornOn: string;
  gender: "" | "m" | "f";
  /** E.164, e.g. +886912345678; Duffel needs it to hold a seat. */
  phone: string;
};

/**
 * Passenger data sealed in the browser to the merchant's ML-KEM-1024 key (base64): the KEM
 * ciphertext, then AES-256-GCM under the shared secret. Only the merchant's server opens it.
 */
export type SealedPassenger = { kem: string; iv: string; data: string };

export type EncryptedPassenger = {
  displayName: string;
  passportMasked: string;
  kemCiphertextBytes: number;
  aesCiphertextBytes: number;
  preview: string;
};

export type Offer = {
  id: string;
  carrier: string;
  carrierCode: string;
  flightNo: string;
  color: string;
  date: string; // YYYY-MM-DD
  depart: string; // HH:mm
  arrive: string;
  from: string;
  fromTerminal?: string;
  to: string;
  toTerminal?: string;
  durationMin: number;
  stops: number;
  via?: string;
  cabin: OfferCabin;
  refundable: boolean;
  baggage: string;
  /** Duffel's total converted to whole US$, rounded up (ADR-0004). */
  priceUsd: number;
  /** What Duffel quoted, before conversion: "319.50" USD. */
  price?: { amount: string; currency: string };
  /** When Duffel stops selling this offer (ISO). */
  expiresAt?: string;
  /** Duffel Airways (ZZ), Duffel's own test airline. */
  testAirline?: boolean;
  /**
   * Set when Duffel lets FlyGate hold this offer without paying (ADR-0005): pay by `payBy` (ISO);
   * the price is guaranteed until `priceGuaranteedUntil`, or not at all when it is missing.
   */
  hold?: { payBy: string; priceGuaranteedUntil?: string };
};

/** One day of the agent's Duffel search. `lowestUsd` is before gate checks; `skipped` is past the 7-day cap. */
export type SearchDay = { date: string; status: "ok" | "failed" | "skipped"; lowestUsd?: number; reason?: string };

/** The agent's Duffel search for a mandate (POST /api/live/offers). */
export type OfferSearch =
  | {
      ok: true;
      offers: Offer[];
      days: SearchDay[];
      /** Offers left out because FlyGate can't book them: no US$ rate for the currency, or not a whole one-way fare. */
      dropped: number;
      /** Unix ms: the earliest offer expiry; search again after it. */
      expiresAt: number;
    }
  | { ok: false; code: string; reason: string; days?: SearchDay[] };

/** Where a trip stands (ADR-0005). The agent searches and holds in the background. */
export type TripStatus = "searching" | "holding" | "held" | "no_match" | "failed" | "expired" | "paid";

/** The flight the agent held for a trip, and the narrowed mandate that pays for exactly it. */
export type HeldFlight = {
  offer: Offer;
  /** The Duffel hold order; the merchant pays it after book() locks the price. */
  orderId: string;
  /** When the hold lapses unpaid (ISO). */
  payBy: string;
  /** Until when Duffel guarantees the price (ISO); missing: the price may move before payment. */
  priceGuaranteedUntil?: string;
  /** One ticket, this flight's day, route, cabin and refund rule, capped at its price. */
  mandate: Mandate;
  passengerName: string;
};

/**
 * A trip as the browser sees it (GET /api/trips/[id]). The held flight is only shown with the
 * review link's token, which only the owner's email carries.
 */
export type TripView = {
  id: string;
  status: TripStatus;
  createdAt: number;
  request: Mandate;
  feed: FeedItem[];
  /** "a•••@gmail.com" */
  emailMasked: string;
  mail?: { sent: boolean; reason?: string };
  held?: HeldFlight;
  /** True when a valid token was presented. */
  authorized: boolean;
  bookingReference?: string;
  error?: string;
  /** Only when the server can't send email (no RESEND_API_KEY): the review link, so the demo can go on. */
  reviewUrl?: string;
};

export type RuleKey = "fare" | "refund" | "cabin" | "date" | "route" | "direct";

export type RuleCheck = {
  key: RuleKey;
  label: string;
  ok: boolean;
  detail: string;
};

export type GateVerdict = {
  offerId: string;
  ok: boolean;
  checks: RuleCheck[];
  firstFail?: RuleCheck;
};

export type TxKind = "owner" | "agent" | "merchant" | "contract" | "attacker";

/** Where a chain result came from: a simulated stand-in, or the diana testnet. */
export type TxSource = "simulated" | "live";

/** Which transaction format carried a live tx: a Cosmos tx (Cosmos hash) or a plain EVM tx (0x hash). */
export type TxLane = "cosmos" | "evm";

export type ChainTx = {
  id: string;
  label: string;
  msg: string;
  hash: string;
  kind: TxKind;
  ok: boolean;
  code?: string;
  /** Why a live tx failed (or was refused before sending), for the presenter. */
  reason?: string;
  at: number;
  source: TxSource;
  explorerUrl?: string;
  lane?: TxLane;
};

export type SignedMandate = {
  hash: string;
  sigBytes: number;
  pkBytes: number;
  sigPreview: string;
  signMs: number;
  signedAt: number;
  agentAddress: string;
  /**
   * Live: the owner's qor1 account and the session key this browser set the mandate with. The
   * key's hash is in the on-chain mandateHash; FlyGate's server lets the agent book for this
   * owner only with it. Kept in this tab's sessionStorage, never sent anywhere else.
   */
  live: { owner: string; sessionKey: string; depositQor: string; budgetQor: string; shield?: string };
};

export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";

export type BookingStepKey =
  | "quote"
  | "verify"
  | "rules"
  | "lock"
  | "order"
  | "ticket"
  | "proof"
  | "release";

export type BookingStep = {
  key: BookingStepKey;
  status: StepStatus;
  detail?: string;
  hash?: string;
  at?: number;
  source?: TxSource;
  explorerUrl?: string;
  /** Result of a read-only chain query (eth_call / REST), shown as "Live read". */
  readResult?: string;
  /** Overrides the step's default call text (e.g. "agent EOA → FlightEscrow.book()"). */
  msg?: string;
  /** Overrides the step's default actor (e.g. the merchant-signed proof in Live, D-19). */
  actor?: "merchant" | "chain" | "agent" | "gate";
};

export type BookingStatus = "running" | "succeeded" | "blocked";

export type Booking = {
  offerId: string;
  /** The offer as the agent's search found it (its price may move by the quote). */
  offer: Offer;
  priceUsd: number;
  quotedPriceUsd?: number;
  steps: BookingStep[];
  status: BookingStatus;
  pnr?: string;
  quoteSigPreview?: string;
  proofSigPreview?: string;
  /** Names the signed quote for the verify step. */
  quoteId?: string;
  /** Live: the on-chain bookingId, fixed by the quote before book() is sent (D-28). */
  bookingId?: string;
  /** Live: the quoted price in QOR on diana ("3.89"), shown next to the US$ price (D-14). */
  priceQor?: string;
  /** Live: the chain shows this booking Refunded, so its QOR and ticket are back in the mandate. */
  refunded?: boolean;
  /** The held Duffel order this booking pays (ADR-0005). */
  orderId?: string;
};

export type FeedItem = {
  id: string;
  at: number;
  who: "agent" | "gate" | "merchant" | "chain";
  text: string;
  tone?: "info" | "pass" | "block" | "pick";
};

export type AgentPhase =
  | "idle"
  | "parsing"
  | "querying"
  | "checking"
  | "ranking"
  | "countdown"
  | "paused"
  | "handoff";

export type AgentRun = {
  phase: AgentPhase;
  feed: FeedItem[];
  shownOffers: number;
  checkedOffers: number;
  pickId?: string;
  pickReason?: string;
  countdown?: number;
};

/** Public addresses the Live server signs with (D-27): FlyGate's agent and the merchant. Never key material. */
export type LiveAddresses = {
  agent: { account: { cosmos: string; evm: string }; signer: string };
  merchant: { account: { cosmos: string; evm: string } };
};
