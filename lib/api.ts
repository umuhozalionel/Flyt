import { ALL_FEATURES_OFF, type FeatureSwitches, type RegulatedFeature } from "./compliance"
import { dataSource } from "./config"
import { mockSource } from "./data/mock"
import { supabaseSource } from "./data/supabase"
import type { DataSource } from "./data/types"

// The only data door for screens. It forwards every call to the data source picked by
// NEXT_PUBLIC_DATA_SOURCE (mock by default). Screens never import mock data or Supabase directly.
const source: DataSource = dataSource === "supabase" ? supabaseSource : mockSource

export type { AdminPortal, BonusTargetInput, SendChatInput, TipSettingsInput, BookingInput, SignInCodeResult, DocumentExpiries, DocumentReviewInput, DriverJob, FareCorrectionInput, FirmRates, InvoiceRun, NewAdminInput, NewCarInput, NewCompanyInput, NewDriverInput, NewFirmInput, NewStaffInput, QuoteInput, RideQuote, RiderProfileUpdate, Topic, TripAssignment, InviteAdminInput, AdminUpdate, AdminSession, AuthPortal, CustomerSignUpInput, DriverSignUpInput, SignUpResult, StaffSignIn, SignupFirm, PasswordCodeInput, SignInEvent, SignInEventType, MfaEnrolment, FirmUpdate, DriverUpdate, CarUpdate, CompanyUpdate, CommuteRouteInput, PlaceInput, PlaceData, MyAccounts, BenefitInput } from "./data/types"

export const subscribe: DataSource["subscribe"] = (topics, callback) => source.subscribe(topics, callback)

// Step 20: regulated features (sole drivers, public shared rides, VAT lines...) are on only while switched on in
// Ops > Settings > Compliance AND their question is Approved. Read at most every 10 seconds; a change here clears it.
let switchCache: { at: number; value: Promise<FeatureSwitches> } | undefined
export function getFeatureSwitches(): Promise<FeatureSwitches> {
  if (!switchCache || Date.now() - switchCache.at > 10_000) {
    const value = source.getFeatureSwitches().catch(() => ({ ...ALL_FEATURES_OFF }))
    switchCache = { at: Date.now(), value }
  }
  return switchCache.value
}
source.subscribe(["compliance"], () => (switchCache = undefined))
export const getComplianceItems = () => source.getComplianceItems()
export const updateComplianceItem: DataSource["updateComplianceItem"] = (id, input) => source.updateComplianceItem(id, input)
export const uploadComplianceLetter: DataSource["uploadComplianceLetter"] = (id, file) => source.uploadComplianceLetter(id, file)
export const getComplianceLetterUrl: DataSource["getComplianceLetterUrl"] = (id) => source.getComplianceLetterUrl(id)
export const getFeatureSwitchRows = () => source.getFeatureSwitchRows()
export async function setFeatureSwitch(feature: RegulatedFeature, on: boolean) {
  switchCache = undefined
  const rows = await source.setFeatureSwitch(feature, on)
  switchCache = undefined
  return rows
}

// Sole drivers work under Flyt Ltd's own firm record (type flyt_direct). Until privateOwnerCars is on, that firm,
// its drivers and its cars are not shown anywhere.
const soleHidden = async () => !(await getFeatureSwitches()).privateOwnerCars
async function soleFirmIds() {
  return (await soleHidden()) ? new Set((await source.getFirms()).filter((firm) => firm.type === "flyt_direct").map((firm) => firm.id)) : new Set<string>()
}

