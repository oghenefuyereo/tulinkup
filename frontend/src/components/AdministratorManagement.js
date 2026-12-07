"use client";

import { useEffect, useState } from "react";
import { confirmAdministratorAction } from "@/lib/adminMfaClient";

const api = "/api/admin/administrator-management/";

async function request(path, method = "GET", payload, proof) {
  const response = await fetch(api + path, {
    method, cache: "no-store",
    headers: { "Content-Type": "application/json", ...(proof ? { "X-Admin-Step-Up": proof } : {}) },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "Administrator operation failed.");
  return data;
}

const date = value => new Date(value).toLocaleString();
const button = "rounded border px-3 py-1";

function selectedRoles(form, roles) {
  const roleIds = form.getAll("roleIds");
  return { roleIds, roleVersions: Object.fromEntries(roles.filter(role => roleIds.includes(role.id))
    .map(role => [role.id, role.version])) };
}

function RoleFields({ roles, selected = [] }) {
  return <fieldset className="grid gap-2 sm:grid-cols-2">
    <legend className="mb-2 font-semibold">Roles</legend>
    {roles.map(role => <label key={role.id} className="flex gap-2">
      <input type="checkbox" name="roleIds" value={role.id} defaultChecked={selected.includes(role.id)} />
      {role.name}
    </label>)}
  </fieldset>;
}

const permissionGroups = {
  Overview: ["overview"],
  Accounts: ["users", "tutors"],
  Learning: ["bookings", "classes"],
  "Trust and safety": ["reports", "verification", "reviews"],
  Governance: ["audit", "settings"],
};

function PermissionFields({ catalog, selected = [] }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    {Object.entries(permissionGroups).map(([group, areas]) => <fieldset key={group}>
      <legend className="mb-2 font-semibold">{group}</legend>
      {Object.entries(catalog).filter(([name]) => areas.includes(name.split(".")[0])).map(([name, label]) =>
        <label key={name} className="flex gap-2">
          <input type="checkbox" name="permissions" value={name} defaultChecked={selected.includes(name)} />
          {name.endsWith(".read") ? "Read only · " : "Action · "}{label}
        </label>)}
    </fieldset>)}
  </div>;
}

export default function AdministratorManagement({ currentUserId }) {
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [invitePermissions, setInvitePermissions] = useState([]);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let mounted = true;
    Promise.all([request("administrators"), request("security-events")])
      .then(([next, audit]) => { if (mounted) { setData(next); setEvents(audit.events); } })
      .catch(error => { if (mounted) setMessage(error.message); });
    return () => { mounted = false; };
  }, []);

  async function update(path, method, payload, success, action) {
    setBusy(true);
    let outcome = success;
    try {
      const [, target = null] = path.split("/");
      const proof = await confirmAdministratorAction(action, target, payload ?? null);
      await request(path, method, method === "POST" && !payload ? {} : payload, proof);
    } catch (error) {
      outcome = error.message;
    }
    try {
      const [next, audit] = await Promise.all([request("administrators"), request("security-events")]);
      setData(next);
      setEvents(audit.events);
    } catch {
      outcome += " Refresh to check the current state.";
    } finally {
      setMessage(outcome);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold text-[#173472]">Administrators</h1>
      <p role="status" aria-live="polite">{message || (!data ? "Loading administrators…" : "")}</p>
      {data && <>
        <section className="panel space-y-2 p-5">
          <h2 className="text-lg font-bold">Team overview</h2>
          <p>{data.administrators.filter(account => account.account_status === "active").length} active · {data.administrators.filter(account => account.account_status === "suspended").length} suspended · {data.invitations.filter(invite => invite.status === "pending").length} pending invitations in recent history</p>
        </section>
        {data.invitationEnabled ?
        <form method="post" className="panel space-y-4 p-5" onChange={event => {
          const form = new FormData(event.currentTarget);
          const selected = data.roles.filter(role => form.getAll("roleIds").includes(role.id));
          setInvitePermissions([...new Set([...form.getAll("permissions"), ...selected.flatMap(role => role.permissions)])].sort());
        }} onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void update("invitations", "POST", {
            fullName: form.get("fullName"), email: form.get("email"), tier: "admin",
            permissions: form.getAll("permissions"), ...selectedRoles(form, data.roles),
          }, "Invitation delivered to the local outbox.", "admin_invite");
        }}>
          <h2 className="text-lg font-bold">Invite an administrator</h2>
          <label className="block">Full name <input className="ml-2 rounded border p-2" name="fullName" maxLength={150} required /></label>
          <label className="block">Email <input className="ml-2 rounded border p-2" name="email" type="email" maxLength={254} required /></label>
          <RoleFields roles={data.roles} />
          <PermissionFields catalog={data.permissions} />
          <p className="text-sm" aria-live="polite">Assigned access {invitePermissions.map(grant => data.permissions[grant]).join(", ") || "None"}</p>
          <button className="rounded bg-[#173472] px-4 py-2 text-white" disabled={busy}>Send invitation</button>
        </form> : <p>Administrator invitation delivery is disabled.</p>}

        {data.invitations.length > 0 && <section className="panel space-y-3 p-5">
          <h2 className="text-lg font-bold">Recent invitations</h2>
          {data.invitations.map(invite => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="break-all">{invite.recipient_name} · {invite.email} · {invite.status} · delivery {invite.delivery_status}</p>
              <p className="text-sm">Created {date(invite.created_at)} · expires {date(invite.expires_at)}</p>
              <p className="text-sm">{invite.role_ids.map(id => data.roles.find(role => role.id === id)?.name ?? "Retired role").join(", ")} {invite.permissions.map(grant => data.permissions[grant]).join(", ")}</p>
            </div>
            {["pending", "expired"].includes(invite.status) && <div className="flex gap-2">
              {data.invitationEnabled && <button type="button" className={button} disabled={busy}
                onClick={() => update("invitations/" + invite.id + "/resend", "POST", null, "Replacement invitation delivered to the local outbox.", "admin_invite_resend")}>
                Resend
              </button>}
              <button type="button" className={button} disabled={busy}
                onClick={() => update("invitations/" + invite.id, "DELETE", undefined, "Invitation revoked.", "admin_invite_revoke")}>
                Revoke
              </button>
            </div>}
          </div>)}
        </section>}

        <section className="panel space-y-4 p-5">
          <h2 className="text-lg font-bold">Role management</h2>
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void update("roles", "POST", { name: form.get("name"), permissions: form.getAll("permissions") },
              "Custom role created.", "admin_role_create");
          }}>
            <label className="block">New custom role <input className="ml-2 rounded border p-2" name="name" maxLength={80} required /></label>
            <PermissionFields catalog={data.permissions} />
            <button className={button} disabled={busy}>Create role</button>
          </form>
          {data.roles.map(role => <details key={role.id + ":" + role.version} className="rounded border p-3">
            <summary>{role.name}{role.predefined && " (predefined)"}</summary>
            <p className="my-2 text-sm">{role.permissions.map(grant => data.permissions[grant]).join(", ") || "No permissions"}</p>
            {!role.predefined && <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              void update("roles/" + role.id, "PATCH",
                { name: form.get("name"), permissions: form.getAll("permissions"), expectedVersion: role.version },
                "Role updated.", "admin_role_update");
            }}>
              <label className="block">Role name <input className="ml-2 rounded border p-2" name="name" defaultValue={role.name} maxLength={80} required /></label>
              <PermissionFields catalog={data.permissions} selected={role.permissions} />
              <button className={button} disabled={busy}>Update role</button>{" "}
              <button type="button" className={button} disabled={busy} onClick={() => update("roles/" + role.id + "/retire", "POST",
                { expectedVersion: role.version }, "Role retired.", "admin_role_retire")}>Retire unused role</button>
            </form>}
          </details>)}
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-bold">Administrator accounts</h2>
          {data.administrators.map(account => {
            const self = String(account.id) === currentUserId;
            const superAdmin = account.tier === "super_admin";
            const active = account.account_status === "active";
            const path = "administrators/" + account.id;
            const staff = (operation, success, options = {}) => update(path + "/access", "POST", {
              operation, expectedVersion: account.session_version, ...options,
            }, success, "admin_staff");
            return <article key={account.id} className="panel space-y-3 p-5">
              <h3 className="font-bold">{account.full_name}{self ? " (you)" : ""}</h3>
              <p className="break-all">{account.email} · {superAdmin ? "Super Admin" : "Administrator"} · {account.account_status}</p>
              <p>MFA {account.mfa_enrolled ? "enrolled" : account.mfa_approval_pending ? "approved for enrollment" : "not enrolled"} · Account created {date(account.created_at)}</p>
              <p>Effective permissions {superAdmin ? "All administrator permissions" : account.permissions.map(grant => data.permissions[grant]).join(", ") || "None"}</p>
              {!self && !superAdmin && ["active", "suspended"].includes(account.account_status) && <div className="space-y-3">
                <form key={"roles:" + account.session_version} className="space-y-3" onSubmit={event => {
                  event.preventDefault();
                  void staff("assign", "Roles saved.", selectedRoles(new FormData(event.currentTarget), data.roles));
                }}>
                  <RoleFields roles={data.roles} selected={account.role_ids} />
                  <button className={button} disabled={busy}>Save roles</button>
                </form>
                <button type="button" className={button} disabled={busy} onClick={() => staff("revoke_sessions", "Administrator sessions revoked.")}>Revoke sessions</button>{" "}
                <button type="button" className={button} disabled={busy} onClick={() => staff("revoke_access", "Administrator permissions and sessions revoked.")}>Revoke permissions and sessions</button>
                {active && account.invited && !account.mfa_enrolled && !account.mfa_approval_pending &&
                  <form className="space-y-2 text-sm" onSubmit={event => {
                    event.preventDefault();
                    void staff("approve_mfa", "Initial MFA enrollment approved for the verified browser challenge.", {
                      enrollmentReference: new FormData(event.currentTarget).get("enrollmentReference"),
                    });
                  }}>
                    <p>Verify this staff member’s identity and confirm the reference using an independent channel.</p>
                    <label>Enrollment reference <input name="enrollmentReference" className="rounded border p-2"
                      autoComplete="off" pattern="[a-fA-F0-9]{16}" maxLength={16} required /></label>{" "}
                    <button className={button} disabled={busy}>Approve MFA enrollment</button>
                  </form>}
              </div>}
              {!self && !superAdmin && <form key={account.session_version} className="space-y-3" onSubmit={event => {
                event.preventDefault();
                const permissions = new FormData(event.currentTarget).getAll("permissions");
                void update(path, "PATCH", { permissions, expectedVersion: account.session_version }, "Direct permissions saved.", "admin_change");
              }}>
                <PermissionFields catalog={data.permissions} selected={account.direct_permissions} />
                <button className="rounded border px-3 py-1" disabled={busy}>Save direct permissions</button>
              </form>}
              {!self && ["active", "suspended"].includes(account.account_status) && <button type="button"
                className="rounded border px-3 py-1" disabled={busy}
                onClick={() => update(path, "PATCH", {
                  status: active ? "suspended" : "active", expectedVersion: account.session_version,
                }, active ? "Administrator suspended." : "Administrator reactivated.", "admin_change")}>
                {active ? "Suspend" : "Reactivate"}
              </button>}
            </article>;
          })}
        </section>

        <section className="panel space-y-3 p-5">
          <h2 className="text-lg font-bold">Recent security activity</h2>
          {events.length ? <ul className="space-y-2">
            {events.map(event => <li key={event.id}>
              {new Date(event.created_at).toLocaleString()} · {event.action.replaceAll("_", " ")} · actor {event.actor_id}
              {event.target_id ? " · account " + event.target_id : ""}
              {event.administrator_role_id ? " · role " + (data.roles.find(role => role.id === event.administrator_role_id)?.name ?? "retired") : ""}
              {event.invitation_id ? " · invitation " + event.invitation_id : ""}
            </li>)}
          </ul> : <p>No events recorded.</p>}
        </section>
      </>}
    </div>
  );
}
