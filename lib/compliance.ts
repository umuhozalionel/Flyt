// Step 20 (2026-12-08): the regulatory questions Flyt has to ask RURA, RRA and NCSA, and the features that stay locked
// until the matching answer is "Approved". Postgres keeps the same rows and rules (20261208000800_compliance.sql).

export type ComplianceStatus = "not_asked" | "asked" | "answer_received" | "approved" | "refused"
export const COMPLIANCE_STATUSES: ComplianceStatus[] = ["not_asked", "asked", "answer_received", "approved", "refused"]
export type Authority = "RURA" | "RRA" | "NCSA"

export interface ComplianceItem {
  id: string
  authority: Authority
  question: string
  status: ComplianceStatus
  /** The day the question was sent (yyyy-mm-dd, Kigali). */
  askedOn?: string
  /** The authority's reference on its letter or reply. */
  reference?: string
  note?: string
  /** The authority's letter (private storage; platform admins only). */
  letterPath?: string
  letterName?: string
  sort: number
  updatedAt?: string
}

/** The start rows, all "Not asked". The ids never change: features and receipts point at them. */
export const COMPLIANCE_QUESTIONS: { id: string; authority: Authority; question: string }[] = [
  { id: "rura-tariff", authority: "RURA", question: "Which taxi tariff applies to rides booked in the app, and to distance measured by the app?" },
  { id: "rura-platform-licence", authority: "RURA", question: "Does Flyt Ltd need a licence to run an online ride platform, and which one?" },
  { id: "rura-sole-drivers", authority: "RURA", question: "Can sole drivers (own or permitted car) work under Flyt Ltd, given the fleet rule of 5 vehicles up to 5 years old or 15 up to 10 years?" },
  { id: "rura-meter", authority: "RURA", question: "Does an app-based fare meter need an ICFM licence?" },
  { id: "rura-rented-cars", authority: "RURA", question: "May rented cars carry paying passengers (youth driver programme with rental firms)?" },
  { id: "rura-bus-licences", authority: "RURA", question: "Which licences are needed for minibus, bus and school-bus services?" },
  { id: "rura-platform-registration", authority: "RURA", question: "Can RURA issue a registration certificate for an online platform (RRA asks for it for VAT)?" },
  { id: "rura-shared-seats", authority: "RURA", question: "May an app sell individual seats on shared routes, and under which licence?" },
  { id: "rura-driver-moves", authority: "RURA", question: "May a licensed firm recruit a driver who works for another licensed firm, and is a notice or release letter needed?" },
  { id: "rra-transport-vat", authority: "RRA", question: "Is passenger transport by taxi VAT exempt, or charged at 18%?" },
  { id: "rra-platform-fee-vat", authority: "RRA", question: "Is VAT due on the platform fee under the April 2026 online services order, and from when?" },
  { id: "rra-ebm-issuer", authority: "RRA", question: "Who issues the EBM receipt: for a firm driver, a sole driver, and a ride a company pays for?" },
  { id: "rra-company-coupon", authority: "RRA", question: "Is a company coupon a discount or a part payment for VAT and the EBM receipt?" },
  { id: "ncsa-controller", authority: "NCSA", question: "Does Flyt Ltd need to register as a data controller, and how?" },
  { id: "ncsa-data-abroad", authority: "NCSA", question: "May personal data be stored outside Rwanda (Supabase, Brevo, Netlify)?" },
  { id: "ncsa-children", authority: "NCSA", question: "What rules apply to children's data (school runs)?" },
]

export function startComplianceItems(): ComplianceItem[] {
  return COMPLIANCE_QUESTIONS.map((row, index) => ({ ...row, status: "not_asked", sort: index + 1 }))
}

/** Features that stay off until their question is "Approved". */
export type RegulatedFeature = "liveMeter" | "privateOwnerCars" | "publicSharedRides" | "receiptVat" | "youthRental" | "schoolServices" | "driverRecruiting"

export const REGULATED_FEATURES: { feature: RegulatedFeature; itemId: string }[] = [
  { feature: "liveMeter", itemId: "rura-meter" },
  { feature: "privateOwnerCars", itemId: "rura-sole-drivers" },
  { feature: "publicSharedRides", itemId: "rura-shared-seats" },
  { feature: "receiptVat", itemId: "rra-transport-vat" },
  { feature: "youthRental", itemId: "rura-rented-cars" },
  { feature: "schoolServices", itemId: "rura-bus-licences" },
  { feature: "driverRecruiting", itemId: "rura-driver-moves" },
]

export interface FeatureSwitch {
  feature: RegulatedFeature
  itemId: string
  /** Switched on by a platform admin. */
  enabled: boolean
  changedAt?: string
}

export type FeatureSwitches = Record<RegulatedFeature, boolean>

export const ALL_FEATURES_OFF: FeatureSwitches = { liveMeter: false, privateOwnerCars: false, publicSharedRides: false, receiptVat: false, youthRental: false, schoolServices: false, driverRecruiting: false }

export function startFeatureSwitches(): FeatureSwitch[] {
  return REGULATED_FEATURES.map((row) => ({ ...row, enabled: false }))
}

/** A feature is on only while it is switched on AND its question is Approved. */
export function effectiveSwitches(switches: FeatureSwitch[], items: Pick<ComplianceItem, "id" | "status">[]): FeatureSwitches {
  const approved = new Set(items.filter((item) => item.status === "approved").map((item) => item.id))
  const result = { ...ALL_FEATURES_OFF }
  for (const row of switches) if (row.feature in result) result[row.feature] = row.enabled && approved.has(row.itemId)
  return result
}

/** Why a feature cannot be switched on, or undefined when it can. */
export function switchOnBlocked(feature: RegulatedFeature, items: Pick<ComplianceItem, "id" | "status">[]): string | undefined {
  const link = REGULATED_FEATURES.find((row) => row.feature === feature)
  if (!link) return "Unknown feature"
  const item = items.find((row) => row.id === link.itemId)
  if (item?.status !== "approved") return "This feature stays off until its compliance question is Approved"
  return undefined
}

/** Checks for a question's details (the same as update_compliance_item). */
export function checkComplianceInput(input: { status: ComplianceStatus; askedOn?: string; reference?: string; note?: string }) {
  if (!COMPLIANCE_STATUSES.includes(input.status)) throw new Error("Pick a status")
  if (input.askedOn && !/^\d{4}-\d{2}-\d{2}$/.test(input.askedOn)) throw new Error("Give the date asked as a date")
  if (input.status !== "not_asked" && !input.askedOn) throw new Error("Give the date the question was asked")
  if ((input.reference ?? "").length > 120) throw new Error("The reference is up to 120 characters")
  if ((input.note ?? "").length > 2000) throw new Error("The note is up to 2,000 characters")
}
