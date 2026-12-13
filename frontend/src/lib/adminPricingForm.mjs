// Whole percentages and integer cents match the server's proposed policy ceilings.
export const PRICING_FIELDS = Object.freeze([
  { key:"minPrivateHourlyRateCents", label:"Minimum paid hourly rate (CAD)", money:true, maximum:10000 },
  { key:"maxPrivateHourlyRateCents", label:"Maximum hourly rate (CAD)", money:true, maximum:10000 },
  { key:"minGroupPriceCents", label:"Minimum paid price per student (CAD)", money:true, maximum:5000 },
  { key:"maxGroupPriceCents", label:"Maximum price per student (CAD)", money:true, maximum:5000 },
  { key:"maxGroupStudents", label:"Maximum students per group class", money:false, maximum:50, minimum:2 },
  { key:"maxGroupRevenueCents", label:"Maximum gross class revenue (CAD)", money:true, maximum:100000 },
  { key:"platformCommissionPercent", label:"TuLinkUp commission (%)", money:false, maximum:50 },
]);
const keys = PRICING_FIELDS.map(field=>field.key);
export function makePricingDraft(settings) {
  return Object.fromEntries(PRICING_FIELDS.map(field=>[field.key,field.money
    ? (settings[field.key]/100).toFixed(2) : String(settings[field.key])]));
}

function readField(field, raw) {
  if (typeof raw!=="string" || raw.length>12) throw new Error(field.label+" is invalid.");
  const pattern=field.money ? /^\d+(?:\.\d{1,2})?$/ : /^\d+$/;
  if (!pattern.test(raw)) throw new Error(field.label+" is invalid.");
  const [whole,decimal=""]=raw.split(".");
  const value=field.money ? Number(whole)*100+Number(decimal.padEnd(2,"0")) : Number(whole);
  if (!Number.isSafeInteger(value) || value<(field.minimum??0) || value>field.maximum) {
    throw new Error(field.label+" is outside the allowed range.");
  }
  return value;
}

export function readPricingDraft(draft, settings) {
  const values=Object.fromEntries(PRICING_FIELDS.map(field=>[field.key,readField(field,draft[field.key])]));
  if (values.minPrivateHourlyRateCents>values.maxPrivateHourlyRateCents ||
      values.minGroupPriceCents>values.maxGroupPriceCents) {
    throw new Error("Minimum prices cannot exceed maximum prices.");
  }
  if (values.maxGroupStudents<settings.minGroupCapacity ||
      values.maxGroupPriceCents*settings.minGroupCapacity>values.maxGroupRevenueCents) {
    throw new Error("Maximum group price and revenue must support the minimum class capacity.");
  }
  return values;
}
export function pricingBody(values, expectedVersion) {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion<1 || expectedVersion>2147483646) {
    throw new Error("Refresh the settings before saving.");
  }
  const body={ ...Object.fromEntries(keys.map(key=>[key,values[key]])), expectedVersion, reason:"PLATFORM_CONFIGURATION" };
  return validatePricingBody(body);
}
export function validatePricingBody(body) {
  if (!body || typeof body!=="object" || Array.isArray(body) ||
      Object.keys(body).length!==keys.length+2 ||
      body.reason!=="PLATFORM_CONFIGURATION" ||
      !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion<1 || body.expectedVersion>2147483646 ||
      PRICING_FIELDS.some(field=>!Number.isSafeInteger(body[field.key]) || body[field.key]<(field.minimum??0) || body[field.key]>field.maximum) ||
      body.minPrivateHourlyRateCents>body.maxPrivateHourlyRateCents ||
      body.minGroupPriceCents>body.maxGroupPriceCents) throw new Error("Invalid pricing request.");
  return Object.fromEntries([...keys,"expectedVersion","reason"].map(key=>[key,body[key]]));
}
export function verifyPricingSave(data, body) {
  const s=data?.settings;
  if (data?.success!==true || !s || s.pricingVersion!==body.expectedVersion+1 ||
      keys.some(key=>s[key]!==body[key]) || s.tutorRevenuePercent!==100-body.platformCommissionPercent) {
    throw new Error("Save outcome requires verification.");
  }
  return {success:true,settings:{pricingVersion:s.pricingVersion,
    ...Object.fromEntries(keys.map(key=>[key,s[key]])),tutorRevenuePercent:s.tutorRevenuePercent}};
}