export const getFirms = async () => {
  const [firms, hidden] = await Promise.all([source.getFirms(), soleHidden()])
  return firms.filter((firm) => !hidden || firm.type !== "flyt_direct")
}
export const getCompanies = () => source.getCompanies()
export const getMyCompany = () => source.getMyCompany()
export const getRiders = () => source.getRiders()
export const getRider: DataSource["getRider"] = (id) => source.getRider(id)
export const getDrivers = async () => {
  const [drivers, hidden] = await Promise.all([source.getDrivers(), soleFirmIds()])
  return drivers.filter((driver) => !hidden.has(driver.firmId))
}
/** The signed-in driver's own record, even a sole driver's while privateOwnerCars is off (they can sign in and wait). */
export const getOwnDriver = async (driverId: string) => (await source.getDrivers()).find((driver) => driver.id === driverId)
export const getCars = async () => {
  const [cars, hidden] = await Promise.all([source.getCars(), soleFirmIds()])
  return cars.filter((car) => !hidden.has(car.firmId))
}
export const getTrips = () => source.getTrips()
export const getTrip: DataSource["getTrip"] = (id) => source.getTrip(id)
export const getRiderTrips: DataSource["getRiderTrips"] = (riderId) => source.getRiderTrips(riderId)
export const getTripAssignment: DataSource["getTripAssignment"] = (tripId) => source.getTripAssignment(tripId)
export const getOffers: DataSource["getOffers"] = (driverId) => source.getOffers(driverId)
/** Step 10: public routes are hidden everywhere while publicSharedRides is off. */
export const getCommuteRoutes = async () => {
  const [routes, on] = await Promise.all([source.getCommuteRoutes(), getFeatureSwitches()])
  return routes.filter((route) => on.publicSharedRides || !route.isPublic)
}
export const getFeeInvoices = () => source.getFeeInvoices()
export const getCompanyInvoices = () => source.getCompanyInvoices()
export const getIncidents = () => source.getIncidents()
export const getPricing = () => source.getPricing()
export const getAdmins = () => source.getAdmins()

export const requestSignInCode: DataSource["requestSignInCode"] = (phone) => source.requestSignInCode(phone)
export const signInAdmin: DataSource["signInAdmin"] = (input) => source.signInAdmin(input)
export const getSignedInAdmins: DataSource["getSignedInAdmins"] = (portal) => source.getSignedInAdmins(portal)
export const signUpCustomer: DataSource["signUpCustomer"] = (input) => source.signUpCustomer(input)
export const signInCustomer: DataSource["signInCustomer"] = (login, password) => source.signInCustomer(login, password)
export const signUpDriver: DataSource["signUpDriver"] = (input) => source.signUpDriver(input)
export const signInDriverByEmail: DataSource["signInDriverByEmail"] = (login, password) => source.signInDriverByEmail(login, password)
export const signInStaff: DataSource["signInStaff"] = (login, password) => source.signInStaff(login, password)
export const getStaffSignIn = () => source.getStaffSignIn()
export const getMyAccounts = (app: "customer" | "driver" | "ops" | "company") => source.getMyAccounts(app)
export const requestPasswordCode: DataSource["requestPasswordCode"] = (login, portal) => source.requestPasswordCode(login, portal)
export const changeMyPhone: DataSource["changeMyPhone"] = (app, id, phone) => source.changeMyPhone(app, id, phone)
export const setPasswordWithCode: DataSource["setPasswordWithCode"] = (input) => source.setPasswordWithCode(input)
export const getSignupFirms = async () => {
  const [firms, hidden] = await Promise.all([source.getSignupFirms(), soleHidden()])
  return firms.filter((firm) => !hidden || firm.type !== "flyt_direct")
}
export const getSignInHistory = () => source.getSignInHistory()
export const signOut = () => source.signOut()
export const getDocumentFileUrl: DataSource["getDocumentFileUrl"] = (owner, ownerId, type) => source.getDocumentFileUrl(owner, ownerId, type)
export const signInRider: DataSource["signInRider"] = (input) => source.signInRider(input)
export const updateRider: DataSource["updateRider"] = (riderId, update) => source.updateRider(riderId, update)

export const quoteTrip: DataSource["quoteTrip"] = (input) => source.quoteTrip(input)
export const getPickupEtas: DataSource["getPickupEtas"] = (pickup, types) => source.getPickupEtas(pickup, types)
export const getRoadFactor: DataSource["getRoadFactor"] = () => source.getRoadFactor()
export const createBooking: DataSource["createBooking"] = (input) => source.createBooking(input)
export const assignDriver: DataSource["assignDriver"] = (tripId, driverId, byAdminId) => source.assignDriver(tripId, driverId, byAdminId)
export const reassignDriver: DataSource["reassignDriver"] = (tripId, driverId, byAdminId) => source.reassignDriver(tripId, driverId, byAdminId)
export const stopAutoOffer: DataSource["stopAutoOffer"] = (tripId) => source.stopAutoOffer(tripId)
export const setFirmAutoOffer: DataSource["setFirmAutoOffer"] = (firmId, on) => source.setFirmAutoOffer(firmId, on)
export const respondOffer: DataSource["respondOffer"] = (offerId, accept) => source.respondOffer(offerId, accept)
export const driverArrived: DataSource["driverArrived"] = (tripId) => source.driverArrived(tripId)
export const startTrip: DataSource["startTrip"] = (tripId, pin) => source.startTrip(tripId, pin)
export const endTrip: DataSource["endTrip"] = (tripId) => source.endTrip(tripId)
export const pauseTrip: DataSource["pauseTrip"] = (tripId) => source.pauseTrip(tripId)
export const resumeTrip: DataSource["resumeTrip"] = (tripId) => source.resumeTrip(tripId)
export const cancelTrip: DataSource["cancelTrip"] = (tripId, by, reason) => source.cancelTrip(tripId, by, reason)
export const markNoDriverFound: DataSource["markNoDriverFound"] = (tripId) => source.markNoDriverFound(tripId)

