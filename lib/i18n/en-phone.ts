// Step 11: phone number or email sign-in, phone changes and "phone verified". Merged into en.ts.
// Nothing here mentions SMS or codes: phone verification is off (phoneVerification flag).
const phone = {
  "phone.title": "Phone number",
  "phone.change": "Change",
  "phone.save": "Save number",
  "phone.saved": "Phone number saved.",
  "phone.hint": "You can also sign in with this number.",
  "phone.notVerified": "Phone not verified",
  "phone.verified": "Phone verified {date}",
  "team.phoneHint": "Optional. Once they have set their password, they can also sign in with this number.",
} as const

export default phone
