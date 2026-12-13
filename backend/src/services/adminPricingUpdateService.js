"use strict";

const policy = require("./adminPricingPolicy");
const { validateAdminAudit } = require("./adminAuditValidationService");

// Dependencies are isolated for local unit testing; production uses the existing
// administrator transactional, authorization, MFA and audit implementations.
function createPricingUpdater({ withAdminTransaction, verifyAdminActor, consumeStepUp, recordAdminAudit }) {
  return async function update(actor, body, proof) {
    if (actor?.role !== "admin" || actor.adminAccess?.tier !== "super_admin") {
      throw policy.pricingError("Super Administrator access required.", 403);
    }
    const data = policy.validatePricingBody(body);
    return withAdminTransaction(actor.userId, async (client, adminId) => {
      await verifyAdminActor(client, actor, "super_admin");
      const result = await client.query("SELECT * FROM public.platform_settings WHERE id = 1 FOR UPDATE");
      if (result.rows.length !== 1) throw policy.pricingError("Platform settings unavailable.", 503);
      const current = result.rows[0];
      if (current.pricing_version !== data.expectedVersion) {
        throw policy.pricingError("Settings changed. Refresh before retrying.", 409);
      }
      if (current.pricing_editing_ready !== true || current.id !== 1 || current.currency !== "CAD" ||
          current.max_private_students !== 1 ||
          typeof current.free_tutoring_enabled !== "boolean" ||
          current.paid_tutoring_enabled !== false || current.tutor_transfers_enabled !== false) {
        throw policy.pricingError("Pricing editing requires the reviewed payment configuration.", 503);
      }

      policy.checkCapacity(data, current.min_group_capacity);
      const previousValues = policy.snapshot(current);
      const newValues = Object.fromEntries(policy.KEYS.map(key => [policy.FIELDS[key], data[key]]));
      newValues.tutor_revenue_percent = 100 - data.platformCommissionPercent;

      if (Object.keys(newValues).every(key => newValues[key] === previousValues[key])) {
        throw policy.pricingError("No pricing changes to save.", 409);
      }
      const audit = validateAdminAudit({
        adminId, action: "PLATFORM_SETTINGS_UPDATED", targetType: "platform_settings", targetId: policy.TARGET,
        previousValues, newValues, reason: data.reason, metadata: { source: "admin_api" },
      });

      // Proof is bound to the precise action, record, version and full submitted payload.
      // It is consumed within the same transaction as the settings and audit writes.
      await consumeStepUp(client, actor, proof, policy.ACTION, policy.TARGET, data);
      const updated = await client.query(
        `UPDATE public.platform_settings SET
          min_private_hourly_rate_cents=$1, max_private_hourly_rate_cents=$2,
          min_group_price_cents=$3, max_group_price_cents=$4,
          max_group_students=$5, max_group_revenue_cents=$6,
          platform_commission_percent=$7,
          pricing_version=pricing_version+1, updated_by=$8::bigint, updated_at=NOW()
        WHERE id=1 AND pricing_version=$9 AND pricing_editing_ready IS TRUE AND paid_tutoring_enabled IS FALSE
          AND tutor_transfers_enabled IS FALSE
        RETURNING *`,
        [...policy.KEYS.map(key => data[key]), adminId, data.expectedVersion]
      );
      if (updated.command !== "UPDATE" || updated.rowCount !== 1 || updated.rows.length !== 1) {
        throw policy.pricingError("Settings changed. Refresh before retrying.", 409);
      }
      const row = updated.rows[0];
      const actual = policy.snapshot(row);
      if (row.pricing_editing_ready !== true || row.id !== 1 || row.currency !== current.currency ||
          row.max_private_students !== current.max_private_students ||
          row.min_group_capacity !== current.min_group_capacity ||
          row.free_tutoring_enabled !== current.free_tutoring_enabled ||
          row.paid_tutoring_enabled !== false || row.tutor_transfers_enabled !== false ||
          row.pricing_version !== data.expectedVersion + 1 || String(row.updated_by) !== String(adminId) ||
          Object.keys(newValues).some(key => actual[key] !== newValues[key])) {
        throw policy.pricingError("Pricing update could not be verified.", 503);
      }
      // Transaction rolls back the mutation if recording the audit fails.
      await recordAdminAudit(client, audit);
      return { pricingVersion: row.pricing_version,
        ...Object.fromEntries(policy.KEYS.map(key => [key, actual[policy.FIELDS[key]]])),
        tutorRevenuePercent: actual.tutor_revenue_percent };
    });
  };
}

async function updateAdminPricing(actor, body, proof) {
  if (!policy.EDITING_ENABLED) {
    throw policy.pricingError("Pricing editing is not enabled.", 503);
  }
  const { withAdminTransaction } = require("./adminTransactionService");
  const { verifyAdminActor } = require("./adminPermissions");
  const { consumeStepUp } = require("./adminMfaState");
  const { recordAdminAudit } = require("./adminAuditService");
  return createPricingUpdater({ withAdminTransaction, verifyAdminActor, consumeStepUp, recordAdminAudit })(actor, body, proof);
}

module.exports = { updateAdminPricing, createPricingUpdater };