export const riderMarkPaid: DataSource["riderMarkPaid"] = (tripId) => source.riderMarkPaid(tripId)
export const confirmPayment: DataSource["confirmPayment"] = (tripId, received) => source.confirmPayment(tripId, received)
export const rateTrip: DataSource["rateTrip"] = (tripId, rating, tags, comment) => source.rateTrip(tripId, rating, tags, comment)
export const rateRider: DataSource["rateRider"] = (tripId, rating) => source.rateRider(tripId, rating)

export const addFirm: DataSource["addFirm"] = (input) => source.addFirm(input)
export const addDriver: DataSource["addDriver"] = (input) => source.addDriver(input)
export const addCar: DataSource["addCar"] = (input) => source.addCar(input)
export const setDriverApproval: DataSource["setDriverApproval"] = (driverId, approval) => source.setDriverApproval(driverId, approval)
export const reviewDocument: DataSource["reviewDocument"] = (input) => source.reviewDocument(input)

export const addCompany: DataSource["addCompany"] = (input) => source.addCompany(input)
export const addStaff: DataSource["addStaff"] = (companyId, input) => source.addStaff(companyId, input)
export const removeStaff: DataSource["removeStaff"] = (companyId, riderId) => source.removeStaff(companyId, riderId)

export const generateInvoices: DataSource["generateInvoices"] = (period) => source.generateInvoices(period)
export const setInvoiceStatus: DataSource["setInvoiceStatus"] = (kind, invoiceId, status) => source.setInvoiceStatus(kind, invoiceId, status)

export const addAdmin: DataSource["addAdmin"] = (input) => source.addAdmin(input)
export const removeAdmin: DataSource["removeAdmin"] = (adminId, byAdminId) => source.removeAdmin(adminId, byAdminId)
export const inviteAdmin: DataSource["inviteAdmin"] = (input, byAdminId) => source.inviteAdmin(input, byAdminId)
export const updateAdmin: DataSource["updateAdmin"] = (adminId, update, byAdminId) => source.updateAdmin(adminId, update, byAdminId)
export const setAdminActive: DataSource["setAdminActive"] = (adminId, active, byAdminId) => source.setAdminActive(adminId, active, byAdminId)

// Admin email sign-in and the authenticator app
export const requestAdminCode: DataSource["requestAdminCode"] = (email) => source.requestAdminCode(email)
export const verifyAdminCode: DataSource["verifyAdminCode"] = (input) => source.verifyAdminCode(input)
export const getAdminSession: DataSource["getAdminSession"] = (portal) => source.getAdminSession(portal)
export const enrolAuthenticator: DataSource["enrolAuthenticator"] = () => source.enrolAuthenticator()
export const verifyAuthenticator: DataSource["verifyAuthenticator"] = (code, factorId) => source.verifyAuthenticator(code, factorId)

// Run Flyt from Ops (Phase 9)
export const updateFirm: DataSource["updateFirm"] = (firmId, update) => source.updateFirm(firmId, update)
export const updateDriver: DataSource["updateDriver"] = (driverId, update, byAdminId) => source.updateDriver(driverId, update, byAdminId)
export const updateCar: DataSource["updateCar"] = (carId, update, byAdminId) => source.updateCar(carId, update, byAdminId)
export const updateCompany: DataSource["updateCompany"] = (companyId, update) => source.updateCompany(companyId, update)
export const saveCommuteRoute: DataSource["saveCommuteRoute"] = (input) => source.saveCommuteRoute(input)
export const getPlaces = () => source.getPlaces()
export const savePlace: DataSource["savePlace"] = (input) => source.savePlace(input)
export const setDistance: DataSource["setDistance"] = (from, to, km) => source.setDistance(from, to, km)
export const getPushSettings = () => source.getPushSettings()
export const setPushSettings: DataSource["setPushSettings"] = (functionUrl, secret) => source.setPushSettings(functionUrl, secret)
export const getAuditLog = () => source.getAuditLog()
export const logCompanyView: DataSource["logCompanyView"] = (companyId, byAdminId) => source.logCompanyView(companyId, byAdminId)
export const getSystemHealth = () => source.getSystemHealth()

export const signInDriver: DataSource["signInDriver"] = (input) => source.signInDriver(input)
export const getDriverTrips: DataSource["getDriverTrips"] = (driverId) => source.getDriverTrips(driverId)
export const getDriverJob: DataSource["getDriverJob"] = (tripId, driverId) => source.getDriverJob(tripId, driverId)
export const submitDocument: DataSource["submitDocument"] = (driverId, type, expiryDate, file) => source.submitDocument(driverId, type, expiryDate, file)
export const setDriverPresence: DataSource["setDriverPresence"] = (driverId, presence) => source.setDriverPresence(driverId, presence)
export const reportPosition: DataSource["reportPosition"] = (driverId, position) => source.reportPosition(driverId, position)
export const driverSeen: DataSource["driverSeen"] = (driverId) => source.driverSeen(driverId)
export const getOfferEndsAt: DataSource["getOfferEndsAt"] = (tripId) => source.getOfferEndsAt(tripId)
export const getDriverPositions = () => source.getDriverPositions()
export const getTripRoute = (tripId: string) => source.getTripRoute(tripId)

// Phase 13: events log and its anonymised export
export const getEvents = (tripId?: string) => source.getEvents(tripId)
export const exportEvents = (fromDay: string, toDay: string) => source.exportEvents(fromDay, toDay)

export const setActivePlan: DataSource["setActivePlan"] = (name) => source.setActivePlan(name)
export const updatePlan: DataSource["updatePlan"] = (name, values) => source.updatePlan(name, values)
export const updateAirportZones: DataSource["updateAirportZones"] = (zones) => source.updateAirportZones(zones)
export const setTariff: DataSource["setTariff"] = (tariff) => source.setTariff(tariff)
// Step 17: Ops > Accounts.
export const getAccounts = () => source.getAccounts()
export const setAccountAccess: DataSource["setAccountAccess"] = (kind, id, on, reason) => source.setAccountAccess(kind, id, on, reason)
export const giveTempPassword: DataSource["giveTempPassword"] = (kind, id, reason) => source.giveTempPassword(kind, id, reason)
export const signOutEverywhere: DataSource["signOutEverywhere"] = (kind, id, reason) => source.signOutEverywhere(kind, id, reason)
export const sendResetCode: DataSource["sendResetCode"] = (kind, id, reason) => source.sendResetCode(kind, id, reason)
export const changeMyPassword: DataSource["changeMyPassword"] = (input) => source.changeMyPassword(input)
// Step 21: driver recruiting.
export const getMyRecord = () => source.getMyRecord()
export const getDriverRecord = (driverId: string) => source.getDriverRecord(driverId)
export const setOpenToOffers: DataSource["setOpenToOffers"] = (on, wants, zones) => source.setOpenToOffers(on, wants, zones)
export const getRecruitList = () => source.getRecruitList()
export const makeRecruitOffer: DataSource["makeRecruitOffer"] = (input) => source.makeRecruitOffer(input)
export const answerRecruitOffer: DataSource["answerRecruitOffer"] = (id, accept) => source.answerRecruitOffer(id, accept)
export const withdrawRecruitOffer: DataSource["withdrawRecruitOffer"] = (id, reason) => source.withdrawRecruitOffer(id, reason)
export const decideDriverMove: DataSource["decideDriverMove"] = (id, approve, reason) => source.decideDriverMove(id, approve, reason)
export const getRecruitActivity = () => source.getRecruitActivity()
export const setRecruitSettings: DataSource["setRecruitSettings"] = (settings, reason) => source.setRecruitSettings(settings, reason)
export const confirmIncident: DataSource["confirmIncident"] = (id, reason) => source.confirmIncident(id, reason)
// Step 13: search by name and road distance, through our server (lib/geo-search.ts), the same for both data sources.
export { getRoute, goodMatch, hitAddress, hitDetail, lookupPlaces, matchLocal, rememberPlace, searchPlaces } from "./geo-search"
export const setFirmFee: DataSource["setFirmFee"] = (firmId, feePercent) => source.setFirmFee(firmId, feePercent)
export const correctTripFare: DataSource["correctTripFare"] = (input) => source.correctTripFare(input)
export const setFirmRates: DataSource["setFirmRates"] = (firmId, rates) => source.setFirmRates(firmId, rates)

export const reportIncident: DataSource["reportIncident"] = (input) => source.reportIncident(input)
export const updateIncident: DataSource["updateIncident"] = (incidentId, update) => source.updateIncident(incidentId, update)

// Phase 6B additions
export const getNotifications: DataSource["getNotifications"] = (viewer) => source.getNotifications(viewer)
export const markNotificationsRead: DataSource["markNotificationsRead"] = (viewer, ids) => source.markNotificationsRead(viewer, ids)
export const getNotificationMutes: DataSource["getNotificationMutes"] = (viewer) => source.getNotificationMutes(viewer)
export const setNotificationMute: DataSource["setNotificationMute"] = (viewer, type, muted) => source.setNotificationMute(viewer, type, muted)
export const savePushSubscription: DataSource["savePushSubscription"] = (viewer, subscription) => source.savePushSubscription(viewer, subscription)
export const deletePushSubscription: DataSource["deletePushSubscription"] = (endpoint) => source.deletePushSubscription(endpoint)
export const getTripPin: DataSource["getTripPin"] = (tripId) => source.getTripPin(tripId)
export const getChat: DataSource["getChat"] = (tripId, channel) => source.getChat(tripId, channel)
export const sendChat: DataSource["sendChat"] = (input) => source.sendChat(input)
export const getFavouriteDrivers: DataSource["getFavouriteDrivers"] = (riderId) => source.getFavouriteDrivers(riderId)
export const setFavouriteDriver: DataSource["setFavouriteDriver"] = (riderId, driverId, favourite) => source.setFavouriteDriver(riderId, driverId, favourite)
export const getDriverPreferences: DataSource["getDriverPreferences"] = () => source.getDriverPreferences()
export const setDriverPreferences: DataSource["setDriverPreferences"] = (driverId, preferences) => source.setDriverPreferences(driverId, preferences)
export const getBusyAreas: DataSource["getBusyAreas"] = (driverId) => source.getBusyAreas(driverId)
export const getFreeCars: DataSource["getFreeCars"] = () => source.getFreeCars()
export const createTripShare: DataSource["createTripShare"] = (tripId) => source.createTripShare(tripId)
export const revokeTripShares: DataSource["revokeTripShares"] = (tripId) => source.revokeTripShares(tripId)
export const getSharedTrip: DataSource["getSharedTrip"] = (token) => source.getSharedTrip(token)
export const getLostItems: DataSource["getLostItems"] = () => source.getLostItems()
export const reportLostItem: DataSource["reportLostItem"] = (tripId, description) => source.reportLostItem(tripId, description)
export const updateLostItem: DataSource["updateLostItem"] = (itemId, status) => source.updateLostItem(itemId, status)
export const getSettings: DataSource["getSettings"] = () => source.getSettings()
export const setSetting: DataSource["setSetting"] = (key, value) => source.setSetting(key, value)
export const getBonusTargets: DataSource["getBonusTargets"] = () => source.getBonusTargets()
export const saveBonusTarget: DataSource["saveBonusTarget"] = (input) => source.saveBonusTarget(input)
export const getBonusProgress: DataSource["getBonusProgress"] = (driverId) => source.getBonusProgress(driverId)
export const getRewardPoints: DataSource["getRewardPoints"] = (riderId) => source.getRewardPoints(riderId)
export const getTipDetails: DataSource["getTipDetails"] = (tripId) => source.getTipDetails(tripId)
export const recordTip: DataSource["recordTip"] = (tripId, amount) => source.recordTip(tripId, amount)
export const getTips: DataSource["getTips"] = () => source.getTips()
export const setFirmTips: DataSource["setFirmTips"] = (firmId, enabled) => source.setFirmTips(firmId, enabled)
export const markTipReceived: DataSource["markTipReceived"] = (tipId) => source.markTipReceived(tipId)
export const setTipSettings: DataSource["setTipSettings"] = (driverId, input) => source.setTipSettings(driverId, input)

export const resetLocalData = () => source.resetLocalData?.() ?? Promise.resolve()
export const isLocalData = dataSource === "mock"
export { reverseGeocode as lookupAddress, nearName } from "./geocode"

// Step 9: platform-admin controls (archive and restore, customers, trips, void, invoice credits, price changes, routes)
export const setChangeReason: DataSource["setChangeReason"] = (reason) => source.setChangeReason(reason)
export const archiveRecord: DataSource["archiveRecord"] = (kind, id, reason) => source.archiveRecord(kind, id, reason)
export const restoreRecord: DataSource["restoreRecord"] = (kind, id, reason) => source.restoreRecord(kind, id, reason)
export const opsUpdateCustomer: DataSource["opsUpdateCustomer"] = (riderId, update, reason) => source.opsUpdateCustomer(riderId, update, reason)
export const setCustomerSuspended: DataSource["setCustomerSuspended"] = (riderId, suspended, reason) => source.setCustomerSuspended(riderId, suspended, reason)
export const unlinkCustomerCompany: DataSource["unlinkCustomerCompany"] = (riderId, reason) => source.unlinkCustomerCompany(riderId, reason)
export const opsEditTrip: DataSource["opsEditTrip"] = (tripId, edit, reason) => source.opsEditTrip(tripId, edit, reason)
export const opsEndTrip: DataSource["opsEndTrip"] = (tripId, reason) => source.opsEndTrip(tripId, reason)
export const opsSetPayment: DataSource["opsSetPayment"] = (tripId, status, reason) => source.opsSetPayment(tripId, status, reason)
export const opsBookAgain: DataSource["opsBookAgain"] = (tripId, reason) => source.opsBookAgain(tripId, reason)
export const voidTrip: DataSource["voidTrip"] = (tripId, reason) => source.voidTrip(tripId, reason)
export const markCreditNoteIssued: DataSource["markCreditNoteIssued"] = (tripId) => source.markCreditNoteIssued(tripId)
export const getInvoiceCredits: DataSource["getInvoiceCredits"] = () => source.getInvoiceCredits()
export const addInvoiceCredit: DataSource["addInvoiceCredit"] = (kind, targetId, fare, fee, reason) => source.addInvoiceCredit(kind, targetId, fare, fee, reason)
export const getPricingChanges: DataSource["getPricingChanges"] = () => source.getPricingChanges()
export const schedulePlanChange: DataSource["schedulePlanChange"] = (name, values, startsAt, reason) => source.schedulePlanChange(name, values, startsAt, reason)
export const cancelPlanChange: DataSource["cancelPlanChange"] = (id, reason) => source.cancelPlanChange(id, reason)
export const setRoutePaused: DataSource["setRoutePaused"] = (routeId, paused, reason) => source.setRoutePaused(routeId, paused, reason)
export const moveToFirm: DataSource["moveToFirm"] = (kind, id, firmId, reason) => source.moveToFirm(kind, id, firmId, reason)
// Step 10: company applications, staff groups, invites, seats, VAT.
export const applyCompany: DataSource["applyCompany"] = (input) => source.applyCompany(input)
export const decideCompany: DataSource["decideCompany"] = (companyId, approve, reason) => source.decideCompany(companyId, approve, reason)
export const setCompanySuspended: DataSource["setCompanySuspended"] = (companyId, suspended, reason) => source.setCompanySuspended(companyId, suspended, reason)
export const getBenefits = () => source.getBenefits()
export const saveBenefit: DataSource["saveBenefit"] = (input) => source.saveBenefit(input)
export const setStaffBenefit: DataSource["setStaffBenefit"] = (riderId, benefitId) => source.setStaffBenefit(riderId, benefitId)
export const inviteStaff: DataSource["inviteStaff"] = (companyId, emails, benefitId) => source.inviteStaff(companyId, emails, benefitId)
export const getInvites = () => source.getInvites()
export const revokeInvite: DataSource["revokeInvite"] = (inviteId) => source.revokeInvite(inviteId)
export const acceptInvite: DataSource["acceptInvite"] = (inviteId) => source.acceptInvite(inviteId)
export const declineInvite: DataSource["declineInvite"] = (inviteId) => source.declineInvite(inviteId)
export const leaveCompany: DataSource["leaveCompany"] = () => source.leaveCompany()
export const getSeatsLeft: DataSource["getSeatsLeft"] = (routeId, at) => source.getSeatsLeft(routeId, at)
export const setFirmVat: DataSource["setFirmVat"] = (firmId, registered) => source.setFirmVat(firmId, registered)
/** Ops > Settings > Tax: every firm, Flyt Ltd's own firm included (it issues sole drivers' receipts), even while sole drivers are off. */
export const getTaxFirms = () => source.getFirms()
